/*
 * Company preparation, built only from the `companies` tags on question records. There are no frequency figures
 * and nothing is inferred: with no company data stored for any question, every list here is empty.
 */
import { Router } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, guards, paginate, pageQuery, parse } from "../../common/http.js";
import { activeQuestions, companiesOf, difficultyOf, taxonomyOf } from "../questions/bank.js";
import { hierarchy } from "../questions/question.routes.js";
import { publicQuestion } from "../questions/serialize.js";
import { loadAttempts, solveSummary } from "../analytics/activity.js";

export function createCompanyRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth } = guards(prisma, env);
  const questionsOf = async (slug: string) => (await activeQuestions(prisma)).filter((record) => companiesOf(record).includes(slug));
  const unknown = (res: any) => fail(res, 404, "COMPANY_NOT_FOUND", "No stored questions for this company");

  router.get("/", async (_req, res) => {
    const counts = new Map<string, number>();
    for (const record of await activeQuestions(prisma)) for (const slug of companiesOf(record)) counts.set(slug, (counts.get(slug) ?? 0) + 1);
    res.json({ data: [...counts].map(([slug, questionCount]) => ({ slug, questionCount })).sort((a, b) => a.slug.localeCompare(b.slug)) });
  });

  router.get("/:slug", async (req, res) => {
    const slug = String(req.params.slug);
    const records = await questionsOf(slug);
    if (!records.length) return unknown(res);
    const difficulties: Record<string, number> = {};
    for (const record of records) difficulties[difficultyOf(record)] = (difficulties[difficultyOf(record)] ?? 0) + 1;
    res.json({ data: { slug, questionCount: records.length, difficulties, topics: hierarchy(records).map(({ slug: topic, name, count }) => ({ slug: topic, name, count })) } });
  });

  router.get("/:slug/questions", async (req, res) => {
    const query = parse(res, pageQuery, req.query);
    if (!query) return;
    const records = await questionsOf(String(req.params.slug));
    if (!records.length) return unknown(res);
    res.json({ data: paginate(records.map(publicQuestion), query.page, query.limit) });
  });

  router.get("/:slug/readiness", auth, async (req, res) => {
    const slug = String(req.params.slug);
    const records = await questionsOf(slug);
    if (!records.length) return unknown(res);
    const { attempted, solved } = solveSummary(await loadAttempts(prisma, req.user!.id));
    const measure = (items: any[]) => {
      const done = items.filter((record) => solved.has(record.slug)).length;
      return { total: items.length, attempted: items.filter((record) => attempted.has(record.slug)).length, solved: done, score: Math.round((done / items.length) * 100) };
    };
    const topics = new Map<string, any[]>();
    for (const record of records) {
      const topic = taxonomyOf(record).topic.slug;
      topics.set(topic, [...(topics.get(topic) ?? []), record]);
    }
    res.json({ data: { slug, definition: "Percent of the stored questions for this company that you have solved", ...measure(records), topics: [...topics].map(([topic, items]) => ({ topic, ...measure(items) })) } });
  });

  router.get("/:slug/history", auth, async (req, res) => {
    const slug = String(req.params.slug);
    const userId = req.user!.id;
    const interviews = await prisma.interview.findMany({
      where: { userId, mode: "COMPANY", configuration: { path: ["companySlug"], equals: slug } },
      include: { questions: true }, orderBy: { createdAt: "desc" }
    });
    res.json({ data: interviews.map((row) => ({ interviewId: row.id, status: row.status, createdAt: row.createdAt, questions: row.questions.length, solved: row.questions.filter((item) => item.status === "SOLVED").length })) });
  });

  return router;
}
