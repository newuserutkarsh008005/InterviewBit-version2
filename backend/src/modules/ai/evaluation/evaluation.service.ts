import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../../generated/prisma/client.js";
import type { Environment } from "../../../config/environment.js";
import { isMissingSchema } from "../../../common/http.js";
import { InterviewError, InterviewService } from "../../interviews/interview.service.js";
import { StressMetricsService } from "../../stress/stress.metrics.service.js";
import { AiProviderError, type AiProvider } from "../gemini.provider.js";
import { interviewEvidence, practiceEvidence } from "./evidence.js";
import { interviewPrompt, practicePrompt } from "./prompt.js";
import { BEHAVIOUR_CAVEAT, INTERVIEW_EVALUATION_VERSION, PRACTICE_EVALUATION_VERSION, PROMPT_VERSION, interviewResult, parseModelJson, practiceResult } from "./schema.js";

export class AiEvaluationError extends Error {
  constructor(readonly code: string, message: string, readonly status = 409) { super(message); }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const FAILURE_TEXT: Record<string, string> = {
  PROVIDER_NOT_CONFIGURED: "AI evaluation is not available.",
  PROVIDER_QUOTA: "The AI service is busy. Try again later.",
  PROVIDER_REJECTED: "The AI service could not evaluate this request.",
  PROVIDER_UNAVAILABLE: "The AI service is temporarily unavailable.",
  PROVIDER_TIMEOUT: "The AI service took too long to answer.",
  INVALID_OUTPUT: "The AI service returned an answer that did not pass validation.",
  INPUT_TOO_LARGE: "The submitted work is too large to evaluate.",
  EVIDENCE_UNAVAILABLE: "The evidence for this evaluation could not be prepared.",
  LEASE_EXPIRED: "The evaluation did not finish. Try again."
};
/** Failures that no retry can fix. Provider-side ones are retried automatically up to the attempt limit. */
const PERMANENT = new Set(["PROVIDER_NOT_CONFIGURED", "PROVIDER_REJECTED", "INPUT_TOO_LARGE", "EVIDENCE_UNAVAILABLE"]);

export class AiEvaluationService {
  private interviews: InterviewService;
  private stress: StressMetricsService;
  constructor(private prisma: PrismaClient, private env: Environment, private provider: AiProvider | null) {
    this.interviews = new InterviewService(prisma);
    this.stress = new StressMetricsService(prisma);
  }

  /** True when evaluations can run at all: a configured provider and the kill switch on. */
  get available() { return this.provider !== null && this.env.AI_EVALUATIONS_ENABLED === "true"; }
  private get maxAttempts() { return this.env.AI_EVALUATION_MAX_ATTEMPTS; }

  private async guard<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      if (isMissingSchema(error)) throw new AiEvaluationError("FEATURE_UNAVAILABLE", "AI evaluation is not available yet", 503);
      throw error;
    }
  }

  /** The two budgets: per user per rolling day, and for the whole service per rolling day. Counted over everything requested, failed or not. */
  private async withinBudget(userId: string) {
    const since = new Date(Date.now() - DAY_MS);
    const [mine, all] = await Promise.all([
      this.prisma.aiEvaluation.count({ where: { userId, requestedAt: { gte: since } } }),
      this.prisma.aiEvaluation.count({ where: { requestedAt: { gte: since } } })
    ]);
    if (mine >= this.env.AI_EVALUATIONS_PER_USER_PER_DAY) throw new AiEvaluationError("AI_DAILY_LIMIT", "You have reached today's limit for AI evaluations", 429);
    if (all >= this.env.AI_EVALUATIONS_GLOBAL_PER_DAY) throw new AiEvaluationError("AI_CAPACITY_REACHED", "AI evaluation is at capacity today. Try again tomorrow.", 429);
  }

  private requireAvailable() {
    if (!this.available) throw new AiEvaluationError("AI_DISABLED", "AI evaluation is not available", 503);
  }

  // ---- interview evaluations -------------------------------------------------------------------------------------------------

  /** The evaluation of a finished interview, creating its job on first ask. Returns null for an interview that is not the user's. */
  async interviewEvaluation(userId: string, interviewId: string) {
    return this.guard(async () => {
      const interview = await this.interviews.finished(userId, interviewId).catch((error) => {
        if (error instanceof InterviewError) throw new AiEvaluationError(error.code, error.message, error.status);
        throw error;
      });
      if (!interview) return null;
      const existing = await this.prisma.aiEvaluation.findUnique({ where: { interviewId_evaluationVersion: { interviewId, evaluationVersion: INTERVIEW_EVALUATION_VERSION } } });
      if (existing) return { row: existing, created: false };
      this.requireAvailable();
      await this.withinBudget(userId);
      // The unique key makes concurrent first requests create one job.
      await this.prisma.aiEvaluation.createMany({
        data: [{ id: randomUUID(), kind: "INTERVIEW", userId, interviewId, evaluationVersion: INTERVIEW_EVALUATION_VERSION, promptVersion: PROMPT_VERSION, provider: this.provider!.name, model: this.provider!.model }],
        skipDuplicates: true
      });
      const row = await this.prisma.aiEvaluation.findUniqueOrThrow({ where: { interviewId_evaluationVersion: { interviewId, evaluationVersion: INTERVIEW_EVALUATION_VERSION } } });
      return { row, created: true };
    });
  }

  /** Asks again after a failure. Allowed a few times, counted against the daily budget, and only while the evaluation is FAILED. */
  async retryInterview(userId: string, interviewId: string) {
    return this.guard(async () => {
      const interview = await this.interviews.finished(userId, interviewId).catch((error) => {
        if (error instanceof InterviewError) throw new AiEvaluationError(error.code, error.message, error.status);
        throw error;
      });
      if (!interview) return null;
      const existing = await this.prisma.aiEvaluation.findUnique({ where: { interviewId_evaluationVersion: { interviewId, evaluationVersion: INTERVIEW_EVALUATION_VERSION } } });
      if (!existing) throw new AiEvaluationError("EVALUATION_NOT_FOUND", "There is no evaluation to retry", 404);
      if (existing.status !== "FAILED") throw new AiEvaluationError("EVALUATION_NOT_FAILED", "Only a failed evaluation can be retried", 409);
      if (existing.failureCode && PERMANENT.has(existing.failureCode) && existing.failureCode !== "PROVIDER_NOT_CONFIGURED") {
        // Permanent for this input: asking again would fail the same way and spend budget.
        throw new AiEvaluationError("EVALUATION_NOT_RETRYABLE", "This evaluation cannot succeed on a retry", 409);
      }
      if (existing.manualRetries >= this.env.AI_EVALUATION_MAX_MANUAL_RETRIES) throw new AiEvaluationError("RETRY_LIMIT_REACHED", "This evaluation has been retried the maximum number of times", 409);
      this.requireAvailable();
      await this.withinBudget(userId);
      // Only one request wins the FAILED to PENDING change; the others see no row changed.
      const changed = await this.prisma.aiEvaluation.updateMany({
        where: { id: existing.id, status: "FAILED" },
        data: { status: "PENDING", attempts: 0, manualRetries: { increment: 1 }, failureCode: null, runAfter: new Date(), lockedUntil: null, requestedAt: new Date(), provider: this.provider!.name, model: this.provider!.model }
      });
      if (changed.count === 0) throw new AiEvaluationError("EVALUATION_NOT_FAILED", "Only a failed evaluation can be retried", 409);
      return this.prisma.aiEvaluation.findUniqueOrThrow({ where: { id: existing.id } });
    });
  }

  // ---- administration (read-only inspection and a retry) --------------------------------------------------------------------

  /** What an administrator may see of an evaluation: its state and bookkeeping, never the candidate's code or the AI's text. */
  async inspect(id: string) {
    return this.guard(async () => {
      const row = await this.prisma.aiEvaluation.findUnique({ where: { id } });
      if (!row) return null;
      return {
        id: row.id, kind: row.kind, status: row.status, userId: row.userId, interviewId: row.interviewId, practiceSubmissionId: row.practiceSubmissionId,
        questionSlug: row.questionSlug, evaluationVersion: row.evaluationVersion, promptVersion: row.promptVersion, provider: row.provider, model: row.model,
        attempts: row.attempts, maxAttempts: this.maxAttempts, manualRetries: row.manualRetries, runAfter: row.runAfter, lockedUntil: row.lockedUntil,
        failureCode: row.failureCode, inputTokens: row.inputTokens, outputTokens: row.outputTokens, resultStored: row.result !== null,
        requestedAt: row.requestedAt, startedAt: row.startedAt, completedAt: row.completedAt
      };
    });
  }

  /** An administrator's retry of a failed evaluation. Does not spend the user's daily budget or manual-retry allowance; still only FAILED jobs. */
  async adminRetry(id: string) {
    return this.guard(async () => {
      const row = await this.prisma.aiEvaluation.findUnique({ where: { id } });
      if (!row) return null;
      if (row.status !== "FAILED") throw new AiEvaluationError("EVALUATION_NOT_FAILED", "Only a failed evaluation can be retried", 409);
      this.requireAvailable();
      const changed = await this.prisma.aiEvaluation.updateMany({
        where: { id, status: "FAILED" },
        data: { status: "PENDING", attempts: 0, failureCode: null, runAfter: new Date(), lockedUntil: null, provider: this.provider!.name, model: this.provider!.model }
      });
      if (changed.count === 0) throw new AiEvaluationError("EVALUATION_NOT_FAILED", "Only a failed evaluation can be retried", 409);
      return this.inspect(id);
    });
  }

  /** Counts for the admin AI view: how much of the daily budget is used. */
  async usage() {
    return this.guard(async () => {
      const since = new Date(Date.now() - DAY_MS);
      const groups = await this.prisma.aiEvaluation.groupBy({ by: ["status"], where: { requestedAt: { gte: since } }, _count: { _all: true } });
      const byStatus = Object.fromEntries(groups.map((group) => [group.status, group._count._all]));
      return { last24Hours: { requested: groups.reduce((sum, group) => sum + group._count._all, 0), byStatus } };
    });
  }

  // ---- practice analysis -----------------------------------------------------------------------------------------------------

  /** The user's most recent graded submission to a practice question, or null. */
  private latestPractice(userId: string, questionSlug: string) {
    return this.prisma.practiceSubmission.findFirst({
      where: { userId, questionSlug, kind: "SUBMIT", status: "COMPLETED", verdict: { not: null } },
      orderBy: { createdAt: "desc" }
    });
  }

  async practiceAnalysis(userId: string, questionSlug: string, options: { create: boolean }) {
    return this.guard(async () => {
      const question = await this.prisma.question.findFirst({ where: { slug: questionSlug, status: "PUBLISHED" }, select: { id: true } });
      if (!question) return null;
      const submission = await this.latestPractice(userId, questionSlug);
      if (!submission) {
        if (!options.create) return { row: null, created: false };
        throw new AiEvaluationError("NO_SUBMISSION", "Submit a solution to this question before asking for an analysis", 409);
      }
      const key = { practiceSubmissionId_evaluationVersion: { practiceSubmissionId: submission.id, evaluationVersion: PRACTICE_EVALUATION_VERSION } };
      const existing = await this.prisma.aiEvaluation.findUnique({ where: key });
      if (existing || !options.create) return { row: existing, created: false };
      this.requireAvailable();
      await this.withinBudget(userId);
      await this.prisma.aiEvaluation.createMany({
        data: [{ id: randomUUID(), kind: "PRACTICE", userId, practiceSubmissionId: submission.id, questionSlug, evaluationVersion: PRACTICE_EVALUATION_VERSION, promptVersion: PROMPT_VERSION, provider: this.provider!.name, model: this.provider!.model }],
        skipDuplicates: true
      });
      return { row: await this.prisma.aiEvaluation.findUniqueOrThrow({ where: key }), created: true };
    });
  }

  // ---- the worker ------------------------------------------------------------------------------------------------------------

  /**
   * Leases the oldest job that is due and works on it. Safe to run from several places at once: the lease is taken with SKIP LOCKED, so two
   * workers never take the same job, and a lease that expires (the process died) hands the job to the next worker. Returns the id worked on.
   */
  async processNext(): Promise<string | null> {
    if (!this.available) return null;
    let id: string | null = null;
    try {
      // A job whose lease ran out after its last permitted attempt is closed as FAILED rather than started again.
      await this.prisma.aiEvaluation.updateMany({
        where: { status: "PROCESSING", lockedUntil: { lt: new Date() }, attempts: { gte: this.maxAttempts } },
        data: { status: "FAILED", failureCode: "LEASE_EXPIRED", lockedUntil: null }
      });
      const claimed = await this.prisma.$queryRaw<Array<{ id: string }>>`
        UPDATE "AiEvaluation" SET "status" = 'PROCESSING', "attempts" = "attempts" + 1, "startedAt" = now(),
          "lockedUntil" = now() + make_interval(secs => ${this.env.AI_EVALUATION_LEASE_SECONDS})
        WHERE "id" = (
          SELECT "id" FROM "AiEvaluation"
          WHERE ("status" = 'PENDING' AND "runAfter" <= now()) OR ("status" = 'PROCESSING' AND "lockedUntil" < now() AND "attempts" < ${this.maxAttempts})
          ORDER BY "requestedAt" ASC LIMIT 1 FOR UPDATE SKIP LOCKED
        ) RETURNING "id"`;
      id = claimed[0]?.id ?? null;
    } catch (error) {
      if (isMissingSchema(error)) return null;
      throw error;
    }
    if (!id) return null;
    await this.run(id);
    return id;
  }

  private async fail(id: string, code: string, attempts: number) {
    const retry = !PERMANENT.has(code) && attempts < this.maxAttempts;
    await this.prisma.aiEvaluation.update({
      where: { id },
      data: retry
        ? { status: "PENDING", lockedUntil: null, failureCode: code, runAfter: new Date(Date.now() + Math.min(15 * 60_000, 30_000 * 2 ** (attempts - 1))) }
        : { status: "FAILED", lockedUntil: null, failureCode: code, completedAt: new Date() }
    });
  }

  private async run(id: string) {
    const row = await this.prisma.aiEvaluation.findUniqueOrThrow({ where: { id } });
    try {
      const built = row.kind === "INTERVIEW" ? await this.buildInterview(row) : await this.buildPractice(row);
      if (!built) return void (await this.fail(id, "EVIDENCE_UNAVAILABLE", row.attempts));
      if (built.prompt.length > this.env.AI_EVALUATION_MAX_INPUT_CHARS) return void (await this.fail(id, "INPUT_TOO_LARGE", row.attempts));
      const response = await this.provider!.generate(built.prompt, { json: true, maxOutputTokens: 8192 });
      const checked = built.validate(parseModelJson(response.text));
      if (!checked) return void (await this.fail(id, "INVALID_OUTPUT", row.attempts));
      // Only a job still leased by this attempt may complete; a stale worker that finished late changes nothing.
      await this.prisma.aiEvaluation.updateMany({
        where: { id, status: "PROCESSING", attempts: row.attempts },
        data: { status: "COMPLETED", result: checked as never, failureCode: null, lockedUntil: null, completedAt: new Date(), inputTokens: response.inputTokens, outputTokens: response.outputTokens }
      });
    } catch (error) {
      await this.fail(id, error instanceof AiProviderError ? error.code : "PROVIDER_UNAVAILABLE", row.attempts).catch(() => undefined);
    }
  }

  /** Cuts one piece of code to a size that keeps the whole prompt within the limit. */
  private clipper(perPiece: number) {
    return (code: string) => (code.length > perPiece ? `${code.slice(0, perPiece)}\n/* …truncated: ${code.length - perPiece} more characters */` : code);
  }

  private async buildInterview(row: { interviewId: string | null; userId: string }) {
    if (!row.interviewId) return null;
    const interview = await this.prisma.interview.findFirst({ where: { id: row.interviewId, userId: row.userId } });
    if (!interview) return null;
    const questions = await this.prisma.interviewQuestion.findMany({
      where: { interviewId: interview.id }, orderBy: { position: "asc" },
      include: { question: true, submissions: { orderBy: { createdAt: "asc" } } }
    });
    let stress = null;
    if (interview.mode === "STRESS") {
      const metrics = await this.stress.metrics(row.userId, interview.id).catch(() => null);
      if (metrics) {
        stress = {
          scores: { pressure: metrics.pressureScore, panic: metrics.panicScore, recovery: metrics.recoveryScore, clutch: metrics.clutchScore, focus: metrics.focusScore },
          behaviour: (metrics.evidence as any)?.behaviour ? { monitored: Boolean((metrics.evidence as any).behaviour.monitored), counts: (metrics.evidence as any).behaviour.counts ?? {} } : null
        };
      }
    }
    const behavioural = Boolean(stress?.behaviour?.monitored);
    // Larger pieces first; if the whole package is still too big the job fails with INPUT_TOO_LARGE rather than being cut blindly further.
    let prompt = "";
    for (const [perPiece, perQuestion] of [[6000, 5], [3000, 4], [1500, 3]] as const) {
      const evidence = interviewEvidence({ interview, questions, stress, clip: this.clipper(perPiece), perQuestionSubmissions: perQuestion });
      prompt = interviewPrompt(evidence, behavioural);
      if (prompt.length <= this.env.AI_EVALUATION_MAX_INPUT_CHARS) break;
    }
    const positions = new Set(questions.filter((q) => q.startedAt || q.attempts > 0).map((q) => q.position));
    return {
      prompt,
      validate: (value: unknown) => {
        const parsed = interviewResult.safeParse(value);
        if (!parsed.success) return null;
        const data = parsed.data;
        // The model may only analyse questions it was shown, once each.
        const seen = new Set<number>();
        for (const item of data.questionAnalysis) { if (!positions.has(item.position) || seen.has(item.position)) return null; seen.add(item.position); }
        return {
          ...data,
          // The server, not the model, decides whether behaviour is discussed and what caveat accompanies it.
          behaviouralAnalysis: behavioural && data.behaviouralAnalysis ? { ...data.behaviouralAnalysis, caveat: BEHAVIOUR_CAVEAT } : null
        };
      }
    };
  }

  private async buildPractice(row: { practiceSubmissionId: string | null; userId: string }) {
    if (!row.practiceSubmissionId) return null;
    const submission = await this.prisma.practiceSubmission.findFirst({ where: { id: row.practiceSubmissionId, userId: row.userId } });
    if (!submission) return null;
    const question = await this.prisma.question.findUnique({ where: { slug: submission.questionSlug } });
    if (!question) return null;
    const earlier = await this.prisma.practiceSubmission.findMany({
      where: { userId: row.userId, questionSlug: submission.questionSlug, kind: "SUBMIT", status: "COMPLETED", createdAt: { lt: submission.createdAt } },
      orderBy: { createdAt: "desc" }, take: 5
    });
    const evidence = practiceEvidence({ question, submission, earlier, clip: this.clipper(6000) });
    return { prompt: practicePrompt(evidence), validate: (value: unknown) => { const parsed = practiceResult.safeParse(value); return parsed.success ? parsed.data : null; } };
  }
}

/** What a client may see of an evaluation row. Only stable fields: never attempts' internals, lease times, tokens or the provider's text. */
export function publicEvaluation(row: any, extra: Record<string, unknown> = {}) {
  const failed = row.status === "FAILED" || (row.status === "PENDING" && row.failureCode);
  return {
    id: row.id, kind: row.kind, status: row.status, evaluationVersion: row.evaluationVersion, promptVersion: row.promptVersion,
    provider: row.provider, model: row.model, requestedAt: row.requestedAt, completedAt: row.completedAt,
    result: row.status === "COMPLETED" ? row.result : null,
    failure: row.status === "FAILED" ? { code: row.failureCode, message: FAILURE_TEXT[row.failureCode ?? ""] ?? "The evaluation failed." } : null,
    retrying: Boolean(failed && row.status === "PENDING"),
    notes: [
      "This is a qualitative review. It does not change the judge's verdicts, any test result or your rating.",
      "Observed facts come from the evidence; interpretations are the reviewer's reading of it and may be wrong."
    ],
    ...extra
  };
}
