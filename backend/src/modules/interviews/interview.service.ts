import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { publicInterview } from "../questions/serialize.js";
import { activeQuestions, companiesOf } from "../questions/bank.js";
import { learnerContext } from "../intelligence/recommend.js";
import { explainChoice, rankQuestions, SELECTION_POLICY } from "../intelligence/selection.js";
import { STRESS_POLICY, stressMetrics } from "./metrics.js";
import { monitoringOf } from "../behaviour/behaviour.service.js";
import { notify } from "../../common/notify.js";
import { isMissingSchema } from "../../common/http.js";
import { RatingAndMasteryService } from "../intelligence/rating.service.js";
import { chooseForStage, elapsedFraction, stageAt, STRESS_MAX_SET_ASIDE, STRESS_SELECTION_POLICY, STRESS_STAGES } from "./stages.js";
import { extensionOf, INTERRUPTION_POLICY, lockInterview, settleTimeout, timeoutOf, type Db, type TimeoutExecutor } from "./timeout.js";

/** Rating history columns that exist on every database, including one that has not had the 20261218000000 migration. */
export const HISTORY_SELECT = { select: { id: true, userId: true, interviewQuestionId: true, ratingBefore: true, ratingAfter: true, delta: true, policyVersion: true, reasons: true, createdAt: true } } as const;

/** Rating must never block or fail a lifecycle change: a question that could not be rated now is rated when the report is built. */
async function rate(prisma: PrismaClient, work: (ratings: RatingAndMasteryService) => Promise<unknown>) {
  try { await work(new RatingAndMasteryService(prisma)); }
  catch (error) { console.error("rating update failed", (error as { code?: string }).code ?? (error as Error).message); }
}

export type InterviewMode = "ADAPTIVE" | "COMPANY" | "STRESS";

export class InterviewError extends Error {
  constructor(public code: string, message: string, public status = 409) { super(message); }
}

const OPEN = ["CREATED", "ACTIVE", "PAUSED"] as const;
type Action = "start" | "pause" | "resume" | "next" | "complete" | "abandon";

/** The question being worked on: started and not yet closed. A skipped question is set aside, so it is not current. */
const currentOf = (questions: any[]) => questions.find((item) => item.startedAt && !item.finishedAt && item.status !== "PENDING" && item.status !== "SKIPPED");
const outcomeOf = (item: any) => item.status === "SOLVED" ? "SOLVED" : item.attempts > 0 ? "FAILED" : "SKIPPED";
/** Seconds since the running segment began; zero while paused or before the start. */
const elapsed = (configuration: any, until: Date) =>
  configuration?.segmentStartedAt && !configuration.pausedAt ? Math.max(0, Math.round((until.getTime() - new Date(configuration.segmentStartedAt).getTime()) / 1000)) : 0;
const TX = { maxWait: 20_000, timeout: 20_000 };

/**
 * Moves an overdue running interview to EXPIRED. A paused or not-yet-started one cannot expire. The question being worked on is
 * recorded so its latest snapshot can be submitted (settleTimeout); the interview is rated and reported once that is done.
 */
export async function expireIfOverdue<T extends { id: string; status: string; expiresAt: Date | null; configuration?: unknown; userId?: string }>(prisma: PrismaClient, interview: T, executor?: TimeoutExecutor): Promise<T> {
  if (interview.status !== "ACTIVE" || !interview.expiresAt || interview.expiresAt > new Date()) return interview;
  let expired = false;
  let latest: T | null = null;
  await prisma.$transaction(async (tx) => {
    await lockInterview(tx, interview.id);
    // Read again under the lock: a resume or a granted interruption may have moved the deadline meanwhile.
    const fresh = await tx.interview.findUnique({ where: { id: interview.id } });
    latest = fresh as unknown as T | null;
    if (!fresh || fresh.status !== "ACTIVE" || !fresh.expiresAt || fresh.expiresAt > new Date()) return;
    const deadline = fresh.expiresAt;
    const questions = await tx.interviewQuestion.findMany({ where: { interviewId: interview.id } });
    const current = currentOf(questions);
    await tx.interview.update({
      where: { id: interview.id },
      data: { status: "EXPIRED", configuration: { ...((fresh.configuration ?? {}) as object), timeout: { state: "PENDING", deadline: deadline.toISOString(), interviewQuestionId: current?.id ?? null } } as never }
    });
    for (const item of questions.filter((question) => !question.finishedAt)) {
      await tx.interviewQuestion.update({
        where: { id: item.id },
        data: {
          status: outcomeOf(item), finishedAt: deadline,
          ...(item.id === current?.id && { timeSpentSec: { increment: elapsed(fresh.configuration, deadline) } })
        }
      });
    }
    expired = true;
  }, TX);
  if (!expired) return latest ?? interview;
  await settleTimeout(prisma, executor, interview.id);
  if (interview.userId) await notify(prisma, interview.userId, { type: "INTERVIEW_EXPIRED", title: "Interview timed out", body: "Your interview ran out of time. Your final code is judged and the report follows once that is done.", data: { interviewId: interview.id } });
  return { ...interview, status: "EXPIRED" };
}

export class InterviewService {
  constructor(private prisma: PrismaClient, private executor?: TimeoutExecutor) {}

  async create(userId: string, mode: InterviewMode, durationSec: number, companySlug?: string) {
    const findOpen = async (db: any) => db.interview.findFirst({ where: { userId, status: { in: [...OPEN] } } });
    let open = await findOpen(this.prisma);
    if (open) open = await expireIfOverdue(this.prisma, open, this.executor);
    if (open && open.status !== "EXPIRED") return { interview: open, conflict: true };

    let eligible = await activeQuestions(this.prisma);
    if (mode === "COMPANY" && companySlug) {
      eligible = eligible.filter((record) => companiesOf(record).includes(companySlug));
      if (!eligible.length) throw new InterviewError("COMPANY_DATA_UNAVAILABLE", "There are no stored questions for this company", 422);
    }

    const learner = await learnerContext(this.prisma, userId);
    // A stress interview serves one question at a time, by stage, independent of the candidate (see stages.ts); the others aim at their rating.
    const interviewId = randomUUID();
    const stressFirst = mode === "STRESS"
      ? chooseForStage(eligible as any[], { stage: STRESS_STAGES[0], used: new Set(), elapsedFraction: 0, seed: interviewId, servedBefore: await this.servedInEarlierStress(this.prisma, userId, interviewId) })
      : null;
    const context = learner.context;
    const selected = (mode === "STRESS" ? (stressFirst ? [stressFirst.record] : []) : rankQuestions(eligible as any[], context).slice(0, 3)) as any[];
    if (!selected.length) throw new InterviewError("NO_QUESTIONS_AVAILABLE", "No questions are available", 422);

    // Selected records are rows of the question table already, so they are assigned by id.
    const questions: Array<{ id: string }> = selected.map((record) => ({ id: record.id }));

    return this.prisma.$transaction(async (tx) => {
      // Serialise creation per user: two concurrent requests must not both pass the check.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
      const raced = await findOpen(tx);
      if (raced) return { interview: raced, conflict: true };

      const interview = await tx.interview.create({
        data: {
          id: interviewId, userId, mode, durationSec,
          status: "CREATED", expiresAt: durationSec ? new Date(Date.now() + durationSec * 1000) : null,
          configuration: { mode, companySlug: companySlug ?? null, durationSec, selectedCount: selected.length, ...(mode === "STRESS" && { stress: { policy: STRESS_SELECTION_POLICY, metrics: STRESS_POLICY, stages: STRESS_STAGES } }) }
        }
      });

      for (let index = 0; index < selected.length; index++) {
        const question = questions[index]!;
        await tx.interviewQuestion.create({
          data: {
            id: randomUUID(), interviewId: interview.id, questionId: question.id, position: index + 1,
            status: "PENDING", selectionReason: stressFirst ? {
              difficultyFit: selected[index].rating, rarity: selected[index].rarity, companySlug: null, ...stressFirst.reason
            } : {
              mode, difficultyFit: selected[index].rating,
              rarity: selected[index].rarity,
              candidateRating: learner.context.targetRating,
              companySlug: companySlug ?? null,
              policy: SELECTION_POLICY,
              ...explainChoice(selected[index], context)
            }, questionRatingAtSelection: selected[index].rating ?? 1200
          }
        });
      }
      return { interview, conflict: false };
    }, { maxWait: 20_000, timeout: 20_000 });
  }

  private async load(userId: string, interviewId: string) {
    const interview = await this.prisma.interview.findFirst({ where: { id: interviewId, userId } });
    if (!interview) return null;
    const current = await expireIfOverdue(this.prisma, interview, this.executor);
    // An interview that expired earlier but whose last snapshot has not been judged yet (for example the provider was busy).
    if (interview.status === "EXPIRED" && timeoutOf(interview)?.state === "PENDING") await settleTimeout(this.prisma, this.executor, interview.id);
    return current;
  }

  async get(userId: string, interviewId: string) {
    if (!(await this.load(userId, interviewId))) return null;
    const row = await this.prisma.interview.findFirst({
      where: { id: interviewId, userId },
      include: {
        questions: {
          orderBy: { position: "asc" },
          include: {
            question: { include: { topic: true, Subtopic: true, testCases: { orderBy: { position: "asc" } } } },
            submissions: { orderBy: { createdAt: "desc" } }
          }
        }
      }
    });
    if (!row) return null;
    return publicInterview({
      ...row,
      questions: row.questions.map((item: any) => ({ ...item, question: item.question && { ...item.question, subtopic: item.question.Subtopic } }))
    });
  }

  /** How each question was chosen and how it went. */
  async summary(userId: string, interviewId: string) {
    const interview = await this.load(userId, interviewId);
    if (!interview) return null;
    const questions = await this.prisma.interviewQuestion.findMany({
      where: { interviewId }, orderBy: { position: "asc" }, include: { question: { select: { slug: true, title: true, difficulty: true } }, UserRatingHistory: HISTORY_SELECT }
    });
    return {
      interviewId, mode: interview.mode, status: interview.status,
      questions: questions.map((item: any) => {
        const reason = item.selectionReason ?? {};
        return {
          position: item.position,
          // A question that has not been reached yet stays unnamed.
          question: item.status === "PENDING" ? null : item.question,
          selection: { policy: reason.policy ?? "selection-v1", ratingAtSelection: item.questionRatingAtSelection, candidateRating: reason.candidateRating ?? null, targetsWeakArea: reason.targetsWeakArea ?? null, seenBefore: reason.seenBefore ?? null, ...(reason.stage && { stage: reason.stage, difficulty: reason.difficulty ?? null, fallback: reason.fallback ?? null }) },
          status: item.status, attempts: item.attempts, timeSpentSec: item.timeSpentSec,
          ratingDelta: item.UserRatingHistory?.delta ?? null
        };
      })
    };
  }

  /** Timing measures for a finished interview. */
  async stress(userId: string, interviewId: string) {
    const interview = await this.load(userId, interviewId);
    if (!interview) return null;
    if (interview.status !== "COMPLETED" && interview.status !== "EXPIRED") {
      throw new InterviewError("REPORT_NOT_AVAILABLE", "Stress measures are available once the interview has finished");
    }
    await this.ensureFinalised(interviewId);
    const questions = await this.prisma.interviewQuestion.findMany({ where: { interviewId }, orderBy: { position: "asc" }, include: { submissions: true } });
    return { interviewId, mode: interview.mode, status: interview.status, ...stressMetrics(interview, questions) };
  }

  /** A finished interview of this user whose final code has been judged; null when it is not theirs. Same rule as the report. */
  async finished(userId: string, interviewId: string) {
    const interview = await this.load(userId, interviewId);
    if (!interview) return null;
    if (interview.status !== "COMPLETED" && interview.status !== "EXPIRED") {
      throw new InterviewError("REPORT_NOT_AVAILABLE", "This is available once the interview has finished");
    }
    const finalised = await this.ensureFinalised(interviewId);
    return { ...interview, configuration: finalised?.configuration ?? interview.configuration };
  }

  /**
   * What the five-metric Stress scoring needs, for a finished Stress interview of this user: the interview and its questions with only the
   * fields the scoring reads (never submitted code). Refuses until the interview has finished and its final code has been judged.
   */
  async finishedStress(userId: string, interviewId: string) {
    const interview = await this.load(userId, interviewId);
    if (!interview) return null;
    if (interview.mode !== "STRESS") throw new InterviewError("NOT_A_STRESS_INTERVIEW", "Stress metrics exist for Stress interviews only", 409);
    if (interview.status !== "COMPLETED" && interview.status !== "EXPIRED") {
      throw new InterviewError("REPORT_NOT_AVAILABLE", "Stress metrics are available once the interview has finished");
    }
    const finalised = await this.ensureFinalised(interviewId);
    const questions = await this.prisma.interviewQuestion.findMany({
      where: { interviewId }, orderBy: { position: "asc" },
      include: { question: { select: { slug: true, title: true, difficulty: true } }, submissions: { select: { kind: true, status: true, verdict: true, createdAt: true } } }
    });
    return { interview: { ...interview, configuration: finalised?.configuration ?? interview.configuration }, questions };
  }

  async history(userId: string, page: number, limit: number, filter: { mode?: InterviewMode; status?: any } = {}) {
    const where = { userId, ...filter };
    const skip = (page - 1) * limit;
    const [rows, total] = await Promise.all([
      this.prisma.interview.findMany({ where, include: { questions: { orderBy: { position: "asc" } } }, orderBy: { createdAt: "desc" }, skip, take: limit }),
      this.prisma.interview.count({ where })
    ]);
    const items = [];
    for (const row of rows) items.push(publicInterview(await expireIfOverdue(this.prisma, row)));
    return { items, page, limit, total };
  }

  /** Slugs this candidate was served in their other Stress interviews: the variety rule prefers questions outside this set. */
  private async servedInEarlierStress(db: Db, userId: string, exceptInterviewId: string): Promise<Set<string>> {
    const rows = await db.interviewQuestion.findMany({
      where: { interview: { userId, mode: "STRESS", id: { not: exceptInterviewId } } }, select: { question: { select: { slug: true } } }
    });
    return new Set(rows.map((row) => row.question.slug));
  }

  /** Activates the next question: the next pending one, or (Stress only, when `assign`) a new one for the stage the clock is in. */
  private async activateNext(tx: Db, interview: any, questions: any[], now: Date, assign: boolean): Promise<string | null> {
    const pending = questions.find((item) => item.status === "PENDING" && !item.finishedAt);
    if (pending) {
      await tx.interviewQuestion.update({ where: { id: pending.id }, data: { status: "IN_PROGRESS", startedAt: now } });
      return pending.id;
    }
    return interview.mode === "STRESS" && assign ? this.assignStress(tx, interview, now) : null;
  }

  /** Stress questions are assigned when needed, from the stage the pause-adjusted clock is in, never from the candidate's weak areas. */
  private async assignStress(tx: Db, interview: any, now: Date): Promise<string | null> {
    const fraction = elapsedFraction({ durationSec: interview.durationSec, expiresAt: interview.expiresAt, extensionSec: extensionOf(interview.configuration).totalSec }, now);
    const rows = await tx.interviewQuestion.findMany({ where: { interviewId: interview.id }, select: { position: true, question: { select: { slug: true } } } });
    const choice = chooseForStage((await activeQuestions(tx)) as any[], {
      stage: stageAt(fraction), used: new Set(rows.map((row) => row.question.slug)), elapsedFraction: fraction,
      seed: interview.id, servedBefore: await this.servedInEarlierStress(tx, interview.userId, interview.id)
    });
    if (!choice) return null;
    const question = { id: (choice.record as any).id as string };
    const created = await tx.interviewQuestion.create({
      data: {
        id: randomUUID(), interviewId: interview.id, questionId: question.id, position: Math.max(0, ...rows.map((row) => row.position)) + 1,
        status: "IN_PROGRESS", startedAt: now, questionRatingAtSelection: (choice.record as any).rating ?? 1200,
        selectionReason: { difficultyFit: (choice.record as any).rating, rarity: (choice.record as any).rarity, companySlug: null, ...choice.reason }
      }
    });
    return created.id;
  }

  private async transition(userId: string, interviewId: string, action: Action) {
    const interview = await this.load(userId, interviewId);
    if (!interview) return null;

    const now = new Date();
    const allowed: Record<Action, string[]> = {
      start: ["CREATED"], pause: ["ACTIVE"], resume: ["PAUSED"], next: ["ACTIVE"],
      complete: ["ACTIVE", "PAUSED"], abandon: ["CREATED", "ACTIVE", "PAUSED"]
    };
    const invalid = (status = interview.status) => new InterviewError("INVALID_INTERVIEW_TRANSITION", `Cannot ${action} an interview that is ${status.toLowerCase()}`);
    if (!allowed[action].includes(interview.status)) throw invalid();
    // A Stress interview runs against an unbroken clock. (An interview paused before this rule existed can still be resumed.)
    if (action === "pause" && interview.mode === "STRESS") throw new InterviewError("PAUSE_NOT_ALLOWED", "A Stress interview cannot be paused", 409);

    let advancedFrom: string | null = null;
    await this.prisma.$transaction(async (tx) => {
      // One change to an interview at a time: an accepted submission, a skip and a transition are applied in turn, each on what the last left.
      await lockInterview(tx, interviewId);
      const locked = await tx.interview.findFirst({ where: { id: interviewId, userId } });
      if (!locked || !allowed[action].includes(locked.status) || (locked.status === "ACTIVE" && locked.expiresAt && locked.expiresAt <= now)) throw invalid(locked?.status ?? interview.status);
      // A Stress interview is monitored, and the candidate must have acknowledged that before it begins.
      if (action === "start" && locked.mode === "STRESS" && !monitoringOf(locked)) {
        throw new InterviewError("MONITORING_ACKNOWLEDGEMENT_REQUIRED", "Acknowledge the focus-monitoring disclosure before starting a Stress interview", 409);
      }
      const questions = await tx.interviewQuestion.findMany({ where: { interviewId }, orderBy: { position: "asc" } });
      const current = currentOf(questions);
      const configuration = { ...((locked.configuration ?? {}) as Record<string, any>) };
      if (action === "next" && current) advancedFrom = current.id;
      const spent = elapsed(configuration, now);
      const data: Record<string, any> = {};

      const addTime = async () => {
        if (current && spent) await tx.interviewQuestion.update({ where: { id: current.id }, data: { timeSpentSec: { increment: spent } } });
      };

      if (action === "start") {
        Object.assign(data, { status: "ACTIVE", startedAt: now, expiresAt: locked.durationSec ? new Date(now.getTime() + locked.durationSec * 1000) : null });
        configuration.segmentStartedAt = now.toISOString();
      } else if (action === "pause") {
        data.status = "PAUSED";
        configuration.pausedAt = now.toISOString();
      } else if (action === "resume") {
        data.status = "ACTIVE";
        const pausedFor = configuration.pausedAt ? now.getTime() - new Date(configuration.pausedAt).getTime() : 0;
        if (locked.expiresAt) data.expiresAt = new Date(locked.expiresAt.getTime() + pausedFor);
        if (configuration.pausedAt) configuration.pauses = [...(configuration.pauses ?? []), { from: configuration.pausedAt, to: now.toISOString() }];
        configuration.pausedAt = null;
        configuration.segmentStartedAt = now.toISOString();
      } else if (action === "next") {
        configuration.segmentStartedAt = now.toISOString();
      } else if (action === "complete") {
        Object.assign(data, { status: "COMPLETED", completedAt: now });
      } else {
        Object.assign(data, { status: "ABANDONED", abandonedAt: now });
      }

      // Guarded by the status read under the lock, so a change that slipped in is a no-op that rolls back.
      const moved = await tx.interview.updateMany({
        where: { id: interviewId, userId, status: locked.status },
        data: { ...data, configuration }
      });
      if (moved.count !== 1) throw invalid(locked.status);
      const after = { ...locked, ...data, configuration };

      if (action === "pause" || action === "abandon") await addTime();
      if (action === "next" && current) {
        await tx.interviewQuestion.update({ where: { id: current.id }, data: { status: outcomeOf(current), finishedAt: now, timeSpentSec: { increment: spent } } });
      }
      if (action === "start" || action === "next") {
        const activated = await this.activateNext(tx, after, questions, now, true);
        if (action === "next" && !activated) throw new InterviewError("NO_NEXT_QUESTION", "This is the last question");
      } else if (action === "resume" && !current) {
        await this.activateNext(tx, after, questions, now, false);
      }
      if (action === "complete") {
        await addTime();
        for (const item of questions.filter((question) => !question.finishedAt)) {
          await tx.interviewQuestion.update({ where: { id: item.id }, data: { status: outcomeOf(item), finishedAt: now } });
        }
      }
    }, TX);

    // The question the candidate just left, or every question once the interview is over, is now finished.
    if (advancedFrom) await rate(this.prisma, (ratings) => ratings.finalizeInterviewQuestion(advancedFrom!));
    if (action === "complete" || action === "abandon") await rate(this.prisma, (ratings) => ratings.finalizeInterview(interviewId));
    if (action === "complete") await notify(this.prisma, userId, { type: "INTERVIEW_COMPLETED", title: "Interview completed", body: "Your report is ready.", data: { interviewId } });
    return this.get(userId, interviewId);
  }

  start(userId: string, id: string) { return this.transition(userId, id, "start"); }
  pause(userId: string, id: string) { return this.transition(userId, id, "pause"); }
  resume(userId: string, id: string) { return this.transition(userId, id, "resume"); }
  next(userId: string, id: string) { return this.transition(userId, id, "next"); }
  complete(userId: string, id: string) { return this.transition(userId, id, "complete"); }
  abandon(userId: string, id: string) { return this.transition(userId, id, "abandon"); }

  /**
   * Skip sets the question being worked on aside, still open, and moves on; return brings a skipped question back and sets the
   * current unsolved one aside in turn. Nothing is closed or lost: attempts, submissions and time stay on the question, and a
   * question left open at the end is closed by the normal completion or expiry. The stage of a Stress interview follows the clock only.
   */
  private async navigate(userId: string, interviewId: string, interviewQuestionId: string, action: "skip" | "return") {
    const interview = await this.load(userId, interviewId);
    if (!interview) return null;
    const blocked = (status: string) => new InterviewError("INVALID_INTERVIEW_TRANSITION", `Cannot ${action} a question while the interview is ${status.toLowerCase()}`);
    if (interview.status !== "ACTIVE") throw blocked(interview.status);

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await lockInterview(tx, interviewId);
      const locked = await tx.interview.findFirst({ where: { id: interviewId, userId } });
      if (!locked || locked.status !== "ACTIVE" || (locked.expiresAt && locked.expiresAt <= now)) throw blocked(locked?.status ?? interview.status);
      const questions = await tx.interviewQuestion.findMany({ where: { interviewId }, orderBy: { position: "asc" } });
      const target = questions.find((item) => item.id === interviewQuestionId);
      if (!target) throw new InterviewError("QUESTION_NOT_FOUND", "Question not found in this interview", 404);
      const current = currentOf(questions);
      const configuration = { ...((locked.configuration ?? {}) as Record<string, any>) };
      const spent = elapsed(configuration, now);
      const setAside = async (item: any) => {
        if (item.status === "SOLVED") await tx.interviewQuestion.update({ where: { id: item.id }, data: { finishedAt: now, timeSpentSec: { increment: spent } } });
        else await tx.interviewQuestion.update({ where: { id: item.id }, data: { status: "SKIPPED", timeSpentSec: { increment: spent } } });
      };

      if (action === "skip") {
        if (!current || current.id !== target.id || target.status !== "IN_PROGRESS") throw new InterviewError("NOT_CURRENT_QUESTION", "Only the question being worked on can be skipped");
        // Every skip in Stress brings in a new question, so the number set aside at once is capped to keep the pool from being drained.
        if (locked.mode === "STRESS" && questions.filter((item) => item.status === "SKIPPED" && !item.finishedAt).length >= STRESS_MAX_SET_ASIDE) {
          throw new InterviewError("SKIP_LIMIT_REACHED", `At most ${STRESS_MAX_SET_ASIDE} questions can be set aside at once in a Stress interview; return to one or finish it first`, 409);
        }
        await setAside(current);
        await this.activateNext(tx, locked, questions, now, true);
      } else {
        if (target.status !== "SKIPPED" || target.finishedAt) throw new InterviewError("QUESTION_NOT_RETURNABLE", "Only a skipped question that is still open can be returned to");
        if (current) await setAside(current);
        await tx.interviewQuestion.update({ where: { id: target.id }, data: { status: "IN_PROGRESS" } });
      }
      // The clock for the question now being worked on starts here; the time before went to the one left.
      await tx.interview.update({ where: { id: interviewId }, data: { configuration: { ...configuration, segmentStartedAt: now.toISOString() } as never } });
    }, TX);
    return this.get(userId, interviewId);
  }
  skipQuestion(userId: string, interviewId: string, interviewQuestionId: string) { return this.navigate(userId, interviewId, interviewQuestionId, "skip"); }
  returnToQuestion(userId: string, interviewId: string, interviewQuestionId: string) { return this.navigate(userId, interviewId, interviewQuestionId, "return"); }

  /**
   * Counts one graded official submission against its question and, if it was accepted, closes the question and moves to the next in
   * the same transaction, under the interview lock. Two submissions or a skip at the same moment are applied one after the other, so a
   * question closes once and advances once. The submission itself is already stored and is never altered here.
   */
  async recordGradedSubmission<T = void>(interviewQuestionId: string, verdict: string, finalize?: (tx: Db) => Promise<T>, now = new Date()) {
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.interviewQuestion.findUnique({ where: { id: interviewQuestionId }, select: { interviewId: true } });
      if (!found) throw new InterviewError("INTERVIEW_QUESTION_NOT_FOUND", "Interview question not found", 404);
      await lockInterview(tx, found.interviewId);
      const interview = await tx.interview.findUniqueOrThrow({ where: { id: found.interviewId } });
      if (interview.status !== "ACTIVE" || (interview.expiresAt && interview.expiresAt <= now)) throw new InterviewError("INTERVIEW_STATE_CHANGED", "Interview is no longer active");
      // The submission's own result is written here, so it is stored if and only if it was counted.
      const stored = finalize ? await finalize(tx) : (undefined as T);
      const item = await tx.interviewQuestion.findUniqueOrThrow({ where: { id: interviewQuestionId } });
      const configuration = { ...((interview.configuration ?? {}) as Record<string, any>) };
      const open = !item.finishedAt;
      const accepted = verdict === "ACCEPTED";
      const wasCurrent = open && item.status !== "PENDING" && item.status !== "SKIPPED";
      const spent = wasCurrent ? elapsed(configuration, now) : 0;

      await tx.interviewQuestion.update({
        where: { id: item.id },
        data: {
          attempts: { increment: 1 }, submittedAt: now, finalVerdict: item.status === "SOLVED" ? "ACCEPTED" : verdict,
          ...(accepted && open && { status: "SOLVED", finishedAt: now, timeSpentSec: { increment: spent } })
        }
      });

      let nextInterviewQuestionId: string | null = null;
      if (accepted && open && wasCurrent) {
        configuration.segmentStartedAt = now.toISOString();
        await tx.interview.update({ where: { id: interview.id }, data: { configuration: configuration as never } });
        const questions = await tx.interviewQuestion.findMany({ where: { interviewId: interview.id }, orderBy: { position: "asc" } });
        nextInterviewQuestionId = await this.activateNext(tx, { ...interview, configuration }, questions, now, true);
      }
      const all = await tx.interviewQuestion.findMany({ where: { interviewId: interview.id }, select: { id: true, status: true, finishedAt: true } });
      // Nothing is left to work on: every question is finished. A skipped question that is still open is not finished.
      const allQuestionsClosed = all.every((row) => row.finishedAt !== null);
      // The final assigned question was just accepted and nothing further can be assigned (in Stress: the pool is used up): the interview is over.
      const completed = accepted && open && wasCurrent && nextInterviewQuestionId === null && allQuestionsClosed;
      if (completed) await tx.interview.update({ where: { id: interview.id }, data: { status: "COMPLETED", completedAt: now } });
      return {
        stored,
        closed: accepted && open,
        advanced: nextInterviewQuestionId !== null,
        nextInterviewQuestionId,
        allQuestionsClosed,
        completed,
        skippedInterviewQuestionIds: all.filter((row) => row.status === "SKIPPED" && !row.finishedAt).map((row) => row.id)
      };
    }, TX);
  }

  /** What follows an interview that completed itself: the same rating and notification as completing it by hand. Never blocks the caller. */
  async afterAutoComplete(userId: string, interviewId: string) {
    await rate(this.prisma, (ratings) => ratings.finalizeInterview(interviewId));
    await notify(this.prisma, userId, { type: "INTERVIEW_COMPLETED", title: "Interview completed", body: "Your report is ready.", data: { interviewId } }).catch(() => {});
  }

  /**
   * Keeps the latest editor contents of a question. Last write wins. It is refused once the interview is over, and the check is made
   * under the same lock as expiry, so a snapshot is either in before the deadline or refused after it, never half way.
   */
  async saveSnapshot(userId: string, interviewId: string, interviewQuestionId: string, input: { language: "PYTHON" | "JAVASCRIPT" | "C" | "CPP" | "JAVA"; sourceCode: string }) {
    const interview = await this.load(userId, interviewId);
    if (!interview) return null;
    const finalized = (status: string) => ["COMPLETED", "ABANDONED", "EXPIRED"].includes(status);
    const ended = () => new InterviewError("INTERVIEW_FINALIZED", "The interview has ended, so code snapshots are no longer accepted");
    if (finalized(interview.status)) throw ended();
    if (interview.status === "CREATED") throw new InterviewError("INTERVIEW_NOT_ACTIVE", "Start the interview before saving code");

    return this.prisma.$transaction(async (tx) => {
      await lockInterview(tx, interviewId);
      const locked = await tx.interview.findFirst({ where: { id: interviewId, userId } });
      if (!locked || finalized(locked.status) || (locked.status === "ACTIVE" && locked.expiresAt && locked.expiresAt <= new Date())) throw ended();
      const item = await tx.interviewQuestion.findFirst({ where: { id: interviewQuestionId, interviewId } });
      if (!item) throw new InterviewError("QUESTION_NOT_FOUND", "Question not found in this interview", 404);
      if (item.status === "PENDING" || item.finishedAt) throw new InterviewError("QUESTION_NOT_ACTIVE", "This question is not open");
      const row = await tx.interviewQuestionSnapshot.upsert({
        where: { interviewQuestionId },
        create: { interviewQuestionId, language: input.language, sourceCode: input.sourceCode },
        update: { language: input.language, sourceCode: input.sourceCode, revision: { increment: 1 } }
      }).catch((error: unknown) => {
        if (isMissingSchema(error)) throw new InterviewError("FEATURE_UNAVAILABLE", "Code snapshots are not available yet", 503);
        throw error;
      });
      return { interviewQuestionId, language: row.language, revision: row.revision, bytes: Buffer.byteLength(row.sourceCode, "utf8"), updatedAt: row.updatedAt };
    }, TX);
  }

  /** A report or stress view must not be built until the last snapshot of an expired interview has been judged. */
  private async ensureFinalised(interviewId: string) {
    const row = await this.prisma.interview.findUnique({ where: { id: interviewId }, select: { configuration: true } });
    if (timeoutOf(row)?.state === "PENDING") throw new InterviewError("REPORT_NOT_AVAILABLE", "The final code is still being judged. Try again shortly.");
    return row;
  }

  async report(userId: string, interviewId: string) {
    const interview = await this.load(userId, interviewId);
    if (!interview) return null;
    if (interview.status !== "COMPLETED" && interview.status !== "EXPIRED") {
      throw new InterviewError("REPORT_NOT_AVAILABLE", "A report is available once the interview has finished");
    }
    const finalised = await this.ensureFinalised(interviewId);
    const stored = await this.prisma.report.findUnique({ where: { interviewId } });
    if (stored) return stored;
    // Safety net: anything not rated when the interview ended (for example after a transient failure) is rated before the report reads it.
    await rate(this.prisma, (ratings) => ratings.finalizeInterview(interviewId));

    const questions = await this.prisma.interviewQuestion.findMany({
      where: { interviewId },
      orderBy: { position: "asc" },
      include: { question: { include: { topic: true } }, submissions: true, UserRatingHistory: HISTORY_SELECT }
    });
    const summary = buildReport({ ...interview, configuration: finalised?.configuration }, questions);
    try {
      return await this.prisma.report.create({ data: { id: randomUUID(), interviewId, policyVersion: "report-v1.0", summary } });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      return this.prisma.report.findUnique({ where: { interviewId } });
    }
  }
}

export function buildReport(interview: { status: string; mode: string; configuration?: unknown }, questions: any[]) {
  const sum = (items: any[], pick: (item: any) => number) => items.reduce((total, item) => total + pick(item), 0);
  const count = (status: string) => questions.filter((item) => item.status === status).length;
  // Only graded official submissions count.
  const official = questions.flatMap((item) => (item.submissions ?? []).filter((row: any) => row.kind === "SUBMIT" && row.status === "COMPLETED"));
  const verdicts: Record<string, number> = {};
  for (const row of official) verdicts[row.verdict] = (verdicts[row.verdict] ?? 0) + 1;
  const topics = new Map<string, any[]>();
  for (const item of questions) {
    const name = item.question.topic?.name ?? "Unknown";
    topics.set(name, [...(topics.get(name) ?? []), item]);
  }
  const changes = questions.flatMap((item) => item.UserRatingHistory ? [item.UserRatingHistory] : [])
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const solved = count("SOLVED");
  return {
    status: interview.status,
    mode: interview.mode,
    totals: { questions: questions.length, solved, failed: count("FAILED"), skipped: questions.length - solved - count("FAILED") },
    accuracy: questions.length ? solved / questions.length : 0,
    attempts: sum(questions, (item) => item.attempts),
    submissions: official.length,
    timeSpentSec: sum(questions, (item) => item.timeSpentSec),
    verdicts,
    topics: [...topics].map(([topic, items]) => ({
      topic,
      questions: items.length,
      solved: items.filter((item) => item.status === "SOLVED").length,
      attempts: sum(items, (item) => item.attempts),
      timeSpentSec: sum(items, (item) => item.timeSpentSec)
    })),
    rating: {
      before: changes[0]?.ratingBefore ?? null,
      after: changes.at(-1)?.ratingAfter ?? null,
      delta: sum(changes, (row) => row.delta)
    },
    questions: questions.map((item) => {
      const reason = (item.selectionReason ?? {}) as { stage?: unknown; fallback?: { label?: string } | null; difficulty?: string };
      return {
        position: item.position, slug: item.question.slug, title: item.question.title, difficulty: item.question.difficulty,
        status: item.status, attempts: item.attempts, timeSpentSec: item.timeSpentSec, finalVerdict: item.finalVerdict,
        // Stress only: the stage a question was served in, and whether a different difficulty stood in for the stage's own.
        ...(reason.stage ? { selection: { stage: reason.stage, servedDifficulty: reason.difficulty ?? null, fallback: reason.fallback ?? null } } : {})
      };
    }),
    ...(timeoutOf(interview as never) && { timeout: { outcome: timeoutOf(interview as never)!.outcome ?? null } }),
    ...(extensionOf(interview.configuration).events.length > 0 && { interruptions: { policy: INTERRUPTION_POLICY.version, grantedSec: extensionOf(interview.configuration).totalSec, events: extensionOf(interview.configuration).events.map(({ at, kind, grantedSec }) => ({ at, kind, grantedSec })) } })
  };
}
