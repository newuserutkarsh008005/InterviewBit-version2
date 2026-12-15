/*
 * Company preparation, built from the stored company-question links (Company / QuestionCompany). Nothing is inferred:
 * a company with no stored question has no page, and a question no company is known to ask appears in no list.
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
    const found = new Map<string, { name: string; questionCount: number }>();
    for (const record of await activeQuestions(prisma)) for (const link of record.companyDetails ?? []) {
      const entry = found.get(link.slug) ?? { name: link.name, questionCount: 0 };
      entry.questionCount++; found.set(link.slug, entry);
    }
    res.json({ data: [...found].map(([slug, entry]) => ({ slug, ...entry })).sort((a, b) => a.slug.localeCompare(b.slug)) });
  });

  router.get("/:slug", async (req, res) => {
    const slug = String(req.params.slug);
    const records = await questionsOf(slug);
    if (!records.length) return unknown(res);
    const difficulties: Record<string, number> = {};
    for (const record of records) difficulties[difficultyOf(record)] = (difficulties[difficultyOf(record)] ?? 0) + 1;
    const name = records[0]!.companyDetails?.find((link) => link.slug === slug)?.name ?? slug;
    res.json({ data: { slug, name, questionCount: records.length, difficulties, topics: hierarchy(records).map(({ slug: topic, name, count }) => ({ slug: topic, name, count })) } });
  });

  router.get("/:slug/questions", async (req, res) => {
    const query = parse(res, pageQuery, req.query);
    if (!query) return;
    const records = await questionsOf(String(req.params.slug));
    if (!records.length) return unknown(res);
    const slug = String(req.params.slug);
    // Most often asked first, so a short session starts with what this company is most likely to ask.
    const asked = (record: (typeof records)[number]) => record.companyDetails?.find((link) => link.slug === slug);
    const ranked = [...records].sort((a, b) => (asked(b)?.frequency ?? 0) - (asked(a)?.frequency ?? 0));
    res.json({ data: paginate(ranked.map((record) => ({ ...publicQuestion(record), company: { frequency: asked(record)?.frequency ?? null, recency: asked(record)?.recency ?? null } })), query.page, query.limit) });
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
