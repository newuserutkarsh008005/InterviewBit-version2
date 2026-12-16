/*
 * Applies rating-v1.0 to finished questions. The scoring and the Elo transition are pure and live in ./rating/engine.ts;
 * this service gathers the evidence, runs them, and records the result transactionally and exactly once per source.
 *
 * A question is finished (and rated) when:
 *   - interview: it is accepted; or the interview moves past it, completes, is abandoned, or expires. A question with no
 *     graded submission is not rated: there is nothing to evaluate.
 *   - practice: it is accepted; or its practice session ends or is abandoned.
 * The best result across all graded submissions is used. Rating events are keyed by source, so processing a question
 * again changes nothing. Behavioural signals and AI output are never inputs.
 *
 * Repeating a practice question: the first finished attempt is the baseline and is rated normally. A later one changes
 * the rating only if its Performance Score beats the best already rated for that question by the improvement
 * threshold, and then credits only the improvement (practice-improvement-v1.1). Every attempt stays stored either way.
 */
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { notify } from "../../common/notify.js";
import { isMissingSchema } from "../../common/http.js";
import { findActive } from "../questions/bank.js";
import { BENCHMARKS, benchmarkFor } from "./rating/benchmarks.js";
import { practiceImprovement, ratingTransition, scorePerformance, FORMULA_VERSION, type Attempt, type ImprovementTransition, type PerformanceScore, type Transition } from "./rating/engine.js";

type Db = PrismaClient | Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
type Difficulty = "EASY" | "MEDIUM" | "HARD";

export type RatingOutcome =
  | { ratingUpdated: true; history: { id: string; delta: number; ratingBefore: number; ratingAfter: number; performanceScore: number } }
  | { ratingUpdated: false; reason: "no_graded_submission" | "already_rated" | "no_improvement" | "question_unavailable" | "migration_pending" };

const GRADED_STATUS = { kind: "SUBMIT", status: "COMPLETED", verdict: { not: "INTERNAL_ERROR" } } as const;

const toAttempt = (row: any): Attempt => ({
  passedTests: row.passedTests ?? 0, totalTests: row.totalTests ?? 0, verdict: String(row.verdict ?? ""),
  runtimeMs: row.runtimeMs ?? row.executionTime ?? null, memoryKb: row.memoryKb ?? row.memoryUsed ?? null, createdAt: row.createdAt
});

/** Seconds spent on the question that are not yet added to timeSpentSec: the running segment, if this is the current question. */
function runningSeconds(interview: any, item: any, now: Date) {
  const configuration = interview.configuration as { segmentStartedAt?: string; pausedAt?: string | null } | null;
  const current = item.startedAt && !item.finishedAt && item.status !== "PENDING" && interview.status === "ACTIVE";
  if (!current || !configuration?.segmentStartedAt || configuration.pausedAt) return 0;
  return Math.max(0, Math.round((now.getTime() - new Date(configuration.segmentStartedAt).getTime()) / 1000));
}

export class RatingAndMasteryService {
  private columns: { value: boolean; checkedAt: number } | null = null;
  constructor(private prisma: PrismaClient) {}

  /** True once the rating-history source migration is applied. Re-checked every minute while it is not. */
  private async hasSourceColumns() {
    if (this.columns && (this.columns.value || Date.now() - this.columns.checkedAt < 60_000)) return this.columns.value;
    let value = true;
    try { await this.prisma.userRatingHistory.findFirst({ select: { sourceType: true, sourceKey: true, questionSlug: true, performanceScore: true } }); }
    catch (error) { if (!isMissingSchema(error)) throw error; value = false; }
    this.columns = { value, checkedAt: Date.now() };
    return value;
  }

  /**
   * Called after every graded submission. Only an acceptance finishes a question; anything else waits for the
   * question to end, so the best result and the full attempt history are known.
   */
  async handleSubmissionCompleted(submission: any) {
    if (!submission.interviewQuestionId) return { ratingUpdated: false as const, reason: "question_unavailable" as const };
    if (submission.kind === "RUN" || submission.verdict !== "ACCEPTED") return { ratingUpdated: false as const, reason: "no_graded_submission" as const };
    return this.finalizeInterviewQuestion(submission.interviewQuestionId);
  }

  async finalizeInterviewQuestion(interviewQuestionId: string): Promise<RatingOutcome> {
    const item = await this.prisma.interviewQuestion.findUnique({
      where: { id: interviewQuestionId },
      include: { question: true, interview: true, submissions: { where: GRADED_STATUS, orderBy: { createdAt: "asc" } } }
    });
    if (!item) return { ratingUpdated: false, reason: "question_unavailable" };
    if (!item.submissions.length) return { ratingUpdated: false, reason: "no_graded_submission" };

    const language = String(item.submissions.at(-1)!.language).toLowerCase();
    const score = scorePerformance({
      attempts: item.submissions.map(toAttempt),
      difficulty: item.question.difficulty as Difficulty,
      language,
      actualTimeSec: item.timeSpentSec + runningSeconds(item.interview, item, new Date()) || null,
      benchmarks: this.resolveBenchmarks(item.question.slug, language)
    });
    const outcome = await this.record({
      userId: item.interview.userId, sourceType: "INTERVIEW_QUESTION", sourceKey: item.id, interviewQuestionId: item.id,
      questionSlug: item.question.slug, questionRating: item.questionRatingAtSelection || item.question.rating, score,
      mastery: { topicId: item.question.topicId, subtopicId: item.question.subtopicId, patternId: item.question.patternId, solved: score.accepted, attempts: item.submissions.length, runtimeMs: score.bestAttempt.runtimeMs }
    });
    return outcome;
  }

  /** Rates every unrated question of an interview that has a graded submission, in order. Safe to call repeatedly. */
  async finalizeInterview(interviewId: string) {
    const items = await this.prisma.interviewQuestion.findMany({ where: { interviewId }, orderBy: { position: "asc" }, select: { id: true } });
    const outcomes: RatingOutcome[] = [];
    for (const item of items) outcomes.push(await this.finalizeInterviewQuestion(item.id));
    return outcomes;
  }

  /** Practice. `sessionId` null means a submission made outside any practice session. */
  async finalizePractice(userId: string, questionSlug: string, sessionId: string | null): Promise<RatingOutcome> {
    if (!(await this.hasSourceColumns())) return { ratingUpdated: false, reason: "migration_pending" };
    const record = await findActive(this.prisma, questionSlug);
    if (!record) return { ratingUpdated: false, reason: "question_unavailable" };
    const rows = await this.prisma.practiceSubmission.findMany({ where: { userId, questionSlug, sessionId, ...GRADED_STATUS }, orderBy: { createdAt: "asc" } });
    if (!rows.length) return { ratingUpdated: false, reason: "no_graded_submission" };

    const language = String(rows.at(-1)!.language).toLowerCase();
    const score = scorePerformance({
      attempts: rows.map(toAttempt),
      difficulty: String(record.difficulty ?? "MEDIUM").toUpperCase() as Difficulty,
      language,
      actualTimeSec: null, // practice has no timer
      benchmarks: this.resolveBenchmarks(questionSlug, language)
    });
    // Practice does not touch the topic, subtopic or pattern mastery tables: they are built from interview questions.
    return this.record({
      userId, sourceType: "PRACTICE_QUESTION", sourceKey: `${questionSlug}:${sessionId ?? "none"}`, interviewQuestionId: null,
      questionSlug, questionRating: Number(record.rating) || 1200, score, mastery: null
    });
  }

  async finalizePracticeSession(userId: string, sessionId: string) {
    const rows = await this.prisma.practiceSubmission.findMany({ where: { userId, sessionId, ...GRADED_STATUS }, distinct: ["questionSlug"], select: { questionSlug: true }, orderBy: { questionSlug: "asc" } });
    const outcomes: RatingOutcome[] = [];
    for (const row of rows) outcomes.push(await this.finalizePractice(userId, row.questionSlug, sessionId));
    return outcomes;
  }

  private resolveBenchmarks(slug: string, language: string) {
    return {
      expectedTimeSec: benchmarkFor("expectedTimeSec", slug, language),
      runtimeMs: benchmarkFor("runtimeMs", slug, language),
      memoryKb: benchmarkFor("memoryKb", slug, language),
      version: BENCHMARKS.version
    };
  }

  /** One transaction: lock the user, skip if this source was already rated, apply the transition, write history. */
  private async record(input: {
    userId: string; sourceType: "INTERVIEW_QUESTION" | "PRACTICE_QUESTION"; sourceKey: string; interviewQuestionId: string | null;
    questionSlug: string; questionRating: number; score: PerformanceScore;
    mastery: { topicId: string; subtopicId: string; patternId: string; solved: boolean; attempts: number; runtimeMs: number | null } | null;
  }): Promise<RatingOutcome> {
    const modern = await this.hasSourceColumns();
    if (!modern && input.sourceType === "PRACTICE_QUESTION") return { ratingUpdated: false, reason: "migration_pending" };

    try {
      const history = await this.prisma.$transaction(async (tx) => {
        // Two questions finishing together must not both read the same rating.
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${input.userId}::uuid FOR UPDATE`;
        const duplicate = input.sourceType === "INTERVIEW_QUESTION" || !modern
          ? await tx.userRatingHistory.findUnique({ where: { interviewQuestionId: input.interviewQuestionId! }, select: { id: true } })
          : await tx.userRatingHistory.findUnique({ where: { userId_sourceType_sourceKey: { userId: input.userId, sourceType: input.sourceType, sourceKey: input.sourceKey } }, select: { id: true } });
        if (duplicate) return null;

        const user = await tx.user.findUnique({ where: { id: input.userId }, select: { id: true, rating: true } });
        if (!user) throw new Error("User not found");

        // A repeated practice question: the first rated attempt was the baseline; later ones must beat the best by the threshold.
        // The user row is locked, so concurrent sessions are decided one after another against the updated best.
        let practice: ({ kind: "BASELINE" } | { kind: "IMPROVEMENT"; baselineHistoryId: string }) | null = null;
        let improvement: ImprovementTransition | null = null;
        if (input.sourceType === "PRACTICE_QUESTION") {
          const earlier = await tx.userRatingHistory.findMany({
            where: { userId: user.id, sourceType: "PRACTICE_QUESTION", questionSlug: input.questionSlug },
            select: { id: true, performanceScore: true, delta: true, createdAt: true }, orderBy: { createdAt: "asc" }
          });
          if (earlier.length) {
            const best = Math.max(...earlier.map((row) => row.performanceScore ?? 0));
            // The first event is the baseline; every later one is an improvement whose recorded delta has already been credited.
            improvement = practiceImprovement({
              userRating: user.rating, performanceScore: input.score.performanceScore, referenceScore: best,
              baselineScore: earlier[0]!.performanceScore ?? 0, previouslyCredited: earlier.slice(1).reduce((sum, row) => sum + row.delta, 0)
            });
            if (!improvement) return "no_improvement" as const;
            practice = { kind: "IMPROVEMENT", baselineHistoryId: earlier[0]!.id };
          } else practice = { kind: "BASELINE" };
        }

        const transition: Transition | ImprovementTransition = improvement ?? ratingTransition({ userRating: user.rating, questionRating: input.questionRating, performanceScore: input.score.performanceScore, practice: input.sourceType === "PRACTICE_QUESTION" });
        await tx.user.update({ where: { id: user.id }, data: { rating: transition.ratingAfter } });

        const versions = { formula: input.score.formulaVersion, transition: "version" in transition ? transition.version : transition.transitionVersion, benchmarks: input.score.benchmarkVersion };
        const reasons = { engine: versions, score: input.score, transition, ...(practice && { practice }) };
        const created = { id: randomUUID(), delta: transition.delta, ratingBefore: user.rating, ratingAfter: transition.ratingAfter };
        if (modern) {
          await tx.userRatingHistory.create({
            data: {
              id: created.id, userId: user.id, interviewQuestionId: input.interviewQuestionId,
              ratingBefore: created.ratingBefore, ratingAfter: created.ratingAfter, delta: created.delta, policyVersion: FORMULA_VERSION,
              reasons: reasons as any, sourceType: input.sourceType, sourceKey: input.sourceKey, questionSlug: input.questionSlug, performanceScore: input.score.performanceScore
            },
            select: { id: true }
          });
        } else {
          // Before the 20261218000000 migration Prisma would name the new columns in its INSERT, so write only the old ones.
          await tx.$executeRaw`INSERT INTO "UserRatingHistory" ("id", "userId", "interviewQuestionId", "ratingBefore", "ratingAfter", "delta", "policyVersion", "reasons")
            VALUES (${created.id}::uuid, ${user.id}::uuid, ${input.interviewQuestionId}::uuid, ${created.ratingBefore}, ${created.ratingAfter}, ${created.delta}, ${FORMULA_VERSION}, ${JSON.stringify(reasons)}::jsonb)`;
        }

        if (input.mastery) {
          const { topicId, subtopicId, patternId, solved, attempts, runtimeMs } = input.mastery;
          await this.updateMastery(tx, "topic", user.id, topicId, solved, attempts, runtimeMs);
          await this.updateMastery(tx, "subtopic", user.id, subtopicId, solved, attempts, runtimeMs);
          await this.updateMastery(tx, "pattern", user.id, patternId, solved, attempts, runtimeMs);
        }
        return created;
      }, { maxWait: 20_000, timeout: 20_000 });

      if (history === "no_improvement") return { ratingUpdated: false, reason: "no_improvement" };
      if (!history) return { ratingUpdated: false, reason: "already_rated" };
      await notify(this.prisma, input.userId, {
        type: "RATING_CHANGED", title: `Rating ${history.delta >= 0 ? "up" : "down"} ${Math.abs(history.delta)}`,
        body: `Your rating is now ${history.ratingAfter}.`, data: { delta: history.delta, ratingAfter: history.ratingAfter }
      });
      return { ratingUpdated: true, history: { id: history.id, delta: history.delta, ratingBefore: history.ratingBefore, ratingAfter: history.ratingAfter, performanceScore: input.score.performanceScore } };
    } catch (error) {
      // A concurrent finisher recorded this source first; our transaction rolled back, so nothing was applied twice.
      if ((error as { code?: string }).code === "P2002") return { ratingUpdated: false, reason: "already_rated" };
      throw error;
    }
  }

  private async updateMastery(tx: any, kind: "topic" | "subtopic" | "pattern", userId: string, entityId: string, solved: boolean, attempts: number, runtimeMs: number | null) {
    const model = { topic: "userTopicMastery", subtopic: "userSubtopicMastery", pattern: "userPatternMastery" }[kind];
    const idKey = `${kind}Id`;
    const where = { [`userId_${idKey}`]: { userId, [idKey]: entityId } };
    const current = await tx[model].findUnique({ where });
    const newAttempts = (current?.attempts ?? 0) + 1;
    const newSolved = (current?.solved ?? 0) + (solved ? 1 : 0);
    const score = Math.max(0, Math.min(100, (newSolved / newAttempts) * 100 - Math.max(0, attempts - 1) * 2));
    const seconds = Math.round((runtimeMs ?? 0) / 1000);
    await tx[model].upsert({
      where,
      create: { userId, [idKey]: entityId, attempts: 1, solved: solved ? 1 : 0, totalSubmissions: 1, totalTimeSeconds: seconds, score },
      update: { attempts: newAttempts, solved: newSolved, totalSubmissions: { increment: 1 }, totalTimeSeconds: { increment: seconds }, score }
    });
  }
}
