import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireCsrf } from "../../middleware/security.js";
import { OnlineCompilerProvider, OnlineCompilerProviderError } from "../execution/onlinecompiler.provider.js";
import { isJudgedLanguage, judge, toStoredVerdict, UnjudgeableQuestionError, type JudgeResult } from "../execution/judge.js";
import { RatingAndMasteryService } from "../intelligence/rating.service.js";
import { expireIfOverdue, InterviewError, InterviewService } from "../interviews/interview.service.js";
import { classifyPlatformFailure, grantInterruption, INTERRUPTION_POLICY } from "../interviews/timeout.js";
import { publicSubmission } from "../questions/serialize.js";

const fail = (res: any, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } });
const LANGUAGES = { python: "PYTHON", javascript: "JAVASCRIPT", c: "C", cpp: "CPP", java: "JAVA" } as const;

export function createSubmissionRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const provider = new OnlineCompilerProvider({
    baseUrl: env.ONLINECOMPILER_BASE_URL,
    apiKey: env.ONLINECOMPILER_API_KEY ?? "",
    timeoutMs: env.ONLINECOMPILER_REQUEST_TIMEOUT
  });
  const ratingService = new RatingAndMasteryService(prisma);
  const executor = { provider, maxTestCases: env.ONLINECOMPILER_MAX_TEST_CASES };
  const interviews = new InterviewService(prisma, executor);

  /** Whether the provider answers at all, asked independently of the failed call (the public compiler list costs no quota). */
  // A probe that fails or does not answer within 5 seconds means the provider is not reachable.
  const providerReachable = async () => {
    try {
      return (await Promise.race([
        provider.verifySupportedLanguages(), new Promise<never>((_, reject) => setTimeout(() => reject(new Error("probe timed out")), 5000).unref())
      ])).length > 0;
    } catch { return false; }
  };
  /** Only a verified failure of the platform earns time back (see classifyPlatformFailure); a candidate's own error never does. */
  async function grantForFailure(error: unknown, interviewId: string, submissionId: string, observedMs: number) {
    const failure = await classifyPlatformFailure(error, providerReachable);
    if (!failure) return null;
    const { kind, code } = failure;
    try {
      const granted = await grantInterruption(prisma, { interviewId, submissionId, kind, code, observedMs });
      return granted && {
        policy: INTERRUPTION_POLICY.version, grantedSec: granted.grantedSec, totalGrantedSec: granted.totalSec,
        remainingBudgetSec: granted.remainingBudgetSec, expiresAt: granted.expiresAt
      };
    } catch {
      return null; // the extension is a courtesy: failing to record it must not hide the real error
    }
  }

  const schema = z.object({
    interviewQuestionId: z.string().uuid(),
    kind: z.enum(["RUN", "SUBMIT"]),
    language: z.enum(["c", "cpp", "java", "python", "javascript"]),
    sourceCode: z.string().min(1).refine((code) => Buffer.byteLength(code, "utf8") <= env.ONLINECOMPILER_MAX_SOURCE_BYTES, "Source code is too large"),
    idempotencyKey: z.string().min(1).max(200).optional()
  });

  router.post("/", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), async (req, res) => {
    if (env.EXECUTION_PROVIDER !== "onlinecompiler") {
      fail(res, 503, "EXECUTION_PROVIDER_DISABLED", "OnlineCompiler execution is not enabled");
      return;
    }
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_SUBMISSION", message: "Invalid submission request", details: parsed.error.issues } });
      return;
    }
    const { kind, language, sourceCode, idempotencyKey } = parsed.data;

    const interviewQuestion = await prisma.interviewQuestion.findUnique({
      where: { id: parsed.data.interviewQuestionId },
      include: { interview: true, question: { include: { testCases: { orderBy: { position: "asc" } } } } }
    });
    if (!interviewQuestion || interviewQuestion.interview.userId !== req.user!.id) {
      fail(res, 404, "INTERVIEW_QUESTION_NOT_FOUND", "Interview question not found");
      return;
    }

    // A repeated request gets the stored outcome, even if the interview has since ended.
    if (idempotencyKey) {
      const existing = await prisma.codeSubmission.findFirst({ where: { interviewQuestionId: interviewQuestion.id, idempotencyKey } });
      if (existing) {
        if (existing.sourceCode !== sourceCode || existing.kind !== kind || existing.language !== LANGUAGES[language]) {
          fail(res, 409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was used for a different submission");
          return;
        }
        if (existing.status === "RUNNING") {
          fail(res, 409, "DUPLICATE_SUBMISSION", "A submission is already in progress");
          return;
        }
        res.json({ data: publicSubmission(existing) });
        return;
      }
    }

    const interview = await expireIfOverdue(prisma, interviewQuestion.interview, executor);
    if (interview.status === "EXPIRED" || (interview.status === "ACTIVE" && interview.expiresAt && interview.expiresAt <= new Date())) {
      fail(res, 409, "INTERVIEW_EXPIRED", "The interview timer has expired");
      return;
    }
    if (interview.status !== "ACTIVE") {
      fail(res, 409, "INTERVIEW_NOT_ACTIVE", "Start the interview before submitting code");
      return;
    }
    // A skipped question is set aside: return to it first. A finished one takes no more submissions.
    if (interviewQuestion.finishedAt || interviewQuestion.status === "PENDING" || interviewQuestion.status === "SKIPPED") {
      fail(res, 409, "QUESTION_NOT_ACTIVE", "This is not the current question");
      return;
    }
    if (!isJudgedLanguage(language)) {
      fail(res, 400, "UNSUPPORTED_LANGUAGE", "Interview questions are judged in Python, JavaScript, C++, Java and C");
      return;
    }

    const all = interviewQuestion.question.testCases;
    const tests = kind === "RUN" ? all.filter((test) => test.isHidden === false) : all;
    if (!tests.length || tests.length > env.ONLINECOMPILER_MAX_TEST_CASES) {
      fail(res, 422, "QUESTION_NOT_JUDGEABLE", "This question cannot be judged right now");
      return;
    }

    let pending;
    try {
      pending = await prisma.codeSubmission.create({
        data: {
          id: randomUUID(), interviewQuestionId: interviewQuestion.id, kind,
          idempotencyKey: idempotencyKey ?? randomUUID(), language: LANGUAGES[language],
          sourceCode, status: "RUNNING", userId: req.user!.id, passedTests: 0, totalTests: 0
        }
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      fail(res, 409, "DUPLICATE_SUBMISSION", "A submission is already in progress");
      return;
    }
    const markFailed = () => prisma.codeSubmission
      .update({ where: { id: pending.id }, data: { status: "FAILED", verdict: "INTERNAL_ERROR", evaluatedAt: new Date() } })
      .catch(() => {});

    let result: JudgeResult;
    const startedAt = Date.now();
    try {
      result = await judge(provider, { language, sourceCode, question: interviewQuestion.question, tests });
    } catch (error) {
      await markFailed();
      // A failure the server itself observed in the execution platform earns time back in a Stress interview (interruption-v1.0).
      const interruption = await grantForFailure(error, interview.id, pending.id, Date.now() - startedAt);
      const details = interruption ? { interruption } : undefined;
      const send = (status: number, code: string, message: string) => res.status(status).json({ error: { code, message, ...(details && { details }) } });
      if (error instanceof OnlineCompilerProviderError) send(error.statusCode, error.code, error.message);
      else if (error instanceof UnjudgeableQuestionError) send(422, "QUESTION_NOT_JUDGEABLE", "This question cannot be judged right now");
      else send(502, "SUBMISSION_EXECUTION_FAILED", "Submission execution failed");
      return;
    }

    // The interview may have been paused, ended or timed out while the code ran.
    const fresh = await prisma.interview.findUnique({ where: { id: interview.id } });
    if (!fresh || fresh.status !== "ACTIVE" || (fresh.expiresAt && fresh.expiresAt <= new Date())) {
      await markFailed();
      fail(res, 409, "INTERVIEW_STATE_CHANGED", "Interview is no longer active");
      return;
    }

    const verdict = toStoredVerdict(result.verdict);
    const graded = verdict !== "INTERNAL_ERROR";
    // Only a RUN stores program output: it has seen nothing but visible tests.
    const run = kind === "RUN";
    const output = run
      ? result.tests.map((test) => `Test ${test.position}: ${test.verdict}${"actual" in test ? ` -> ${JSON.stringify(test.actual)}` : ""}${test.error ? ` (${test.error})` : ""}`).join("\n")
      : null;

    const finish = (db: { codeSubmission: PrismaClient["codeSubmission"] }) => db.codeSubmission.update({
      where: { id: pending.id },
      data: {
        status: graded ? "COMPLETED" : "FAILED", verdict,
        passedTests: result.passed, totalTests: result.total,
        stdout: output, stderr: run ? result.stderr || null : null,
        compileOutput: run && verdict === "COMPILATION_ERROR" ? result.stderr : null,
        runtimeMs: result.runtimeMs, memoryKb: result.memoryKb, executionTime: result.runtimeMs, memoryUsed: result.memoryKb,
        diagnostics: { results: result.tests.map(({ position, hidden, verdict: outcome }) => ({ position, hidden, verdict: outcome })) },
        providerStatus: "success", evaluatedAt: new Date()
      }
    });

    let completed: Awaited<ReturnType<typeof finish>>;
    let advance: { closed: boolean; advanced: boolean; nextInterviewQuestionId: string | null; allQuestionsClosed: boolean; completed: boolean; skippedInterviewQuestionIds: string[] } | undefined;
    if (kind === "SUBMIT" && graded) {
      // A graded official submission is stored, counted against its question and, if accepted, the interview moves on: all or nothing.
      try {
        const recorded = await interviews.recordGradedSubmission(interviewQuestion.id, verdict, finish);
        completed = recorded.stored;
        advance = { closed: recorded.closed, advanced: recorded.advanced, nextInterviewQuestionId: recorded.nextInterviewQuestionId, allQuestionsClosed: recorded.allQuestionsClosed, completed: recorded.completed, skippedInterviewQuestionIds: recorded.skippedInterviewQuestionIds };
      } catch (error) {
        await markFailed();
        if (error instanceof InterviewError) return void fail(res, error.status, error.code, error.message);
        throw error;
      }
      try {
        // Only an acceptance finishes a question here; otherwise it is rated when the question ends.
        await ratingService.handleSubmissionCompleted(completed);
      } catch {
        console.error("rating update failed for submission", completed.id);
      }
      // The final question was accepted and nothing is left: the interview has completed itself, so it is rated and announced like any other.
      if (advance?.completed) await interviews.afterAutoComplete(req.user!.id, interview.id);
    } else {
      // A RUN is practice and an internal error is our fault: neither is an attempt.
      completed = await finish(prisma);
    }

    res.json({
      data: {
        ...publicSubmission(completed),
        ...(advance && { advance }),
        tests: result.tests.filter((test) => !test.hidden).map(({ position, verdict: outcome, actual }) => ({ position, verdict: outcome, ...(run && { actual }) }))
      }
    });
  });

  router.get("/", requireAuth(prisma, env), async (req, res) => {
    const page = Math.max(1, Math.trunc(Number(req.query.page)) || 1);
    const limit = Math.min(100, Math.max(1, Math.trunc(Number(req.query.limit)) || 20));
    const filter = z.object({ interviewId: z.string().uuid().optional(), interviewQuestionId: z.string().uuid().optional(), kind: z.enum(["RUN", "SUBMIT"]).optional() }).safeParse(req.query);
    if (!filter.success) return void fail(res, 400, "INVALID_REQUEST", "Invalid request");
    const { interviewId, interviewQuestionId, kind } = filter.data;
    const where = { userId: req.user!.id, interviewQuestionId, kind, ...(interviewId && { interviewQuestion: { interviewId } }) };
    const [items, total] = await Promise.all([
      prisma.codeSubmission.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
      prisma.codeSubmission.count({ where })
    ]);
    res.json({ data: { items: items.map(publicSubmission), page, limit, total } });
  });

  router.get("/:id", requireAuth(prisma, env), async (req, res) => {
    const id = String(req.params.id);
    const row = z.string().uuid().safeParse(id).success ? await prisma.codeSubmission.findFirst({ where: { id, userId: req.user!.id } }) : null;
    if (!row) return void fail(res, 404, "SUBMISSION_NOT_FOUND", "Submission not found");
    res.json({ data: publicSubmission(row) });
  });

  return router;
}
