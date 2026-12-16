import { leagueFor } from "../intelligence/rating/league.js";
import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, guards, isMissingSchema, pageShape, parse, FeatureUnavailableError } from "../../common/http.js";
import { requireRole } from "../auth/auth.middleware.js";
import { OnlineCompilerProvider, OnlineCompilerProviderError } from "../execution/onlinecompiler.provider.js";
import { isJudgedLanguage, judge, toStoredVerdict, UnjudgeableQuestionError } from "../execution/judge.js";
import { activeQuestions, findActive, testsFromRecord } from "../questions/bank.js";
import { publicQuestion, visibleTests } from "../questions/serialize.js";
import { notify } from "../../common/notify.js";
import { CONTEST_POLICY, standings } from "./scoring.js";
import { pickProblems } from "./company-picker.js";
import { contestProblem } from "./contest.rules.js";
import { actorOf, audited, type Tx } from "../admin/audit.js";
import { settingsFor } from "../admin/settings.js";
import { contestRatingFor, rateFinishedContest } from "./contest.rating.js";

const LANGUAGES = { python: "PYTHON", javascript: "JAVASCRIPT", c: "C", cpp: "CPP", java: "JAVA" } as const;
const stored = <T>(work: PromiseLike<T>): Promise<T> => Promise.resolve(work).catch((error) => {
  if (isMissingSchema(error)) throw new FeatureUnavailableError("Contests need a database migration that has not been applied");
  throw error;
});
const phaseOf = (contest: { startsAt: Date; endsAt: Date }, now = new Date()) => now < contest.startsAt ? "upcoming" : now < contest.endsAt ? "active" : "ended";
const publicContest = (contest: any, now = new Date()) => ({
  id: contest.id, slug: contest.slug, title: contest.title, description: contest.description, companySlug: contest.companySlug,
  status: contest.status, phase: phaseOf(contest, now), startsAt: contest.startsAt, endsAt: contest.endsAt, durationSec: contest.durationSec,
  problemCount: contest.problems?.length ?? 0, participants: contest._count?.attempts ?? undefined
});
const attemptState = (attempt: any, now = new Date()) => ({
  startedAt: attempt.startedAt, endsAt: attempt.endsAt, finishedAt: attempt.finishedAt,
  status: attempt.finishedAt ? "FINISHED" : now >= attempt.endsAt ? "EXPIRED" : "ACTIVE",
  remainingSec: attempt.finishedAt ? 0 : Math.max(0, Math.floor((attempt.endsAt.getTime() - now.getTime()) / 1000))
});
const attemptOver = (attempt: any, now = new Date()) => Boolean(attempt.finishedAt) || now >= attempt.endsAt;

export function createContestRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);
  const provider = new OnlineCompilerProvider({ baseUrl: env.ONLINECOMPILER_BASE_URL, apiKey: env.ONLINECOMPILER_API_KEY ?? "", timeoutMs: env.ONLINECOMPILER_REQUEST_TIMEOUT });
  const notFound = (res: any) => fail(res, 404, "CONTEST_NOT_FOUND", "Contest not found");
  const settings = settingsFor(prisma, env);
  /** The administrator can switch contest participation off at runtime; reading the list stays available. */
  const open = async (_req: any, res: any, next: any) => {
    try { if (await settings.bool("contests_enabled")) return next(); } catch { return next(); }
    fail(res, 503, "CONTESTS_DISABLED", "Contests are paused right now");
  };

  /** A contest by id or slug. Drafts are visible to administrators only. */
  const find = async (ref: string, user?: { role: string }) => {
    const byId = z.string().uuid().safeParse(ref).success;
    const contest = await stored(prisma.contest.findFirst({
      where: byId ? { id: ref } : { slug: ref }, include: { problems: { orderBy: { position: "asc" } }, _count: { select: { attempts: true } } }
    }));
    return contest && (contest.status === "PUBLISHED" || user?.role === "ADMIN") ? contest : null;
  };

  const list = (fixed?: "upcoming" | "active" | "ended") => async (req: any, res: any) => {
    const query = parse(res, z.object({ ...pageShape, phase: z.enum(["upcoming", "active", "ended"]).optional(), company: z.string().max(100).optional() }), req.query);
    if (!query) return;
    const phase = fixed ?? query.phase;
    const now = new Date();
    const where = {
      status: "PUBLISHED", ...(query.company && { companySlug: query.company }),
      ...(phase === "upcoming" && { startsAt: { gt: now } }),
      ...(phase === "active" && { startsAt: { lte: now }, endsAt: { gt: now } }),
      ...(phase === "ended" && { endsAt: { lte: now } })
    };
    const [rows, total] = await stored(Promise.all([
      prisma.contest.findMany({ where, include: { problems: true, _count: { select: { attempts: true } } }, orderBy: { startsAt: phase === "ended" ? "desc" : "asc" }, skip: (query.page - 1) * query.limit, take: query.limit }),
      prisma.contest.count({ where })
    ]));
    res.json({ data: { items: rows.map((row) => publicContest(row, now)), page: query.page, limit: query.limit, total } });
  };
  router.get("/", list());
  router.get("/upcoming", list("upcoming"));
  router.get("/active", list("active"));

  router.get("/:id", async (req, res, next) => {
    const contest = await find(String(req.params.id));
    if (contest) return void res.json({ data: { ...publicContest(contest), policy: CONTEST_POLICY } });
    // Drafts and cancelled contests are not public, but an administrator signed in can still open them.
    if (!req.cookies?.access_token && !req.get("authorization")) return notFound(res);
    auth(req, res, async (error?: unknown) => {
      if (error) return next(error);
      try {
        const hidden = await find(String(req.params.id), req.user!);
        if (!hidden) return notFound(res);
        res.json({ data: { ...publicContest(hidden), policy: CONTEST_POLICY } });
      } catch (failure) { next(failure); }
    });
  });

  /* ---- Administrators ---- */
  const problemShape = z.object({ questionSlug: z.string().min(1).max(200), points: z.number().int().min(1).max(1000).default(100) });
  const contestShape = z.strictObject({
    slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(100), title: z.string().trim().min(1).max(200), description: z.string().max(5000).default(""),
    companySlug: z.string().max(100).optional(), startsAt: z.coerce.date(), endsAt: z.coerce.date(), durationSec: z.number().int().min(300).max(28_800),
    problems: z.array(problemShape).min(1).max(20)
  });
  const check = (body: z.infer<typeof contestShape>) => contestProblem(prisma, body);

  router.post("/", auth, requireRole("ADMIN"), csrf, async (req, res) => {
    const body = parse(res, contestShape, req.body);
    if (!body) return;
    const problem = await check(body);
    if (problem) return fail(res, 422, "INVALID_CONTEST", problem);
    try {
      const { problems, ...rest } = body;
      const created = await audited(prisma, actorOf(req), (made) => ({ action: "contest.create", targetType: "contest", targetId: made.id, summary: `Created draft contest ${made.slug}`, after: { slug: made.slug, title: made.title, problems: made.problems.length } }),
        (tx: Tx) => tx.contest.create({
          data: { id: randomUUID(), ...rest, problems: { create: problems.map((item, index) => ({ position: index + 1, ...item })) } },
          include: { problems: true }
        }));
      res.status(201).json({ data: publicContest(created) });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") return fail(res, 409, "CONTEST_SLUG_TAKEN", "A contest with this slug exists");
      throw error;
    }
  });

  /** A contest for one company, with problems chosen from the company data: a mix of difficulties, most often asked first. Created as a draft unless `publish` is true. */
  const fromCompany = z.strictObject({
    companySlug: z.string().min(1).max(100), title: z.string().trim().min(1).max(200).optional(), slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(100).optional(),
    startsAt: z.coerce.date(), endsAt: z.coerce.date(), durationSec: z.number().int().min(300).max(28_800), problemCount: z.number().int().min(2).max(10).default(5),
    publish: z.boolean().default(false), dryRun: z.boolean().default(false)
  });
  router.post("/from-company", auth, requireRole("ADMIN"), csrf, async (req, res) => {
    const body = parse(res, fromCompany, req.body);
    if (!body) return;
    const records = await activeQuestions(prisma, { company: body.companySlug });
    const name = records[0]?.companyDetails?.find((item) => item.slug === body.companySlug)?.name;
    if (!name) return fail(res, 404, "COMPANY_NOT_FOUND", "No stored questions for this company");
    const picks = pickProblems(records, body.companySlug, body.problemCount);
    if (picks.length < body.problemCount) return fail(res, 422, "NOT_ENOUGH_QUESTIONS", `${name} has only ${picks.length} judgeable questions stored, fewer than the ${body.problemCount} requested`);
    const day = body.startsAt.toISOString().slice(0, 10);
    const contest = {
      slug: body.slug ?? `${body.companySlug}-${day}`, title: body.title ?? `${name} contest, ${day}`,
      description: `${picks.length} problems from the questions ${name} asks most often, from easy to hard.`,
      companySlug: body.companySlug, startsAt: body.startsAt, endsAt: body.endsAt, durationSec: body.durationSec,
      problems: picks.map((item) => ({ questionSlug: item.slug, points: item.points }))
    };
    const problem = await check(contest);
    if (problem) return fail(res, 422, "INVALID_CONTEST", problem);
    if (body.publish && body.endsAt <= new Date()) return fail(res, 409, "CONTEST_ENDED", "The contest window has already passed");
    const selection = picks.map((item, index) => ({ position: index + 1, ...item }));
    // A preview writes nothing, not even an audit row: it shows exactly what a real request with the same body would create.
    if (body.dryRun) {
      const taken = await prisma.contest.findUnique({ where: { slug: contest.slug }, select: { id: true } });
      return void res.json({ data: { dryRun: true, slugAvailable: !taken, contest: { slug: contest.slug, title: contest.title, description: contest.description, companySlug: contest.companySlug, startsAt: contest.startsAt, endsAt: contest.endsAt, durationSec: contest.durationSec, status: body.publish ? "PUBLISHED" : "DRAFT" }, selection } });
    }
    try {
      const { problems, ...rest } = contest;
      const created = await audited(prisma, actorOf(req), (made) => ({ action: "contest.create", targetType: "contest", targetId: made.id, summary: `Created ${made.status.toLowerCase()} contest ${made.slug} from ${body.companySlug}`, after: { slug: made.slug, status: made.status, problems: made.problems.map((p) => p.questionSlug) } }),
        (tx: Tx) => tx.contest.create({
          data: { id: randomUUID(), ...rest, status: body.publish ? "PUBLISHED" : "DRAFT", problems: { create: problems.map((item, index) => ({ position: index + 1, ...item })) } },
          include: { problems: true }
        }));
      res.status(201).json({ data: { ...publicContest(created), selection } });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") return fail(res, 409, "CONTEST_SLUG_TAKEN", "A contest with this slug exists");
      throw error;
    }
  });

  router.post("/:id/publish", auth, requireRole("ADMIN"), csrf, async (req, res) => {
    const contest = await find(String(req.params.id), req.user!);
    if (!contest) return notFound(res);
    if (contest.status !== "DRAFT") return fail(res, 409, "CONTEST_NOT_DRAFT", "Only a draft can be published");
    if (contest.endsAt <= new Date()) return fail(res, 409, "CONTEST_ENDED", "The contest window has already passed");
    const published = await audited(prisma, actorOf(req), { action: "contest.publish", targetType: "contest", targetId: contest.id, summary: `Published contest ${contest.slug}`, before: { status: "DRAFT" }, after: { status: "PUBLISHED" } },
      (tx: Tx) => tx.contest.update({ where: { id: contest.id }, data: { status: "PUBLISHED" }, include: { problems: true } }));
    res.json({ data: publicContest(published) });
  });

  /* ---- Participation ---- */
  const registration = (contestId: string, userId: string) => prisma.contestRegistration.findUnique({ where: { contestId_userId: { contestId, userId } } });
  const attemptOf = (contestId: string, userId: string) => prisma.contestAttempt.findUnique({ where: { contestId_userId: { contestId, userId } } });

  router.post("/:id/register", auth, csrf, open, async (req, res) => {
    const contest = await find(String(req.params.id));
    if (!contest) return notFound(res);
    if (phaseOf(contest) === "ended") return fail(res, 409, "CONTEST_ENDED", "This contest has ended");
    if (await attemptOf(contest.id, req.user!.id)) return fail(res, 409, "ATTEMPT_STARTED", "You have already started this contest");
    await prisma.contestRegistration.upsert({ where: { contestId_userId: { contestId: contest.id, userId: req.user!.id } }, create: { contestId: contest.id, userId: req.user!.id }, update: {} });
    res.status(201).json({ data: { registered: true } });
  });

  router.delete("/:id/register", auth, csrf, async (req, res) => {
    const contest = await find(String(req.params.id));
    if (!contest) return notFound(res);
    if (phaseOf(contest) !== "upcoming") return fail(res, 409, "CONTEST_STARTED", "Registration can only be cancelled before the contest starts");
    await prisma.contestRegistration.deleteMany({ where: { contestId: contest.id, userId: req.user!.id } });
    res.json({ data: { registered: false } });
  });

  router.post("/:id/start", auth, csrf, open, async (req, res) => {
    const contest = await find(String(req.params.id));
    if (!contest) return notFound(res);
    const userId = req.user!.id;
    const existing = await attemptOf(contest.id, userId);
    if (existing) return void res.json({ data: attemptState(existing) });
    if (phaseOf(contest) !== "active") return fail(res, 409, phaseOf(contest) === "ended" ? "CONTEST_ENDED" : "CONTEST_NOT_STARTED", `This contest is ${phaseOf(contest)}`);
    if (!(await registration(contest.id, userId))) return fail(res, 409, "NOT_REGISTERED", "Register before starting");
    const now = new Date();
    const endsAt = new Date(Math.min(now.getTime() + contest.durationSec * 1000, contest.endsAt.getTime()));
    try {
      res.status(201).json({ data: attemptState(await prisma.contestAttempt.create({ data: { contestId: contest.id, userId, startedAt: now, endsAt } })) });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      res.json({ data: attemptState((await attemptOf(contest.id, userId))!) });
    }
  });

  router.get("/:id/attempt", auth, async (req, res) => {
    const contest = await find(String(req.params.id));
    if (!contest) return notFound(res);
    const attempt = await attemptOf(contest.id, req.user!.id);
    if (!attempt) return fail(res, 404, "ATTEMPT_NOT_FOUND", "You have not started this contest");
    const subs = await prisma.contestSubmission.findMany({ where: { contestId: contest.id, userId: req.user!.id } });
    const [mine] = standings(contest.problems, [attempt], subs.map((row) => ({ ...row, userId: row.userId })));
    res.json({ data: { ...attemptState(attempt), submissions: subs.length, problems: mine!.problems.map(({ position, points, solved, wrongAttempts }) => ({ position, points, solved, wrongAttempts })) } });
  });

  router.get("/:id/problems", auth, async (req, res) => {
    const contest = await find(String(req.params.id));
    if (!contest) return notFound(res);
    const phase = phaseOf(contest);
    if (phase === "upcoming") return fail(res, 403, "CONTEST_NOT_STARTED", "Problems are shown when the contest starts");
    if (phase === "active" && !(await attemptOf(contest.id, req.user!.id))) return fail(res, 403, "ATTEMPT_NOT_STARTED", "Start your attempt to see the problems");
    const problems = [];
    for (const problem of contest.problems) {
      const record = await findActive(prisma, problem.questionSlug);
      if (record) problems.push({ position: problem.position, points: problem.points, question: { ...publicQuestion(record), visibleTests: visibleTests(record) } });
    }
    res.json({ data: problems });
  });

  router.post("/:id/submit", auth, csrf, open, async (req, res) => {
    if (env.EXECUTION_PROVIDER !== "onlinecompiler") return fail(res, 503, "EXECUTION_PROVIDER_DISABLED", "OnlineCompiler execution is not enabled");
    const body = parse(res, z.object({
      questionSlug: z.string().min(1).max(200), language: z.enum(["python", "javascript", "c", "cpp", "java"]),
      sourceCode: z.string().min(1).refine((code) => Buffer.byteLength(code, "utf8") <= env.ONLINECOMPILER_MAX_SOURCE_BYTES, "Source code is too large"),
      idempotencyKey: z.string().min(1).max(200).optional()
    }), req.body);
    if (!body) return;
    const contest = await find(String(req.params.id));
    if (!contest) return notFound(res);
    const userId = req.user!.id;
    const key = body.idempotencyKey ?? req.header("Idempotency-Key")?.slice(0, 200) ?? randomUUID();
    const present = (row: any) => ({ id: row.id, questionSlug: row.questionSlug, language: row.language, status: row.status, verdict: row.verdict, passedTests: row.passedTests, totalTests: row.totalTests, createdAt: row.createdAt, evaluatedAt: row.evaluatedAt });

    const existing = await prisma.contestSubmission.findUnique({ where: { contestId_userId_idempotencyKey: { contestId: contest.id, userId, idempotencyKey: key } } });
    if (existing) {
      if (existing.sourceCode !== body.sourceCode || existing.questionSlug !== body.questionSlug) return fail(res, 409, "IDEMPOTENCY_KEY_REUSED", "This idempotency key was used for a different submission");
      if (existing.status === "RUNNING") return fail(res, 409, "DUPLICATE_SUBMISSION", "A submission is already in progress");
      return void res.json({ data: present(existing) });
    }

    const attempt = await attemptOf(contest.id, userId);
    if (!attempt) return fail(res, 409, "ATTEMPT_NOT_STARTED", "Start your attempt first");
    if (attemptOver(attempt)) return fail(res, 409, "ATTEMPT_ENDED", "Your attempt has ended");
    if (!contest.problems.some((item) => item.questionSlug === body.questionSlug)) return fail(res, 404, "PROBLEM_NOT_FOUND", "This question is not in the contest");
    if (!isJudgedLanguage(body.language)) return fail(res, 400, "UNSUPPORTED_LANGUAGE", "Contests are judged in Python, JavaScript, C++, Java and C");
    const record = await findActive(prisma, body.questionSlug);
    const tests = record ? testsFromRecord(record) : [];
    if (!record || !tests.length || tests.length > env.ONLINECOMPILER_MAX_TEST_CASES) return fail(res, 422, "QUESTION_NOT_JUDGEABLE", "This question cannot be judged right now");

    let pending;
    try {
      pending = await prisma.contestSubmission.create({ data: { id: randomUUID(), contestId: contest.id, userId, questionSlug: body.questionSlug, language: LANGUAGES[body.language], sourceCode: body.sourceCode, idempotencyKey: key, status: "RUNNING" } });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      return fail(res, 409, "DUPLICATE_SUBMISSION", "A submission is already in progress");
    }
    const failRow = () => prisma.contestSubmission.update({ where: { id: pending.id }, data: { status: "FAILED", verdict: "INTERNAL_ERROR", evaluatedAt: new Date() } }).catch(() => {});
    let result;
    try {
      result = await judge(provider, { language: body.language, sourceCode: body.sourceCode, question: record, tests });
    } catch (error) {
      await failRow();
      if (error instanceof OnlineCompilerProviderError) return fail(res, error.statusCode, error.code, error.message);
      if (error instanceof UnjudgeableQuestionError) return fail(res, 422, "QUESTION_NOT_JUDGEABLE", "This question cannot be judged right now");
      return fail(res, 502, "SUBMISSION_EXECUTION_FAILED", "Submission execution failed");
    }
    // The clock keeps running while code is judged: a result that arrives after the deadline does not count.
    if (attemptOver((await attemptOf(contest.id, userId)) ?? attempt)) { await failRow(); return fail(res, 409, "ATTEMPT_ENDED", "Your attempt ended while the code was running"); }
    const verdict = toStoredVerdict(result.verdict);
    const done = await prisma.contestSubmission.update({ where: { id: pending.id }, data: { status: verdict === "INTERNAL_ERROR" ? "FAILED" : "COMPLETED", verdict, passedTests: result.passed, totalTests: result.total, evaluatedAt: new Date() } });
    res.json({ data: present(done) });
  });

  router.post("/:id/finish", auth, csrf, async (req, res) => {
    const contest = await find(String(req.params.id));
    if (!contest) return notFound(res);
    const userId = req.user!.id;
    const attempt = await attemptOf(contest.id, userId);
    if (!attempt) return fail(res, 404, "ATTEMPT_NOT_FOUND", "You have not started this contest");
    if (!attempt.finishedAt) {
      const closed = await prisma.contestAttempt.updateMany({ where: { contestId: contest.id, userId, finishedAt: null }, data: { finishedAt: new Date() } });
      if (closed.count) await notify(prisma, userId, { type: "CONTEST_FINISHED", title: `Finished ${contest.title}`, body: "Your result is ready.", data: { contestId: contest.id } });
    }
    res.json({ data: attemptState((await attemptOf(contest.id, userId))!) });
  });

  const board = async (contest: any) => {
    const [attempts, subs] = await Promise.all([
      prisma.contestAttempt.findMany({ where: { contestId: contest.id, user: { disqualifications: { none: { contestId: contest.id } } } }, select: { userId: true, startedAt: true, user: { select: { name: true } } } }),
      prisma.contestSubmission.findMany({ where: { contestId: contest.id }, select: { userId: true, questionSlug: true, status: true, verdict: true, createdAt: true } })
    ]);
    const names = new Map(attempts.map((item) => [item.userId, item.user.name]));
    return standings(contest.problems, attempts, subs).map((row) => ({ ...row, name: names.get(row.userId) || "Participant" }));
  };

  router.get("/:id/leaderboard", auth, async (req, res) => {
    const query = parse(res, z.object(pageShape), req.query);
    if (!query) return;
    const contest = await find(String(req.params.id), req.user!);
    if (!contest) return notFound(res);
    const ranked = await board(contest);
    // A league is only a name for the rating, which the public ranking already shows beside a name.
    const ratings = new Map((await prisma.user.findMany({ where: { id: { in: ranked.map((row) => row.userId) } }, select: { id: true, rating: true } })).map((row) => [row.id, row.rating]));
    const rows = ranked.map(({ userId, name, rank, score, solved, penaltyMin, lastAcceptedAtSec }) => ({ userId, rank, name, score, solved, penaltyMin, lastAcceptedAtSec, league: leagueFor(ratings.get(userId) ?? 1200), isYou: userId === req.user!.id }));
    res.json({ data: { policy: CONTEST_POLICY, items: rows.slice((query.page - 1) * query.limit, query.page * query.limit), page: query.page, limit: query.limit, total: rows.length } });
  });

  router.get("/:id/result", auth, async (req, res) => {
    const contest = await find(String(req.params.id));
    if (!contest) return notFound(res);
    const attempt = await attemptOf(contest.id, req.user!.id);
    if (!attempt) return fail(res, 404, "ATTEMPT_NOT_FOUND", "You have not started this contest");
    if (!attemptOver(attempt)) return fail(res, 409, "RESULT_NOT_AVAILABLE", "Finish your attempt to see the result");
    const rows = await board(contest);
    const mine = rows.find((row) => row.userId === req.user!.id);
    if (!mine) return fail(res, 403, "DISQUALIFIED", "You were disqualified from this contest");
    // The first person to look after the grace period rates the contest; the server's timer does it otherwise.
    if (phaseOf(contest) === "ended") await rateFinishedContest(prisma, contest.id);
    const rating = await contestRatingFor(prisma, contest.id, req.user!.id);
    res.json({
      data: {
        policy: CONTEST_POLICY, rank: mine.rank, participants: rows.length, score: mine.score, solved: mine.solved, penaltyMin: mine.penaltyMin,
        problems: mine.problems.map(({ position, questionSlug, points, solved, wrongAttempts, acceptedAtSec, penaltyMin }) => ({ position, questionSlug, points, solved, wrongAttempts, acceptedAtSec, penaltyMin })),
        rating,
        ratingImpact: rating.status === "RATED" ? `Your rating ${rating.delta! >= 0 ? "rose" : "fell"} by ${Math.abs(rating.delta!)}` : rating.status === "PENDING" ? "Ratings are worked out a couple of minutes after the contest ends" : "This contest did not change anyone's rating"
      }
    });
  });

  return router;
}

/** Mounted separately because it lives under /users/me. */
export function createMyContestsRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth } = guards(prisma, env);
  router.get("/users/me/contests", auth, async (req, res) => {
    const query = parse(res, z.object(pageShape), req.query);
    if (!query) return;
    const where = { userId: req.user!.id };
    const [rows, total] = await stored(Promise.all([
      prisma.contestRegistration.findMany({ where, include: { contest: { include: { problems: true } } }, orderBy: { registeredAt: "desc" }, skip: (query.page - 1) * query.limit, take: query.limit }),
      prisma.contestRegistration.count({ where })
    ]));
    const attempts = await prisma.contestAttempt.findMany({ where: { userId: req.user!.id, contestId: { in: rows.map((row) => row.contestId) } } });
    const items = [];
    for (const row of rows) {
      const attempt = attempts.find((item) => item.contestId === row.contestId);
      let result = null;
      if (attempt && attemptOver(attempt)) {
        const [all, subs] = await Promise.all([
          prisma.contestAttempt.findMany({ where: { contestId: row.contestId, user: { disqualifications: { none: { contestId: row.contestId } } } }, select: { userId: true, startedAt: true } }),
          prisma.contestSubmission.findMany({ where: { contestId: row.contestId }, select: { userId: true, questionSlug: true, status: true, verdict: true, createdAt: true } })
        ]);
        const mine = standings(row.contest.problems, all, subs).find((item) => item.userId === req.user!.id);
        result = mine ? { rank: mine.rank, participants: all.length, score: mine.score, solved: mine.solved } : { disqualified: true };
      }
      items.push({ contest: publicContest(row.contest), registeredAt: row.registeredAt, attempt: attempt ? attemptState(attempt) : null, result });
    }
    res.json({ data: { items, page: query.page, limit: query.limit, total } });
  });
  return router;
}
