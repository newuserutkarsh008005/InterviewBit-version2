/*
 * Practice on the public question bank. A practice question that is finished (accepted, or its session ended) is rated by
 * rating-v1.0 like an interview question. Practice never touches interviews or the mastery tables.
 */
import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, guards, isMissingSchema, pageShape, parse, FeatureUnavailableError } from "../../common/http.js";
import { OnlineCompilerProvider, OnlineCompilerProviderError } from "../execution/onlinecompiler.provider.js";
import { isJudgedLanguage, judge, toStoredVerdict, UnjudgeableQuestionError, type JudgeResult } from "../execution/judge.js";
import { activeQuestions, findActive, testsFromRecord } from "../questions/bank.js";
import { failedTest, publicSubmission } from "../questions/serialize.js";
import { recommend } from "../intelligence/recommend.js";
import { loadAttempts, solveSummary, streaks } from "../analytics/activity.js";
import { RatingAndMasteryService } from "../intelligence/rating.service.js";

const LANGUAGES = { python: "PYTHON", javascript: "JAVASCRIPT", c: "C", cpp: "CPP", java: "JAVA" } as const;
const filterShape = {
  topic: z.string().max(100).optional(),
  subtopic: z.string().max(100).optional(),
  pattern: z.string().max(100).optional(),
  company: z.string().max(100).optional(),
  difficulty: z.enum(["EASY", "MEDIUM", "HARD"]).optional()
};

/** Practice needs its own tables; say so plainly when the migration has not been applied. */
const stored = <T>(work: PromiseLike<T>): Promise<T> => Promise.resolve(work).catch((error) => {
  if (isMissingSchema(error)) throw new FeatureUnavailableError("Practice needs a database migration that has not been applied");
  throw error;
});

const publicSession = (row: any) => ({
  id: row.id, status: row.status, filters: row.filters, createdAt: row.createdAt, endedAt: row.endedAt,
  ...(row.submissions && { submissions: row.submissions.map(publicPractice) })
});
const publicPractice = (row: any) => {
  const { interviewQuestionId: _none, ...rest } = publicSubmission(row);
  return { ...rest, questionSlug: row.questionSlug, sessionId: row.sessionId };
};

export function createPracticeRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);
  const provider = new OnlineCompilerProvider({
    baseUrl: env.ONLINECOMPILER_BASE_URL, apiKey: env.ONLINECOMPILER_API_KEY ?? "", timeoutMs: env.ONLINECOMPILER_REQUEST_TIMEOUT
  });
  const ratings = new RatingAndMasteryService(prisma);
  /** Rating is best effort here: it must not turn a judged submission or an ended session into an error. */
  const rate = (work: () => Promise<unknown>) => work().catch((error) => console.error("practice rating failed", (error as { code?: string }).code ?? (error as Error).message));
  const notFound = (res: any) => fail(res, 404, "NOT_FOUND", "Practice record not found");
  router.param("id", (_req, res, next, id) => (z.string().uuid().safeParse(id).success ? next() : void notFound(res)));

  router.get("/next", auth, async (req, res) => {
    const query = parse(res, z.object({ ...filterShape, limit: z.coerce.number().int().min(1).max(20).default(1) }), req.query);
    if (!query) return;
    const { limit, ...filter } = query;
    res.json({ data: await recommend(prisma, req.user!.id, filter, limit) });
  });

  router.post("/sessions", auth, csrf, async (req, res) => {
    const filters = parse(res, z.strictObject(filterShape), req.body);
    if (!filters) return;
    const session = await stored(prisma.practiceSession.create({ data: { id: randomUUID(), userId: req.user!.id, filters } }));
    res.status(201).json({ data: { ...publicSession(session), recommendation: await recommend(prisma, req.user!.id, filters, 1) } });
  });

  router.get("/sessions", auth, async (req, res) => {
    const query = parse(res, z.object(pageShape), req.query);
    if (!query) return;
    const where = { userId: req.user!.id };
    const [items, total] = await stored(Promise.all([
      prisma.practiceSession.findMany({ where, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.limit, take: query.limit }),
      prisma.practiceSession.count({ where })
    ]));
    res.json({ data: { items: items.map(publicSession), ...query, total } });
  });

  const ownSession = (userId: string, id: string) => stored(prisma.practiceSession.findFirst({
    where: { id, userId }, include: { submissions: { orderBy: { createdAt: "desc" } } }
  }));

  router.get("/sessions/:id", auth, async (req, res) => {
    const session = await ownSession(req.user!.id, String(req.params.id));
    if (!session) return notFound(res);
    res.json({ data: publicSession(session) });
  });

  // A session begins ACTIVE when it is created, so there is no separate start. "end" completes it; "abandon" gives it up.
  for (const [action, status] of [["end", "ENDED"], ["abandon", "ABANDONED"]] as const) {
    router.post(`/sessions/:id/${action}`, auth, csrf, async (req, res) => {
      const id = String(req.params.id);
      if (!(await ownSession(req.user!.id, id))) return notFound(res);
      const ended = await prisma.practiceSession.updateMany({ where: { id, userId: req.user!.id, status: "ACTIVE" }, data: { status, endedAt: new Date() } });
      // Ending a session finishes the questions attempted in it. A repeated call finds them already rated.
      if (ended.count) await rate(() => ratings.finalizePracticeSession(req.user!.id, id));
      res.json({ data: publicSession(await ownSession(req.user!.id, id)) });
    });
  }

  router.get("/sessions/:id/summary", auth, async (req, res) => {
    const session = await ownSession(req.user!.id, String(req.params.id));
    if (!session) return notFound(res);
    const perQuestion = new Map<string, { questionSlug: string; runs: number; submissions: number; solved: boolean }>();
    for (const row of session.submissions) {
      const entry = perQuestion.get(row.questionSlug) ?? { questionSlug: row.questionSlug, runs: 0, submissions: 0, solved: false };
      if (row.kind === "RUN") entry.runs++;
      else if (row.status === "COMPLETED") { entry.submissions++; entry.solved ||= row.verdict === "ACCEPTED"; }
      perQuestion.set(row.questionSlug, entry);
    }
    const official = session.submissions.filter((row) => row.kind === "SUBMIT" && row.status === "COMPLETED");
    res.json({
      data: {
        id: session.id, status: session.status, filters: session.filters, startedAt: session.createdAt, endedAt: session.endedAt,
        durationSec: Math.round(((session.endedAt ?? new Date()).getTime() - session.createdAt.getTime()) / 1000),
        runs: session.submissions.filter((row) => row.kind === "RUN").length, officialSubmissions: official.length,
        accepted: official.filter((row) => row.verdict === "ACCEPTED").length, questions: [...perQuestion.values()]
      }
    });
  });

  /* revision-v1.0: a solved question is due again INTERVALS[n] days after you last solved or revised it, where n is
     how many revisions you have recorded (the last interval repeats). Fixed intervals; there is no forgetting model. */
  const INTERVALS = [3, 7, 14, 30, 60];
  router.get("/revision", auth, async (req, res) => {
    const userId = req.user!.id;
    const [attempts, records, revisions] = await Promise.all([loadAttempts(prisma, userId), activeQuestions(prisma), stored(prisma.practiceRevision.findMany({ where: { userId } })).catch(() => [])]);
    const titles = new Map(records.map((record) => [record.slug, record.title]));
    const now = Date.now();
    const queue = [...solveSummary(attempts).solved].filter((slug) => titles.has(slug)).map((slug) => {
      const solvedAt = Math.max(...attempts.filter((row) => row.slug === slug && row.kind === "SUBMIT" && row.verdict === "ACCEPTED").map((row) => row.createdAt.getTime()));
      const revision = revisions.find((row) => row.questionSlug === slug);
      const last = Math.max(solvedAt, revision?.lastRevisedAt.getTime() ?? 0);
      const count = revision?.count ?? 0;
      const dueAt = last + INTERVALS[Math.min(count, INTERVALS.length - 1)]! * 86_400_000;
      return { slug, title: titles.get(slug)!, revisions: count, lastActivityAt: new Date(last), dueAt: new Date(dueAt), overdueDays: Math.floor((now - dueAt) / 86_400_000) };
    });
    res.json({ data: { policy: "revision-v1.0", intervalsDays: INTERVALS, due: queue.filter((item) => item.dueAt.getTime() <= now).sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime()), upcoming: queue.filter((item) => item.dueAt.getTime() > now).sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime()) } });
  });

  // The path parameter is the question's slug.
  router.post("/revision/:questionId", auth, csrf, async (req, res) => {
    const slug = String(req.params.questionId);
    const userId = req.user!.id;
    if (!(await findActive(prisma, slug))) return fail(res, 404, "QUESTION_NOT_FOUND", "Question not found");
    if (!solveSummary(await loadAttempts(prisma, userId)).solved.has(slug)) return fail(res, 409, "NOT_SOLVED", "Only solved questions can be revised");
    const now = new Date();
    const row = await stored(prisma.practiceRevision.upsert({ where: { userId_questionSlug: { userId, questionSlug: slug } }, create: { userId, questionSlug: slug, count: 1, lastRevisedAt: now }, update: { count: { increment: 1 }, lastRevisedAt: now } }));
    res.status(201).json({ data: { slug, revisions: row.count, lastRevisedAt: row.lastRevisedAt } });
  });

  /* ---- practice settings: stored with preferences, under their own key ---- */
  const settingsSchema = z.strictObject({ ...filterShape, sessionSize: z.number().int().min(1).max(20) }).partial();
  router.get("/settings", auth, async (req, res) => {
    const row = await stored(prisma.userPreference.findUnique({ where: { userId: req.user!.id } }));
    res.json({ data: (row?.data as any)?.practiceSettings ?? {} });
  });
  router.put("/settings", auth, csrf, async (req, res) => {
    const settings = parse(res, settingsSchema, req.body);
    if (!settings) return;
    const userId = req.user!.id;
    const row = await stored(prisma.userPreference.findUnique({ where: { userId } }));
    const data = { ...((row?.data as object) ?? {}), practiceSettings: settings };
    await prisma.userPreference.upsert({ where: { userId }, create: { userId, data }, update: { data } });
    res.json({ data: settings });
  });

  const submissionSchema = z.object({
    questionSlug: z.string().min(1).max(200),
    sessionId: z.string().uuid().optional(),
    kind: z.enum(["RUN", "SUBMIT"]),
    language: z.enum(["c", "cpp", "java", "python", "javascript"]),
    sourceCode: z.string().min(1).refine((code) => Buffer.byteLength(code, "utf8") <= env.ONLINECOMPILER_MAX_SOURCE_BYTES, "Source code is too large"),
    idempotencyKey: z.string().min(1).max(200).optional()
  });

  router.post("/submissions", auth, csrf, async (req, res) => {
    if (env.EXECUTION_PROVIDER !== "onlinecompiler") return fail(res, 503, "EXECUTION_PROVIDER_DISABLED", "OnlineCompiler execution is not enabled");
    const body = parse(res, submissionSchema, req.body);
    if (!body) return;
    const userId = req.user!.id;
    const { kind, language, sourceCode, questionSlug, sessionId } = body;
    const key = body.idempotencyKey ?? req.header("Idempotency-Key")?.slice(0, 200) ?? randomUUID();

    const existing = await stored(prisma.practiceSubmission.findFirst({ where: { userId, idempotencyKey: key } }));
    if (existing) {
      if (existing.sourceCode !== sourceCode || existing.kind !== kind || existing.questionSlug !== questionSlug || existing.language !== LANGUAGES[language]) {
        return fail(res, 409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was used for a different submission");
      }
      if (existing.status === "RUNNING") return fail(res, 409, "DUPLICATE_SUBMISSION", "A submission is already in progress");
      return void res.json({ data: publicPractice(existing) });
    }

    const record = await findActive(prisma, questionSlug);
    if (!record) return fail(res, 404, "QUESTION_NOT_FOUND", "Question not found");
    if (!isJudgedLanguage(language)) return fail(res, 400, "UNSUPPORTED_LANGUAGE", "Questions are judged in Python, JavaScript, C++, Java and C");
    if (sessionId) {
      const session = await ownSession(userId, sessionId);
      if (!session) return notFound(res);
      if (session.status !== "ACTIVE") return fail(res, 409, "PRACTICE_SESSION_ENDED", "This practice session has ended");
    }
    const all = testsFromRecord(record);
    const tests = kind === "RUN" ? all.filter((test: any) => !test.isHidden) : all;
    if (!tests.length || tests.length > env.ONLINECOMPILER_MAX_TEST_CASES) return fail(res, 422, "QUESTION_NOT_JUDGEABLE", "This question cannot be judged right now");

    let pending;
    try {
      pending = await prisma.practiceSubmission.create({
        data: { id: randomUUID(), userId, sessionId, questionSlug, kind, language: LANGUAGES[language], sourceCode, idempotencyKey: key, status: "RUNNING" }
      });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      return fail(res, 409, "DUPLICATE_SUBMISSION", "A submission is already in progress");
    }

    let result: JudgeResult;
    try {
      result = await judge(provider, { language, sourceCode, question: record, tests });
    } catch (error) {
      await prisma.practiceSubmission.update({ where: { id: pending.id }, data: { status: "FAILED", verdict: "INTERNAL_ERROR", evaluatedAt: new Date() } }).catch(() => {});
      if (error instanceof OnlineCompilerProviderError) return fail(res, error.statusCode, error.code, error.message);
      if (error instanceof UnjudgeableQuestionError) return fail(res, 422, "QUESTION_NOT_JUDGEABLE", "This question cannot be judged right now");
      return fail(res, 502, "SUBMISSION_EXECUTION_FAILED", "Submission execution failed");
    }

    const verdict = toStoredVerdict(result.verdict);
    const run = kind === "RUN";
    const completed = await prisma.practiceSubmission.update({
      where: { id: pending.id },
      data: {
        status: verdict === "INTERNAL_ERROR" ? "FAILED" : "COMPLETED", verdict,
        passedTests: result.passed, totalTests: result.total, runtimeMs: result.runtimeMs, memoryKb: result.memoryKb,
        stdout: run ? result.tests.map((test) => `Test ${test.position}: ${test.verdict}${"actual" in test ? ` -> ${JSON.stringify(test.actual)}` : ""}${test.error ? ` (${test.error})` : ""}`).join("\n") : null,
        stderr: run ? result.stderr || null : null,
        compileOutput: run && verdict === "COMPILATION_ERROR" ? result.stderr : null,
        evaluatedAt: new Date()
      }
    });
    if (kind === "SUBMIT" && verdict === "ACCEPTED") await rate(() => ratings.finalizePractice(userId, questionSlug, sessionId ?? null));
    res.json({
      data: {
        ...publicPractice(completed),
        // Practice only: interviews and contests never reveal a hidden test.
        ...(!run && { failedTest: failedTest(record, tests, result.tests) }),
        tests: result.tests.filter((test) => !test.hidden).map(({ position, verdict: outcome, actual }) => ({ position, verdict: outcome, ...(run && { actual }) }))
      }
    });
  });

  router.get("/submissions", auth, async (req, res) => {
    const query = parse(res, z.object({ ...pageShape, questionSlug: z.string().max(200).optional(), sessionId: z.string().uuid().optional(), kind: z.enum(["RUN", "SUBMIT"]).optional() }), req.query);
    if (!query) return;
    const { page, limit, ...filter } = query;
    const where = { userId: req.user!.id, ...filter };
    const [items, total] = await stored(Promise.all([
      prisma.practiceSubmission.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
      prisma.practiceSubmission.count({ where })
    ]));
    res.json({ data: { items: items.map(publicPractice), page, limit, total } });
  });

  router.get("/submissions/:id", auth, async (req, res) => {
    const row = await stored(prisma.practiceSubmission.findFirst({ where: { id: String(req.params.id), userId: req.user!.id } }));
    if (!row) return notFound(res);
    res.json({ data: publicPractice(row) });
  });

  router.get("/statistics", auth, async (req, res) => {
    const attempts = (await loadAttempts(prisma, req.user!.id)).filter((row) => row.source === "practice");
    const summary = solveSummary(attempts);
    res.json({
      data: {
        runs: attempts.filter((row) => row.kind === "RUN").length,
        officialSubmissions: summary.submissions,
        questionsAttempted: summary.attempted.size,
        questionsSolved: summary.solved.size,
        accuracy: summary.accuracy,
        streak: streaks(attempts)
      }
    });
  });

  return router;
}
