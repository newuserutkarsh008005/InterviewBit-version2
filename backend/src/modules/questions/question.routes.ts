import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, guards, paginate, pageShape, parse, isMissingSchema, runGuard, FeatureUnavailableError } from "../../common/http.js";
import { loadAttempts, solveSummary } from "../analytics/activity.js";
import { JUDGED_LANGUAGES } from "../execution/judge.js";
import { activeQuestions, companiesOf, difficultyOf, findActive, taxonomyOf, testsFromRecord } from "./bank.js";
import { publicQuestion, publicSubmission, videoSolution, visibleTests } from "./serialize.js";


const querySchema = z.object({
  topic: z.string().max(100).optional(),
  subtopic: z.string().max(100).optional(),
  pattern: z.string().max(100).optional(),
  company: z.string().max(100).optional(),
  difficulty: z.enum(["EASY", "MEDIUM", "HARD"]).optional(),
  search: z.string().max(100).optional(),
  status: z.enum(["solved", "attempted", "unsolved"]).optional(),
  sort: z.enum(["default", "title", "rating", "difficulty"]).default("default"),
  order: z.enum(["asc", "desc"]).default("asc"),
  ...pageShape
});

const RANK: Record<string, number> = { EASY: 1, MEDIUM: 2, HARD: 3 };
const compare: Record<string, (a: any, b: any) => number> = {
  title: (a, b) => a.title.localeCompare(b.title),
  rating: (a, b) => (a.rating ?? 0) - (b.rating ?? 0),
  difficulty: (a, b) => RANK[difficultyOf(a)]! - RANK[difficultyOf(b)]!
};

const present = (question: any) => ({ ...publicQuestion(question), visibleTests: visibleTests(question) });

/** topic -> subtopics and patterns, with how many active questions each holds. */
export function hierarchy(records: any[]) {
  type Node = { slug: string; name: string; count: number };
  const topics = new Map<string, Node & { subtopics: Map<string, Node>; patterns: Map<string, Node> }>();
  const bump = <T extends Node>(map: Map<string, T>, entry: { slug: string; name: string }, make: () => T) => {
    const node = map.get(entry.slug) ?? make();
    node.count++;
    map.set(entry.slug, node);
    return node;
  };
  for (const record of records) {
    const taxonomy = taxonomyOf(record);
    const topic = bump(topics, taxonomy.topic, () => ({ ...taxonomy.topic, count: 0, subtopics: new Map(), patterns: new Map() }));
    bump(topic.subtopics, taxonomy.subtopic, () => ({ ...taxonomy.subtopic, count: 0 }));
    bump(topic.patterns, taxonomy.pattern, () => ({ ...taxonomy.pattern, count: 0 }));
  }
  const bySlug = (a: Node, b: Node) => a.slug.localeCompare(b.slug);
  return [...topics.values()].sort(bySlug).map((topic) => ({
    ...topic, subtopics: [...topic.subtopics.values()].sort(bySlug), patterns: [...topic.patterns.values()].sort(bySlug)
  }));
}

export function createQuestionRouter(env: Environment, prisma: PrismaClient) {
  const router = Router();
  const auth = guards(prisma, env).auth;

  router.get("/", async (req, res) => {
    const query = parse(res, querySchema, req.query);
    if (!query) return;
    // Taxonomy, difficulty and text filters run in the database; sorting and paging stay here because the progress filter needs the user's attempts.
    let matched = await activeQuestions(prisma, query);
    if (query.status) {
      // Progress is personal, so this filter needs a signed-in user.
      if (!(await runGuard(auth, req, res))) return;
      const { attempted, solved } = solveSummary(await loadAttempts(prisma, req.user!.id));
      matched = matched.filter((record) => query.status === "solved" ? solved.has(record.slug) : query.status === "attempted" ? attempted.has(record.slug) && !solved.has(record.slug) : !attempted.has(record.slug));
    }
    if (query.sort !== "default") matched.sort(compare[query.sort]!);
    if (query.order === "desc") matched.reverse();
    const page = paginate(matched, query.page, query.limit);
    res.json({ data: page.items.map(present), pagination: { page: page.page, limit: page.limit, total: page.total } });
  });

  router.get("/topics", async (_req, res) => { res.json({ data: hierarchy(await activeQuestions(prisma)) }); });

  for (const level of ["subtopics", "patterns"] as const) {
    router.get(`/${level}`, async (req, res) => {
      const query = parse(res, z.object({ topic: z.string().max(100).optional() }), req.query);
      if (!query) return;
      const topics = hierarchy(await activeQuestions(prisma)).filter((topic) => !query.topic || topic.slug === query.topic);
      res.json({ data: topics.flatMap((topic) => topic[level].map((item) => ({ ...item, topic: topic.slug }))) });
    });
  }

  router.get("/metadata", async (_req, res) => {
    const records = await activeQuestions(prisma);
    const difficulties: Record<string, number> = { EASY: 0, MEDIUM: 0, HARD: 0 };
    for (const record of records) difficulties[difficultyOf(record)]!++;
    const ratings = records.map((record) => record.rating ?? 1200);
    res.json({
      data: {
        total: records.length,
        difficulties,
        rating: records.length ? { min: Math.min(...ratings), max: Math.max(...ratings) } : null,
        topics: hierarchy(records).map(({ slug, name, count }) => ({ slug, name, count })),
        subtopics: hierarchy(records).flatMap((topic) => topic.subtopics.map(({ slug, name, count }) => ({ slug, name, count, topic: topic.slug }))),
        patterns: hierarchy(records).flatMap((topic) => topic.patterns.map(({ slug, name, count }) => ({ slug, name, count, topic: topic.slug }))),
        statuses: ["solved", "attempted", "unsolved"],
        unsupported: ["tags", "hints", "solutions"],
        companies: [...new Set(records.flatMap(companiesOf))].sort(),
        languages: JUDGED_LANGUAGES,
        sortFields: querySchema.shape.sort.unwrap().options
      }
    });
  });

  /* Same pattern first, then same topic, then closest rating. Nothing else is implied about similarity. */
  router.get("/:slug/similar", async (req, res) => {
    const records = await activeQuestions(prisma);
    const base = records.find((record) => record.slug === req.params.slug);
    if (!base) return fail(res, 404, "QUESTION_NOT_FOUND", "Question not found");
    const here = taxonomyOf(base);
    const score = (record: any) => (taxonomyOf(record).pattern.slug === here.pattern.slug ? 2 : 0) + (taxonomyOf(record).topic.slug === here.topic.slug ? 1 : 0);
    const similar = records.filter((record) => record.slug !== base.slug && score(record) > 0)
      .sort((a, b) => score(b) - score(a) || Math.abs((a.rating ?? 0) - (base.rating ?? 0)) - Math.abs((b.rating ?? 0) - (base.rating ?? 0)) || a.slug.localeCompare(b.slug)).slice(0, 5);
    res.json({ data: { basis: "same pattern, then same topic, then closest rating", items: similar.map((record) => ({ slug: record.slug, title: record.title, difficulty: difficultyOf(record), rating: record.rating ?? null, topic: taxonomyOf(record).topic, samePattern: taxonomyOf(record).pattern.slug === here.pattern.slug })) } });
  });

  router.get("/:slug", async (req, res) => {
    const question = await findActive(prisma, String(req.params.slug));
    if (!question) return fail(res, 404, "QUESTION_NOT_FOUND", "Question not found");
    res.json({ data: { ...present(question), videoSolution: videoSolution(question) } });
  });

  {
    const { csrf } = guards(prisma, env);

    router.post("/:slug/bookmark", auth, csrf, async (req, res) => {
      const slug = String(req.params.slug);
      if (!(await findActive(prisma, slug))) return fail(res, 404, "QUESTION_NOT_FOUND", "Question not found");
      const userId = req.user!.id;
      await prisma.bookmark.upsert({ where: { userId_questionSlug: { userId, questionSlug: slug } }, create: { userId, questionSlug: slug }, update: {} })
        .catch((error) => { throw isMissingSchema(error) ? new FeatureUnavailableError("Bookmarks need a database migration that has not been applied") : error; });
      res.status(201).json({ data: { slug, bookmarked: true } });
    });

    router.delete("/:slug/bookmark", auth, csrf, async (req, res) => {
      const slug = String(req.params.slug);
      await prisma.bookmark.deleteMany({ where: { userId: req.user!.id, questionSlug: slug } })
        .catch((error) => { throw isMissingSchema(error) ? new FeatureUnavailableError("Bookmarks need a database migration that has not been applied") : error; });
      res.json({ data: { slug, bookmarked: false } });
    });

    /* Counts over all users, with no way to tell who submitted what. */
    router.get("/:slug/statistics", auth, async (req, res) => {
      const slug = String(req.params.slug);
      const record = await findActive(prisma, slug);
      if (!record) return fail(res, 404, "QUESTION_NOT_FOUND", "Question not found");
      const where = { kind: "SUBMIT" as const, status: "COMPLETED" as const };
      const interview = await prisma.codeSubmission.groupBy({ by: ["verdict"], where: { ...where, interviewQuestion: { question: { slug } } }, _count: true });
      const practice = await prisma.practiceSubmission.groupBy({ by: ["verdict"], where: { ...where, questionSlug: slug }, _count: true })
        .catch((error) => { if (isMissingSchema(error)) return []; throw error; });
      const verdicts: Record<string, number> = {};
      for (const row of [...interview, ...practice]) if (row.verdict) verdicts[row.verdict] = (verdicts[row.verdict] ?? 0) + row._count;
      const submissions = Object.values(verdicts).reduce((sum, value) => sum + value, 0);
      res.json({
        data: {
          slug, submissions, verdicts, acceptanceRate: submissions ? (verdicts.ACCEPTED ?? 0) / submissions : null,
          testCases: { total: testsFromRecord(record).length, visible: testsFromRecord(record).filter((test: any) => !test.isHidden).length }
        }
      });
    });

    router.get("/:slug/attempts", auth, async (req, res) => {
      const query = parse(res, z.object(pageShape), req.query);
      if (!query) return;
      const slug = String(req.params.slug);
      const userId = req.user!.id;
      const interview = await prisma.codeSubmission.findMany({ where: { userId, interviewQuestion: { question: { slug } } } });
      const practice = await prisma.practiceSubmission.findMany({ where: { userId, questionSlug: slug } })
        .catch((error) => { if (isMissingSchema(error)) return []; throw error; });
      const items = [
        ...interview.map((row) => ({ ...publicSubmission(row), source: "interview" })),
        ...practice.map((row) => ({ ...publicSubmission(row), source: "practice" }))
      ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      res.json({ data: paginate(items, query.page, query.limit) });
    });
  }

  return router;
}
