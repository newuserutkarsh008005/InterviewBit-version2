/*
 * What happens when the timer runs out, and what the platform owes a candidate when it fails them.
 *
 * Timeout: the interview moves to EXPIRED and records which question was being worked on. Settlement then submits that question's
 * latest saved snapshot, once, through the same judge as any submission, and only then is the interview rated and reported.
 * It is idempotent: the submission has the fixed idempotency key `timeout:<interviewQuestionId>`, so no number of concurrent or
 * repeated calls can submit twice, and a settled interview is never touched again.
 *
 * Interruptions: only a failure the server itself observed and could verify in the execution platform earns time back, and only in
 * a STRESS interview. See `classifyPlatformFailure`. A client disconnect is invisible to the server and never does.
 */
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import { isJudgedLanguage, judge, toStoredVerdict, UnjudgeableQuestionError, type JudgedLanguage } from "../execution/judge.js";
import { OnlineCompilerProviderError, type OnlineCompilerProvider } from "../execution/onlinecompiler.provider.js";
import { RatingAndMasteryService } from "../intelligence/rating.service.js";
import { isMissingSchema } from "../../common/http.js";

export type TimeoutExecutor = { provider: Pick<OnlineCompilerProvider, "run">; maxTestCases: number };
export type Db = Prisma.TransactionClient;

export const INTERRUPTION_POLICY = { version: "interruption-v1.1", perInterruptionMaxSec: 60, perSessionMaxSec: 120 } as const;

const LANGUAGE: Record<string, JudgedLanguage | "c" | "cpp" | "java"> = { PYTHON: "python", JAVASCRIPT: "javascript", C: "c", CPP: "cpp", JAVA: "java" };
/** A claim on the timeout submission that has been running this long belongs to a process that died. */
const STALE_CLAIM_MS = 180_000;

/** Serialises everything that changes one interview: transitions, accepted submissions, snapshots, expiry and grants. */
export async function lockInterview(db: Db, interviewId: string) {
  await db.$queryRaw`SELECT id FROM "Interview" WHERE id = ${interviewId}::uuid FOR UPDATE`;
}

export type TimeoutRecord = {
  state: "PENDING" | "SETTLED";
  deadline: string;
  interviewQuestionId: string | null;
  outcome?: "NO_QUESTION" | "NO_SNAPSHOT" | "UNSUPPORTED_LANGUAGE" | "NOT_JUDGEABLE" | "SUBMITTED" | "PROVIDER_FAILURE";
  submissionId?: string;
  settledAt?: string;
};
export const timeoutOf = (interview: { configuration?: unknown } | null): TimeoutRecord | null =>
  ((interview?.configuration ?? {}) as { timeout?: TimeoutRecord }).timeout ?? null;

async function rateAndFinish(prisma: PrismaClient, interviewId: string) {
  try { await new RatingAndMasteryService(prisma).finalizeInterview(interviewId); }
  catch (error) { console.error("rating update failed", (error as { code?: string }).code ?? (error as Error).message); }
}

/** Marks the timeout handled. `extra` runs in the same transaction, so a settled interview always has its submission's effects. */
async function conclude(prisma: PrismaClient, interviewId: string, outcome: NonNullable<TimeoutRecord["outcome"]>, extra?: (tx: Db) => Promise<void>, submissionId?: string) {
  await prisma.$transaction(async (tx) => {
    await lockInterview(tx, interviewId);
    const row = await tx.interview.findUniqueOrThrow({ where: { id: interviewId } });
    const current = timeoutOf(row);
    if (!current || current.state === "SETTLED") return;
    await extra?.(tx);
    await tx.interview.update({
      where: { id: interviewId },
      data: { configuration: { ...(row.configuration as object), timeout: { ...current, state: "SETTLED", outcome, ...(submissionId && { submissionId }), settledAt: new Date().toISOString() } } as never }
    });
  }, { maxWait: 20_000, timeout: 20_000 });
  await rateAndFinish(prisma, interviewId);
}

/**
 * Submits the latest snapshot of the question that was current at the deadline and finishes the interview.
 * Returns "pending" when another process holds the work or no executor was given, "settled" once nothing is left to do.
 */
export async function settleTimeout(prisma: PrismaClient, executor: TimeoutExecutor | undefined, interviewId: string): Promise<"settled" | "pending" | "not_applicable"> {
  const interview = await prisma.interview.findUnique({ where: { id: interviewId } });
  const timeout = timeoutOf(interview);
  if (!interview || interview.status !== "EXPIRED" || !timeout) return "not_applicable";
  if (timeout.state === "SETTLED") return "settled";
  if (!timeout.interviewQuestionId) { await conclude(prisma, interviewId, "NO_QUESTION"); return "settled"; }

  // Before the snapshot migration has been applied there is no table, hence no snapshot: expiry must still complete.
  const snapshot = await prisma.interviewQuestionSnapshot.findUnique({ where: { interviewQuestionId: timeout.interviewQuestionId } })
    .catch((error: unknown) => { if (isMissingSchema(error)) return null; throw error; });
  if (!snapshot) { await conclude(prisma, interviewId, "NO_SNAPSHOT"); return "settled"; }
  const language = LANGUAGE[snapshot.language]!;
  if (!isJudgedLanguage(language)) { await conclude(prisma, interviewId, "UNSUPPORTED_LANGUAGE"); return "settled"; }
  if (!executor) return "pending";

  const item = await prisma.interviewQuestion.findUniqueOrThrow({ where: { id: timeout.interviewQuestionId }, include: { question: { include: { testCases: { orderBy: { position: "asc" } } } } } });
  const tests = item.question.testCases;
  if (!tests.length || tests.length > executor.maxTestCases) { await conclude(prisma, interviewId, "NOT_JUDGEABLE"); return "settled"; }

  const idempotencyKey = `timeout:${item.id}`;
  let pending;
  try {
    // Recorded at the deadline: that is when the candidate's work was submitted, whenever the judging runs.
    pending = await prisma.codeSubmission.create({
      data: {
        id: randomUUID(), interviewQuestionId: item.id, kind: "SUBMIT", idempotencyKey, language: snapshot.language, sourceCode: snapshot.sourceCode,
        status: "RUNNING", userId: interview.userId, passedTests: 0, totalTests: 0, createdAt: new Date(timeout.deadline),
        diagnostics: { source: "TIMEOUT_SNAPSHOT", snapshotRevision: snapshot.revision, claimedAt: new Date().toISOString() }
      }
    });
  } catch (error) {
    if ((error as { code?: string }).code !== "P2002") throw error;
    const existing = await prisma.codeSubmission.findFirst({ where: { interviewQuestionId: item.id, idempotencyKey } });
    if (!existing) return "pending";
    if (existing.status === "RUNNING") {
      const claimedAt = Date.parse(String((existing.diagnostics as { claimedAt?: string } | null)?.claimedAt ?? ""));
      if (!Number.isFinite(claimedAt) || Date.now() - claimedAt < STALE_CLAIM_MS) return "pending";
      await prisma.codeSubmission.updateMany({ where: { id: existing.id, status: "RUNNING" }, data: { status: "FAILED", verdict: "INTERNAL_ERROR", evaluatedAt: new Date() } });
    }
    await conclude(prisma, interviewId, existing.status === "COMPLETED" ? "SUBMITTED" : "PROVIDER_FAILURE", undefined, existing.id);
    return "settled";
  }

  try {
    const result = await judge(executor.provider, { language, sourceCode: snapshot.sourceCode, question: item.question as never, tests });
    const verdict = toStoredVerdict(result.verdict);
    const graded = verdict !== "INTERNAL_ERROR";
    await conclude(prisma, interviewId, graded ? "SUBMITTED" : "PROVIDER_FAILURE", async (tx) => {
      await tx.codeSubmission.update({
        where: { id: pending.id },
        data: {
          status: graded ? "COMPLETED" : "FAILED", verdict, passedTests: result.passed, totalTests: result.total,
          runtimeMs: result.runtimeMs, memoryKb: result.memoryKb, executionTime: result.runtimeMs, memoryUsed: result.memoryKb,
          diagnostics: { source: "TIMEOUT_SNAPSHOT", snapshotRevision: snapshot.revision, results: result.tests.map(({ position, hidden, verdict: outcome }) => ({ position, hidden, verdict: outcome })) },
          providerStatus: "success", evaluatedAt: new Date()
        }
      });
      if (graded) {
        await tx.interviewQuestion.update({
          where: { id: item.id },
          data: { attempts: { increment: 1 }, submittedAt: new Date(timeout.deadline), finalVerdict: verdict, status: verdict === "ACCEPTED" ? "SOLVED" : "FAILED" }
        });
      }
    }, pending.id);
  } catch (error) {
    // The platform could not judge it. The attempt stays on record as failed; it is not retried, so history is never rewritten.
    await prisma.codeSubmission.updateMany({ where: { id: pending.id, status: "RUNNING" }, data: { status: "FAILED", verdict: "INTERNAL_ERROR", evaluatedAt: new Date(), providerStatus: error instanceof UnjudgeableQuestionError ? "unjudgeable" : "error" } });
    await conclude(prisma, interviewId, error instanceof UnjudgeableQuestionError ? "NOT_JUDGEABLE" : "PROVIDER_FAILURE", undefined, pending.id);
  }
  return "settled";
}

export type InterruptionKind = "EXECUTION_PROVIDER_FAILURE" | "QUESTION_NOT_JUDGEABLE";

/**
 * Decides whether a failure while judging a submission is a verified failure of the platform (never of the candidate's code).
 *
 * Qualifies, because the server itself saw the fault and the candidate cannot cause it:
 *   - the provider answered that our key is wrong, missing, or its quota is spent (explicit statuses);
 *   - the provider answered 503 (explicitly unavailable);
 *   - the provider could not be reached at all AND an independent probe of the provider also fails (`reachable()` is false), so a
 *     single dropped request is not enough;
 *   - the question has no usable tests (our own data, checked by the judge).
 * Does not qualify: a provider request timeout and an "Internal Error" verdict (a candidate's program can cause either), a malformed
 * or non-JSON reply, any other provider status, validation errors, unexpected exceptions, and every client-side disconnect.
 */
export async function classifyPlatformFailure(
  error: unknown, reachable: () => Promise<boolean>
): Promise<{ kind: InterruptionKind; code: string } | null> {
  if (error instanceof UnjudgeableQuestionError) return { kind: "QUESTION_NOT_JUDGEABLE", code: "QUESTION_NOT_JUDGEABLE" };
  if (!(error instanceof OnlineCompilerProviderError)) return null;
  const explicit = ["ONLINECOMPILER_QUOTA_EXCEEDED", "ONLINECOMPILER_INVALID_KEY", "ONLINECOMPILER_KEY_MISSING"];
  if (explicit.includes(error.code)) return { kind: "EXECUTION_PROVIDER_FAILURE", code: error.code };
  if (error.code !== "ONLINECOMPILER_UNAVAILABLE") return null;
  if (error.statusCode === 503) return { kind: "EXECUTION_PROVIDER_FAILURE", code: error.code };
  let up = true;
  try { up = await reachable(); } catch { up = true; } // a probe that cannot decide corroborates nothing
  return up ? null : { kind: "EXECUTION_PROVIDER_FAILURE", code: error.code };
}
export type InterruptionRecord = { at: string; kind: InterruptionKind; code: string; submissionId: string; observedSec: number; grantedSec: number };

export const extensionOf = (configuration: unknown): { totalSec: number; events: InterruptionRecord[] } => {
  const events = ((configuration ?? {}) as { interruptions?: InterruptionRecord[] }).interruptions ?? [];
  return { totalSec: events.reduce((sum, event) => sum + event.grantedSec, 0), events };
};

/**
 * Gives time back for one verified platform failure: the time the failed call took, at most 60 s, and at most 120 s for the whole
 * session. Only a STRESS interview that is running and not yet past its deadline can be extended, and one submission is counted once.
 */
export async function grantInterruption(
  prisma: PrismaClient, input: { interviewId: string; submissionId: string; kind: InterruptionKind; code: string; observedMs: number }
): Promise<{ grantedSec: number; totalSec: number; remainingBudgetSec: number; expiresAt: Date } | null> {
  return prisma.$transaction(async (tx) => {
    await lockInterview(tx, input.interviewId);
    const interview = await tx.interview.findUnique({ where: { id: input.interviewId } });
    const now = new Date();
    if (!interview || interview.mode !== "STRESS" || interview.status !== "ACTIVE" || !interview.expiresAt || interview.expiresAt <= now) return null;
    const { totalSec, events } = extensionOf(interview.configuration);
    if (events.some((event) => event.submissionId === input.submissionId)) return null;
    const budget = INTERRUPTION_POLICY.perSessionMaxSec - totalSec;
    const observedSec = Math.max(1, Math.ceil(input.observedMs / 1000));
    const grantedSec = Math.max(0, Math.min(INTERRUPTION_POLICY.perInterruptionMaxSec, observedSec, budget));
    // A failure past the budget is still recorded, so the history is complete, but it adds no time.
    const record: InterruptionRecord = { at: now.toISOString(), kind: input.kind, code: input.code, submissionId: input.submissionId, observedSec, grantedSec };
    const expiresAt = new Date(interview.expiresAt.getTime() + grantedSec * 1000);
    await tx.interview.update({ where: { id: interview.id }, data: { expiresAt, configuration: { ...(interview.configuration as object), interruptions: [...events, record] } as never } });
    return { grantedSec, totalSec: totalSec + grantedSec, remainingBudgetSec: budget - grantedSec, expiresAt };
  }, { maxWait: 20_000, timeout: 20_000 });
}
