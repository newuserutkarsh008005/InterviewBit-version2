/*
 * The administrator's question manager: /admin/questions/* and /admin/companies/*. It is the only place hidden tests and reference solutions
 * are shown, and only to administrators. A question cannot be published until its reference solution has passed every one of its tests in
 * the real judge, and its tests cannot change while a live or upcoming contest uses it.
 */
import { Router } from "express";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, pageShape, parse } from "../../common/http.js";
import { invalidateQuestionCache } from "./bank.js";
import { actorOf, audited, type Tx } from "../admin/audit.js";
import { AdminError, handler } from "../admin/errors.js";
import { adminGuards } from "../admin/guard.js";
import { isJudgedLanguage, judge, JUDGED_LANGUAGES, UnjudgeableQuestionError } from "../execution/judge.js";
import { OnlineCompilerProvider, OnlineCompilerProviderError } from "../execution/onlinecompiler.provider.js";

const reason = z.string().trim().min(5).max(1000);
const slugParam = z.string().min(1).max(200);
const list = z.array(z.string().trim().min(1).max(500)).max(40);
const json = z.custom<unknown>((value) => value !== undefined, "A value is required");
const testShape = z.strictObject({ args: z.array(json).max(20), expected: json, isHidden: z.boolean().default(true), category: z.enum(["NORMAL", "EDGE", "BOUNDARY", "CORNER", "STRESS", "RANDOM"]).default("NORMAL") });
const edit = z.strictObject({
  title: z.string().trim().min(1).max(200), statement: z.string().trim().min(1).max(20_000), constraints: list, difficulty: z.enum(["EASY", "MEDIUM", "HARD"]), rating: z.number().int().min(100).max(4000),
  rarity: z.enum(["COMMON", "UNCOMMON", "RARE"]), expectedTimeComplexity: z.string().trim().min(1).max(100), expectedSpaceComplexity: z.string().trim().min(1).max(100),
  interviewerIntent: z.string().trim().min(1).max(2000), concepts: list, commonMistakes: list, edgeCaseConcepts: list
}).partial();
/** Fields the console may send along that this route does not change: the reason is recorded, the taxonomy must match what is stored. */
const extras = z.object({ reason: z.string().trim().max(1000).optional(), topic: z.string().nullish(), subtopic: z.string().nullish(), pattern: z.string().nullish() });

const fingerprint = (question: { functionName: string; signature: unknown; referenceSolution: unknown }, tests: Array<{ position: number; args: unknown; expected: unknown }>) =>
  createHash("sha256").update(JSON.stringify({ f: question.functionName, s: question.signature, r: question.referenceSolution, t: [...tests].sort((a, b) => a.position - b.position).map((t) => [t.position, t.args, t.expected]) })).digest("hex");

export function createAdminQuestionsRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  // Anything that may change a question, its tests or a company clears the shared question cache once the request is over, after it is committed.
  router.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD" && /^\/admin\/(questions|companies)(\/|$)/.test(req.path)) {
      let cleared = false;
      const clear = () => { if (!cleared) { cleared = true; invalidateQuestionCache(); } };
      res.once("finish", clear); res.once("close", clear);
    }
    next();
  });
  const { read, write } = adminGuards(prisma, env);
  const provider = new OnlineCompilerProvider({ baseUrl: env.ONLINECOMPILER_BASE_URL, apiKey: env.ONLINECOMPILER_API_KEY ?? "", timeoutMs: env.ONLINECOMPILER_REQUEST_TIMEOUT });

  const load = async (slug: string) => {
    const question = await prisma.question.findUnique({ where: { slug }, include: { testCases: { orderBy: { position: "asc" } }, validation: true, topic: { select: { slug: true, name: true } } } });
    if (!question) throw new AdminError(404, "QUESTION_NOT_FOUND", "Question not found");
    return question;
  };
  /** Published contests that have not ended and use the question: the ones whose participants must not see it change under them. */
  const liveUse = (slug: string) => prisma.contest.findMany({ where: { status: "PUBLISHED", endsAt: { gt: new Date() }, problems: { some: { questionSlug: slug } } }, select: { id: true, slug: true, title: true, startsAt: true, endsAt: true }, orderBy: { startsAt: "asc" } });
  const blockIfInUse = async (slug: string, what: string) => {
    const contests = await liveUse(slug);
    if (contests.length) throw new AdminError(409, "QUESTION_IN_USE", `${what} is not allowed: this question is in ${contests.length} live or upcoming contest${contests.length === 1 ? "" : "s"}`, { contests });
  };
  const stateOf = (question: { validation: { ok: boolean; testsHash: string } | null; functionName: string; signature: unknown; referenceSolution: unknown; testCases: Array<{ position: number; args: unknown; expected: unknown }> }) => {
    if (!question.validation) return "never";
    if (question.validation.testsHash !== fingerprint(question, question.testCases)) return "stale";
    return question.validation.ok ? "passed" : "failed";
  };
  /** The console calls a published question ACTIVE; the database calls it PUBLISHED. Both are accepted when asking, ACTIVE is what is shown. */
  const shown = (status: string) => (status === "PUBLISHED" ? "ACTIVE" : status);
  const stored = (status: string) => (status === "ACTIVE" ? "PUBLISHED" : status);
  const view = (q: Awaited<ReturnType<typeof load>> & { _count?: { companies: number } }) => ({
    id: q.id, slug: q.slug, title: q.title, status: shown(q.status), difficulty: q.difficulty, rating: q.rating, rarity: q.rarity, topic: q.topic.name, topicSlug: q.topic.slug, updatedAt: q.updatedAt, tests: q.testCases.length,
    hasHiddenTests: q.testCases.some((t) => t.isHidden), companies: q._count?.companies, referenceLanguages: Object.keys((q.referenceSolution as object | null) ?? {}).filter(isJudgedLanguage), validation: stateOf(q)
  });

  /* ---- Questions ---- */
  router.get("/admin/questions", ...read, handler(async (req, res) => {
    const q = parse(res, z.object({ ...pageShape, search: z.string().trim().max(100).optional(), status: z.enum(["DRAFT", "ACTIVE", "PUBLISHED", "ARCHIVED"]).optional(), difficulty: z.enum(["EASY", "MEDIUM", "HARD"]).optional(), topic: z.string().max(100).optional(), company: z.string().max(100).optional(), hasCompanies: z.enum(["true", "false"]).optional(), neverSolved: z.enum(["true", "false"]).optional() }), req.query); if (!q) return;
    const solved = q.neverSolved === "true" ? (await prisma.practiceSubmission.findMany({ where: { verdict: "ACCEPTED" }, distinct: ["questionSlug"], select: { questionSlug: true } })).map((r) => r.questionSlug) : null;
    const where = {
      ...(q.status && { status: stored(q.status) as never }), ...(q.hasCompanies === "true" && { companies: { some: {} } }), ...(solved && { slug: { notIn: solved } }), ...(q.difficulty && { difficulty: q.difficulty }), ...(q.topic && { topic: { slug: q.topic } }), ...(q.company && { companies: { some: { company: { slug: q.company } } } }),
      ...(q.search && { OR: [{ title: { contains: q.search, mode: "insensitive" as const } }, { slug: { contains: q.search, mode: "insensitive" as const } }] })
    };
    const [rows, total] = await Promise.all([
      prisma.question.findMany({ where, orderBy: [{ updatedAt: "desc" }, { slug: "asc" }], skip: (q.page - 1) * q.limit, take: q.limit, include: { testCases: { orderBy: { position: "asc" } }, validation: true, topic: { select: { slug: true, name: true } }, _count: { select: { companies: true } } } }),
      prisma.question.count({ where })
    ]);
    res.json({ data: { items: rows.map(view), page: q.page, limit: q.limit, total } });
  }));

  router.get("/admin/questions/:slug", ...read, handler(async (req, res) => {
    const question = await load(String(req.params.slug));
    const [contests, companies] = await Promise.all([liveUse(question.slug), prisma.questionCompany.findMany({ where: { questionId: question.id }, include: { company: { select: { slug: true, name: true } } }, orderBy: { frequency: "desc" } })]);
    res.json({ data: {
      ...view(question), statement: question.statement, constraints: question.constraints, functionName: question.functionName, signature: question.signature, sourceUrl: question.sourceUrl,
      expectedTimeComplexity: question.expectedTimeComplexity, expectedSpaceComplexity: question.expectedSpaceComplexity, interviewerIntent: question.interviewerIntent,
      concepts: question.concepts, commonMistakes: question.commonMistakes, edgeCaseConcepts: question.edgeCaseConcepts,
      // Administrators only: every test including the hidden ones, and the reference solution.
      testCases: question.testCases.map((t) => ({ id: t.id, position: t.position, hidden: t.isHidden, category: t.category, input: t.args, expected: t.expected })), referenceSolutions: question.referenceSolution, referenceSolution: (() => { const all = (question.referenceSolution as Record<string, string> | null) ?? {}; return all.python ?? Object.values(all)[0] ?? null; })(),
      lastValidation: question.validation && { ok: question.validation.ok, passed: question.validation.passed, total: question.validation.total, results: question.validation.results, validatedAt: question.validation.validatedAt },
      liveContests: contests, companies: companies.map((c) => c.company.slug), companyDetails: companies.map((c) => ({ slug: c.company.slug, name: c.company.name, frequency: c.frequency, recency: c.recency }))
    } });
  }));

  router.patch("/admin/questions/:slug", ...write, handler(async (req, res) => {
    const parsed = parse(res, edit.extend({ reason: extras.shape.reason, topic: extras.shape.topic, subtopic: extras.shape.subtopic, pattern: extras.shape.pattern }).strict().refine((b) => Object.keys(b).some((k) => !["reason", "topic", "subtopic", "pattern"].includes(k)), "Nothing to change"), req.body); if (!parsed) return;
    const { reason: why, topic, subtopic, pattern, ...body } = parsed;
    const question = await load(String(req.params.slug));
    const taxonomy = await prisma.question.findUniqueOrThrow({ where: { id: question.id }, select: { Subtopic: { select: { slug: true, name: true } }, Pattern: { select: { slug: true, name: true } } } });
    for (const [label, sent, own] of [["topic", topic, question.topic], ["subtopic", subtopic, taxonomy.Subtopic], ["pattern", pattern, taxonomy.Pattern]] as const)
      if (sent && sent !== own.slug && sent !== own.name) throw new AdminError(422, "TAXONOMY_NOT_EDITABLE", `The ${label} cannot be changed here`);
    const { constraints, ...rest } = body;
    const data = { ...rest, ...(constraints && { constraints: JSON.stringify(constraints) }) };
    const before = Object.fromEntries(Object.keys(body).map((key) => [key, (question as Record<string, unknown>)[key]]));
    const updated = await audited(prisma, actorOf(req), { action: "question.update", targetType: "question", targetId: question.slug, summary: `Edited ${Object.keys(body).join(", ")} on ${question.slug}`, before, after: body, reason: why },
      (tx: Tx) => tx.question.update({ where: { id: question.id }, data, include: { testCases: { orderBy: { position: "asc" } }, validation: true, topic: { select: { slug: true, name: true } } } }));
    res.json({ data: view(updated) });
  }));

  router.put("/admin/questions/:slug/tests", ...write, handler(async (req, res) => {
    const body = parse(res, z.strictObject({ tests: z.array(testShape).min(1).max(env.ONLINECOMPILER_MAX_TEST_CASES), reason }), req.body); if (!body) return;
    const question = await load(String(req.params.slug));
    await blockIfInUse(question.slug, "Changing its tests");
    const after = await audited(prisma, actorOf(req), (count) => ({ action: "question.tests", targetType: "question", targetId: question.slug, summary: `Replaced the tests of ${question.slug}: ${question.testCases.length} → ${count}`, before: { tests: question.testCases.length, hidden: question.testCases.filter((t) => t.isHidden).length }, after: { tests: count, hidden: body.tests.filter((t) => t.isHidden).length }, reason: body.reason }), async (tx: Tx) => {
      // Checked again inside the transaction, so a contest published a moment ago still protects the question.
      const live = await tx.contest.count({ where: { status: "PUBLISHED", endsAt: { gt: new Date() }, problems: { some: { questionSlug: question.slug } } } });
      if (live) throw new AdminError(409, "QUESTION_IN_USE", "This question is in a live or upcoming contest");
      await tx.questionTestCase.deleteMany({ where: { questionId: question.id } });
      await tx.questionTestCase.createMany({ data: body.tests.map((t, i) => ({ questionId: question.id, position: i + 1, category: t.category, isHidden: t.isHidden, args: t.args as never, expected: t.expected as never })) });
      await tx.question.update({ where: { id: question.id }, data: { updatedAt: new Date() } });
      return body.tests.length;
    });
    res.json({ data: { tests: after, validation: "stale" } });
  }));

  /** One test at a time, for the console's editor. Same protection as replacing them all: never while a live or upcoming contest uses the question. */
  const argsOf = (res: Parameters<typeof parse>[0], input: unknown) => { if (Array.isArray(input) && input.length <= 20) return input; fail(res, 400, "VALIDATION_ERROR", "The input must be a list of the function's arguments"); return null; };
  const touch = (tx: Tx, id: string) => tx.question.update({ where: { id }, data: { updatedAt: new Date() } });
  const guardLive = async (tx: Tx, slug: string) => { if (await tx.contest.count({ where: { status: "PUBLISHED", endsAt: { gt: new Date() }, problems: { some: { questionSlug: slug } } } })) throw new AdminError(409, "QUESTION_IN_USE", "This question is in a live or upcoming contest"); };
  const shownTest = (t: { id: string; position: number; isHidden: boolean; args: unknown; expected: unknown }) => ({ id: t.id, position: t.position, hidden: t.isHidden, input: t.args, expected: t.expected });

  router.post("/admin/questions/:slug/tests", ...write, handler(async (req, res) => {
    const body = parse(res, z.strictObject({ hidden: z.boolean().default(true), input: json, expected: json, weight: z.number().optional(), reason: reason.optional() }), req.body); if (!body) return;
    const args = argsOf(res, body.input); if (!args) return;
    const question = await load(String(req.params.slug)); await blockIfInUse(question.slug, "Adding a test");
    if (question.testCases.length >= env.ONLINECOMPILER_MAX_TEST_CASES) throw new AdminError(422, "TOO_MANY_TESTS", `A question can have at most ${env.ONLINECOMPILER_MAX_TEST_CASES} tests`);
    const created = await audited(prisma, actorOf(req), { action: "question.tests", targetType: "question", targetId: question.slug, summary: `Added a ${body.hidden ? "hidden" : "visible"} test to ${question.slug}`, before: { tests: question.testCases.length }, after: { tests: question.testCases.length + 1 }, reason: body.reason }, async (tx: Tx) => {
      await guardLive(tx, question.slug);
      const last = await tx.questionTestCase.aggregate({ where: { questionId: question.id }, _max: { position: true } });
      const row = await tx.questionTestCase.create({ data: { questionId: question.id, position: (last._max.position ?? 0) + 1, category: "NORMAL", isHidden: body.hidden, args: args as never, expected: body.expected as never } });
      await touch(tx, question.id); return row;
    });
    res.status(201).json({ data: shownTest(created) });
  }));

  router.patch("/admin/questions/:slug/tests/:id", ...write, handler(async (req, res) => {
    const body = parse(res, z.strictObject({ hidden: z.boolean().optional(), input: json.optional(), expected: json.optional(), weight: z.number().optional(), reason: reason.optional() }).refine((b) => b.hidden !== undefined || b.input !== undefined || b.expected !== undefined, "Nothing to change"), req.body); if (!body) return;
    let args: unknown[] | undefined; if (body.input !== undefined) { const a = argsOf(res, body.input); if (!a) return; args = a; }
    const question = await load(String(req.params.slug)); await blockIfInUse(question.slug, "Changing a test");
    const id = String(req.params.id); const old = question.testCases.find((t) => t.id === id);
    if (!old) throw new AdminError(404, "TEST_NOT_FOUND", "Test not found");
    const updated = await audited(prisma, actorOf(req), { action: "question.tests", targetType: "question", targetId: question.slug, summary: `Changed test ${old.position} of ${question.slug}${body.hidden !== undefined ? ` (now ${body.hidden ? "hidden" : "visible"})` : ""}`, before: { position: old.position, hidden: old.isHidden }, after: { position: old.position, hidden: body.hidden ?? old.isHidden, contentChanged: body.input !== undefined || body.expected !== undefined }, reason: body.reason }, async (tx: Tx) => {
      await guardLive(tx, question.slug);
      const row = await tx.questionTestCase.update({ where: { id }, data: { ...(body.hidden !== undefined && { isHidden: body.hidden }), ...(args && { args: args as never }), ...(body.expected !== undefined && { expected: body.expected as never }) } });
      await touch(tx, question.id); return row;
    });
    res.json({ data: shownTest(updated) });
  }));

  router.put("/admin/questions/:slug/reference", ...write, handler(async (req, res) => {
    const body = parse(res, z.strictObject({ solutions: z.partialRecord(z.enum(JUDGED_LANGUAGES), z.string().min(1).max(20_000)).refine((v) => Object.keys(v).length > 0, "Give at least one language"), reason }), req.body); if (!body) return;
    const question = await load(String(req.params.slug));
    await audited(prisma, actorOf(req), { action: "question.reference", targetType: "question", targetId: question.slug, summary: `Replaced the reference solution of ${question.slug} (${Object.keys(body.solutions).join(", ")})`, before: { languages: Object.keys((question.referenceSolution as object | null) ?? {}) }, after: { languages: Object.keys(body.solutions) }, reason: body.reason },
      (tx: Tx) => tx.question.update({ where: { id: question.id }, data: { referenceSolution: body.solutions } }));
    res.json({ data: { languages: Object.keys(body.solutions), validation: "stale" } });
  }));

  /** Runs the reference solution in each language it is written in against every stored test, hidden ones included. */
  router.post("/admin/questions/:slug/validate", ...write, handler(async (req, res) => {
    if (env.EXECUTION_PROVIDER !== "onlinecompiler") throw new AdminError(503, "EXECUTION_PROVIDER_DISABLED", "Code execution is not enabled, so nothing can be validated");
    const question = await load(String(req.params.slug));
    const solutions = Object.entries((question.referenceSolution as Record<string, string> | null) ?? {}).filter(([language, code]) => isJudgedLanguage(language) && typeof code === "string" && code.trim());
    if (!solutions.length) throw new AdminError(422, "NO_REFERENCE_SOLUTION", "This question has no reference solution to validate");
    if (!question.testCases.length) throw new AdminError(422, "NO_TESTS", "This question has no tests");
    const tests = question.testCases.map((t) => ({ position: t.position, args: t.args, expected: t.expected, isHidden: t.isHidden }));
    const results: Array<{ language: string; verdict: string; passed: number; total: number; failing: number[]; runtimeMs: number | null }> = [];
    const languages: Array<{ language: string; verdict: string; results: Array<{ testId: string; position: number; passed: boolean; message: string | null }> }> = [];
    const idOf = new Map(question.testCases.map((t) => [t.position, t.id]));
    try {
      for (const [language, sourceCode] of solutions) {
        const run = await judge(provider, { language: language as never, sourceCode, question: { slug: question.slug, functionName: question.functionName, signature: question.signature, testCases: tests }, tests });
        languages.push({ language, verdict: run.verdict, results: run.tests.map((t) => ({ testId: idOf.get(t.position)!, position: t.position, passed: t.verdict === "Accepted", message: t.verdict === "Accepted" ? null : t.verdict })) });
        results.push({ language, verdict: run.verdict, passed: run.passed, total: run.total, failing: run.tests.filter((t) => t.verdict !== "Accepted").map((t) => t.position), runtimeMs: run.runtimeMs });
      }
    } catch (error) {
      if (error instanceof UnjudgeableQuestionError) throw new AdminError(422, "UNJUDGEABLE", error.message);
      if (error instanceof OnlineCompilerProviderError) throw new AdminError(502, "EXECUTION_FAILED", "The code runner could not be reached or failed; nothing was recorded");
      throw error;
    }
    const ok = results.every((r) => r.verdict === "Accepted");
    const hash = fingerprint(question, question.testCases);
    const saved = await audited(prisma, actorOf(req), { action: "question.validate", targetType: "question", targetId: question.slug, summary: `Validated ${question.slug}: ${ok ? "passed" : "failed"} (${results.map((r) => `${r.language} ${r.passed}/${r.total}`).join(", ")})`, after: { ok, results } },
      (tx: Tx) => tx.questionValidation.upsert({ where: { questionId: question.id }, create: { questionId: question.id, ok, testsHash: hash, passed: Math.min(...results.map((r) => r.passed)), total: question.testCases.length, results, validatedBy: req.user!.id }, update: { ok, testsHash: hash, passed: Math.min(...results.map((r) => r.passed)), total: question.testCases.length, results, validatedBy: req.user!.id, validatedAt: new Date() } }));
    res.json({ data: { passed: ok, ok, languages, results, validatedAt: saved.validatedAt } });
  }));

  const transition = (action: string, from: Array<"DRAFT" | "PUBLISHED" | "ARCHIVED">, to: "DRAFT" | "PUBLISHED" | "ARCHIVED", needsReason: boolean) =>
    handler(async (req, res) => {
      const body = parse(res, z.strictObject(needsReason ? { reason } : { reason: reason.optional() }), req.body ?? {}); if (!body) return;
      const question = await load(String(req.params.slug));
      if (!from.includes(question.status)) throw new AdminError(409, "INVALID_STATUS", `A ${question.status.toLowerCase()} question cannot be ${action}ed`);
      if (to === "PUBLISHED") {
        const state = stateOf(question);
        if (state !== "passed") throw new AdminError(409, "VALIDATION_REQUIRED", state === "stale" ? "The question changed since it was last validated; validate it again before publishing" : state === "failed" ? "The last validation failed; fix the question and validate it again" : "Validate the reference solution against all tests before publishing", { validation: state });
      } else await blockIfInUse(question.slug, `${action[0]!.toUpperCase()}${action.slice(1)}ing it`);
      const updated = await audited(prisma, actorOf(req), { action: `question.${action}`, targetType: "question", targetId: question.slug, summary: `${action[0]!.toUpperCase()}${action.slice(1)}ed question ${question.slug}`, before: { status: question.status }, after: { status: to }, reason: (body as { reason?: string }).reason }, async (tx: Tx) => {
        const hash = fingerprint(question, question.testCases);
        const now = await tx.question.findUniqueOrThrow({ where: { id: question.id }, include: { testCases: true, validation: true } });
        if (to === "PUBLISHED" && (!now.validation?.ok || now.validation.testsHash !== fingerprint(now, now.testCases) || now.validation.testsHash !== hash)) throw new AdminError(409, "VALIDATION_REQUIRED", "The question changed while publishing; validate it again");
        if (to !== "PUBLISHED") {
          const live = await tx.contest.count({ where: { status: "PUBLISHED", endsAt: { gt: new Date() }, problems: { some: { questionSlug: question.slug } } } });
          if (live) throw new AdminError(409, "QUESTION_IN_USE", "This question is in a live or upcoming contest");
        }
        const moved = await tx.question.updateMany({ where: { id: question.id, status: question.status }, data: { status: to } });
        if (moved.count !== 1) throw new AdminError(409, "INVALID_STATUS", "The question's status changed; reload and try again");
        return tx.question.findUniqueOrThrow({ where: { id: question.id }, include: { testCases: { orderBy: { position: "asc" } }, validation: true, topic: { select: { slug: true, name: true } } } });
      });
      res.json({ data: view(updated) });
    });
  router.post("/admin/questions/:slug/publish", ...write, transition("publish", ["DRAFT", "ARCHIVED"], "PUBLISHED", false));
  router.post("/admin/questions/:slug/unpublish", ...write, transition("unpublish", ["PUBLISHED"], "DRAFT", true));
  router.post("/admin/questions/:slug/archive", ...write, transition("archive", ["DRAFT", "PUBLISHED"], "ARCHIVED", true));

  /* ---- Companies ---- */
  router.get("/admin/companies", ...read, handler(async (req, res) => {
    const q = parse(res, z.object({ search: z.string().trim().max(100).optional() }), req.query); if (!q) return;
    const where = q.search ? { OR: [{ name: { contains: q.search, mode: "insensitive" as const } }, { slug: { contains: q.search, mode: "insensitive" as const } }] } : {};
    const rows = await prisma.company.findMany({ where, orderBy: [{ name: "asc" }, { slug: "asc" }], take: 1000, include: { _count: { select: { questions: true } } } });
    res.json({ data: rows.map((c) => ({ slug: c.slug, name: c.name, questionCount: c._count.questions, createdAt: c.createdAt })) });
  }));

  router.get("/admin/companies/:slug", ...read, handler(async (req, res) => {
    const company = await prisma.company.findUnique({ where: { slug: String(req.params.slug) }, include: { _count: { select: { questions: true } } } });
    if (!company) throw new AdminError(404, "COMPANY_NOT_FOUND", "Company not found");
    res.json({ data: { slug: company.slug, name: company.name, questionCount: company._count.questions, createdAt: company.createdAt } });
  }));

  router.get("/admin/companies/:slug/questions", ...read, handler(async (req, res) => {
    const company = await prisma.company.findUnique({ where: { slug: String(req.params.slug) }, include: { questions: { include: { question: { select: { slug: true, title: true, difficulty: true, status: true, topic: { select: { name: true } } } } }, orderBy: [{ frequency: "desc" }], take: 500 } } });
    if (!company) throw new AdminError(404, "COMPANY_NOT_FOUND", "Company not found");
    res.json({ data: company.questions.map((l) => ({ slug: l.question.slug, title: l.question.title, difficulty: l.question.difficulty, status: shown(l.question.status), topic: l.question.topic.name, frequency: l.frequency, recency: l.recency })) });
  }));

  router.patch("/admin/companies/:slug", ...write, handler(async (req, res) => {
    const body = parse(res, z.strictObject({ name: z.string().trim().min(1).max(100), reason: reason.optional() }), req.body); if (!body) return;
    const company = await prisma.company.findUnique({ where: { slug: String(req.params.slug) }, include: { _count: { select: { questions: true } } } });
    if (!company) throw new AdminError(404, "COMPANY_NOT_FOUND", "Company not found");
    if (company.name === body.name) throw new AdminError(409, "NAME_UNCHANGED", "That is already the name");
    const updated = await audited(prisma, actorOf(req), { action: "company.rename", targetType: "company", targetId: company.slug, summary: `Renamed company ${company.slug}: ${company.name} → ${body.name}`, before: { name: company.name }, after: { name: body.name }, reason: body.reason },
      (tx: Tx) => tx.company.update({ where: { id: company.id }, data: { name: body.name } }));
    res.json({ data: { slug: updated.slug, name: updated.name, questionCount: company._count.questions } });
  }));

  /* ---- Import history ---- */
  router.get("/admin/imports", ...read, handler(async (req, res) => {
    const q = parse(res, z.object({ ...pageShape, kind: z.enum(["companies", "questions"]).optional() }), req.query); if (!q) return;
    const where = q.kind ? { kind: q.kind } : {};
    const [items, total] = await Promise.all([prisma.importRun.findMany({ where, orderBy: { startedAt: "desc" }, skip: (q.page - 1) * q.limit, take: q.limit }), prisma.importRun.count({ where })]);
    res.json({ data: { items, page: q.page, limit: q.limit, total } });
  }));

  return router;
}
