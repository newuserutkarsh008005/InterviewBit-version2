import { Router } from "express";
import { z } from "zod";
import type { Environment } from "../../config/environment.js";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireCsrf } from "../../middleware/security.js";
import { OnlineCompilerProvider, OnlineCompilerProviderError } from "../execution/onlinecompiler.provider.js";
import { ExecutionService } from "../execution/execution.service.js";
import { readNavFeatured, readTest, registerAdmin, testPhase } from "./admin.js";
import { buildJob, grade, PYTHON_RUNNER, type OppeTest } from "./judge.js";

export function createOppeRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const auth = requireAuth(prisma, env);
  const provider = new OnlineCompilerProvider({ baseUrl: env.ONLINECOMPILER_BASE_URL, apiKey: env.ONLINECOMPILER_API_KEY ?? "", timeoutMs: env.ONLINECOMPILER_REQUEST_TIMEOUT });
  const executions = new ExecutionService(provider);

  registerAdmin(router, prisma, env, provider);

  router.get("/nav-feature", async (_req, res) => { res.json({ data: await readNavFeatured(prisma) }); });

  /** What a student sees before entering: whether a test is open and how long it is. */
  router.get("/test", auth, async (_req, res) => {
    const test = await readTest(prisma);
    // `now` lets the page count down by the server's clock, not the student's.
    res.json({ data: test && { id: test.id, name: test.name, startsAt: test.startsAt, now: new Date().toISOString(), minutes: test.minutes, questions: test.slugs.length } });
  });

  router.get("/leaderboard", auth, async (_req, res) => {
    const test = await readTest(prisma);
    if (!test) return res.json({ data: { testId: null, rows: [] } });
    const grouped = await prisma.pythonOppeScore.groupBy({
      by: ["userId"], where: { testId: test.id, questionSlug: { in: test.slugs } },
      _sum: { points: true }, _max: { updatedAt: true },
      orderBy: [{ _sum: { points: "desc" } }, { _max: { updatedAt: "asc" } }]
    });
    const users = await prisma.user.findMany({ where: { id: { in: grouped.map((row) => row.userId) }, status: "ACTIVE" }, select: { id: true, name: true } });
    const names = new Map(users.map((user) => [user.id, user.name?.trim() || "Candidate"]));
    const rows = grouped.filter((row) => names.has(row.userId)).map((row, index) => ({ rank: index + 1, userId: row.userId, name: names.get(row.userId)!, score: row._sum.points ?? 0, questionsScored: 0, updatedAt: row._max.updatedAt }));
    // Number of scored questions is useful for distinguishing a complete score from a partial one.
    const counts = await prisma.pythonOppeScore.groupBy({ by: ["userId"], where: { testId: test.id, questionSlug: { in: test.slugs } }, _count: { _all: true } });
    const countByUser = new Map(counts.map((row) => [row.userId, row._count._all]));
    for (const row of rows) row.questionsScored = countByUser.get(row.userId) ?? 0;
    res.json({ data: { testId: test.id, testName: test.name, totalQuestions: test.slugs.length, rows } });
  });

  router.get("/history", auth, async (req, res) => {
    const grouped = await prisma.pythonOppeScore.groupBy({
      by: ["testId", "testName", "totalQuestions", "testStartsAt"],
      where: { userId: req.user!.id },
      _sum: { points: true }, _count: { _all: true }, _max: { updatedAt: true },
      orderBy: [{ _max: { updatedAt: "desc" } }]
    });
    res.json({ data: grouped.map((test) => ({
      testId: test.testId, testName: test.testName, totalQuestions: test.totalQuestions,
      score: test._sum.points ?? 0, questionsScored: test._count._all,
      updatedAt: test._max.updatedAt, startsAt: test.testStartsAt
    })) });
  });

  router.get("/questions", auth, async (_req, res) => {
    // Nothing is shown before the start time. Afterwards the questions stay readable beside the score.
    const test = await readTest(prisma);
    const slugs = test && testPhase(test) !== "upcoming" ? test.slugs : [];
    const found = await prisma.pythonOppeQuestion.findMany({
      where: { slug: { in: slugs } },
      select: { slug: true, exam: true, section: true, problem: true, title: true, kind: true, functionName: true, statement: true, starterCode: true, examples: true }
    });
    // In the order the admin chose.
    res.json({ data: slugs.flatMap((slug) => found.filter((q) => q.slug === slug)) });
  });

  router.post("/questions/:slug/run", auth, requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), async (req, res) => {
    const fail = (status: number, code: string, message: string) => void res.status(status).json({ error: { code, message } });
    if (env.EXECUTION_PROVIDER !== "onlinecompiler") return fail(503, "EXECUTION_PROVIDER_DISABLED", "OnlineCompiler execution is not enabled");
    const parsed = z.object({
      mode: z.enum(["program", "tests", "submit"]),
      sourceCode: z.string().min(1).refine((code) => Buffer.byteLength(code, "utf8") <= env.ONLINECOMPILER_MAX_SOURCE_BYTES, "Source code is too large"),
      stdin: z.string().refine((input) => Buffer.byteLength(input, "utf8") <= env.ONLINECOMPILER_MAX_STDIN_LENGTH, "Input is too large").default("")
    }).safeParse(req.body);
    if (!parsed.success) return fail(400, "INVALID_EXECUTION_REQUEST", "Invalid execution request");
    const question = await prisma.pythonOppeQuestion.findUnique({ where: { slug: String(req.params.slug) } });
    const test = await readTest(prisma);
    const admin = req.user!.role === "ADMIN";
    if (!question || (!admin && !test?.slugs.includes(question.slug))) return fail(404, "QUESTION_NOT_FOUND", "Question not found");
    if (!admin && testPhase(test!) !== "open") return fail(403, "TEST_NOT_OPEN", "The test is not open right now");

    const { mode, sourceCode, stdin } = parsed.data;
    try {
      if (mode === "program") {
        const [result] = await executions.runVisible({ language: "python", sourceCode, stdin });
        res.json({ data: result });
        return;
      }
      const stored = question.testCases as OppeTest[];
      const tests = mode === "submit" ? stored : stored.filter((test) => !test.hidden);
      const job = buildJob(sourceCode, question.kind, tests);
      const raw = await provider.run({ language: "python", sourceCode: PYTHON_RUNNER, stdin: job.stdin });
      const result = grade(String(raw.output ?? ""), job.marker, question.kind, tests, raw.exit_code);
      if (mode === "submit" && !admin && test && test.slugs.includes(question.slug)) {
        const points = result.total ? Math.round((100 * result.passed) / result.total) : 0;
        const where = { testId_userId_questionSlug: { testId: test.id, userId: req.user!.id, questionSlug: question.slug } };
        const previous = await prisma.pythonOppeScore.findUnique({ where });
        if (!previous) {
          await prisma.pythonOppeScore.createMany({ data: [{ testId: test.id, testName: test.name, totalQuestions: test.slugs.length, testStartsAt: new Date(test.startsAt), userId: req.user!.id, questionSlug: question.slug, points, passedTests: result.passed, totalTests: result.total, updatedAt: new Date() }], skipDuplicates: true });
        } else if (points > previous.points) {
          await prisma.pythonOppeScore.updateMany({ where: { ...where.testId_userId_questionSlug, points: { lt: points } }, data: { testName: test.name, totalQuestions: test.slugs.length, testStartsAt: new Date(test.startsAt), points, passedTests: result.passed, totalTests: result.total } });
        }
      }
      const detail = result.failed && [`Input:\n${result.failed.input}`, result.failed.actual !== undefined && `Your output:\n${result.failed.actual}`, `Expected:\n${result.failed.expected}`].filter(Boolean).join("\n\n");
      res.json({ data: {
        verdict: result.verdict, kind: mode === "submit" ? "SUBMIT" : "RUN", passedTests: result.passed, totalTests: result.total,
        stdout: detail || "", stderr: result.error ?? "", runtimeMs: raw.time ? Math.round(Number(raw.time) * 1000) : null
      } });
    } catch (error) {
      if (error instanceof OnlineCompilerProviderError) return fail(error.statusCode, error.code, error.message);
      return fail(502, "EXECUTION_PROVIDER_FAILURE", "Code execution provider failed");
    }
  });

  return router;
}
