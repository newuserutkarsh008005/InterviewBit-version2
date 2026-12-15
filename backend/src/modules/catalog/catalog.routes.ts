/*
 * Topics, patterns and the knowledge graph, built from the taxonomy on the active questions.
 * Only relations that are stored are returned: CONTAINS and USES_PATTERN come from each question's taxonomy.
 * PREREQUISITE and RELATED_TO between patterns are not stored anywhere, so they are not returned.
 */
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, guards, paginate, pageQuery, parse } from "../../common/http.js";
import { activeQuestions, difficultyOf, filterQuestions, taxonomyOf } from "../questions/bank.js";
import { hierarchy } from "../questions/question.routes.js";
import { publicQuestion } from "../questions/serialize.js";
import { confidence, userGroups } from "../analytics/shared.js";
import { WEAK_BELOW, learnerContext } from "../intelligence/recommend.js";
import { explainChoice, rankQuestions } from "../intelligence/selection.js";

type Node = { id: string; type: "topic" | "subtopic" | "pattern" | "question" | "user"; slug: string; label: string; [key: string]: unknown };
type Edge = { from: string; to: string; type: "CONTAINS" | "USES_PATTERN" | "PRACTICED_BY" };
export const EDGE_TYPES_AVAILABLE = ["CONTAINS", "USES_PATTERN", "PRACTICED_BY"];

export function buildGraph(records: any[], withQuestions = true) {
  const nodes = new Map<string, Node>();
  const edges = new Map<string, Edge>();
  const node = (type: Node["type"], entry: { slug: string; name: string }, extra: object = {}) => {
    const id = `${type}:${entry.slug}`;
    const existing = nodes.get(id);
    if (existing) { existing.questions = (existing.questions as number) + 1; return existing; }
    const created: Node = { id, type, slug: entry.slug, label: entry.name, questions: 1, ...extra };
    nodes.set(id, created);
    return created;
  };
  const edge = (from: string, to: string, type: Edge["type"]) => edges.set(`${from}|${to}|${type}`, { from, to, type });
  for (const record of records) {
    const taxonomy = taxonomyOf(record);
    const topic = node("topic", taxonomy.topic);
    const subtopic = node("subtopic", taxonomy.subtopic, { topic: taxonomy.topic.slug });
    const pattern = node("pattern", taxonomy.pattern, { topic: taxonomy.topic.slug });
    edge(topic.id, subtopic.id, "CONTAINS");
    edge(topic.id, pattern.id, "CONTAINS");
    if (withQuestions) {
      const id = `question:${record.slug}`;
      nodes.set(id, { id, type: "question", slug: record.slug, label: record.title, difficulty: difficultyOf(record), rating: record.rating ?? null });
      edge(subtopic.id, id, "CONTAINS");
      edge(id, pattern.id, "USES_PATTERN");
    }
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

const summary = (record: any) => ({ slug: record.slug, title: record.title, difficulty: difficultyOf(record), rating: record.rating ?? null, topic: taxonomyOf(record).topic });
const difficultiesOf = (records: any[]) => records.reduce((counts: Record<string, number>, record) => ({ ...counts, [difficultyOf(record)]: (counts[difficultyOf(record)] ?? 0) + 1 }), {});

export function createCatalogRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth } = guards(prisma, env);
  const notFound = (res: any, what: string) => fail(res, 404, `${what.toUpperCase()}_NOT_FOUND`, `${what} not found`);

  router.get("/topics", async (_req, res) => { res.json({ data: hierarchy(await activeQuestions(prisma)) }); });

  router.get("/topics/:slug", async (req, res) => {
    const records = (await activeQuestions(prisma)).filter((record) => taxonomyOf(record).topic.slug === req.params.slug);
    const topic = hierarchy(records)[0];
    if (!topic) return notFound(res, "Topic");
    res.json({ data: { ...topic, difficulties: difficultiesOf(records) } });
  });

  router.get("/topics/:slug/subtopics", async (req, res) => {
    const topic = hierarchy((await activeQuestions(prisma)).filter((record) => taxonomyOf(record).topic.slug === req.params.slug))[0];
    if (!topic) return notFound(res, "Topic");
    res.json({ data: topic.subtopics });
  });

  router.get("/topics/:slug/questions", async (req, res) => {
    const query = parse(res, pageQuery, req.query);
    if (!query) return;
    const records = filterQuestions(await activeQuestions(prisma), { topic: String(req.params.slug) });
    if (!records.length) return notFound(res, "Topic");
    res.json({ data: paginate(records.map(summary), query.page, query.limit) });
  });

  router.get("/patterns", async (_req, res) => {
    res.json({ data: hierarchy(await activeQuestions(prisma)).flatMap((topic) => topic.patterns.map((pattern) => ({ ...pattern, topic: topic.slug }))) });
  });

  router.get("/patterns/:slug", async (req, res) => {
    const records = filterQuestions(await activeQuestions(prisma), { pattern: String(req.params.slug) });
    if (!records.length) return notFound(res, "Pattern");
    const { pattern, topic } = taxonomyOf(records[0]);
    res.json({ data: { ...pattern, topic, count: records.length, difficulties: difficultiesOf(records) } });
  });

  router.get("/patterns/:slug/questions", async (req, res) => {
    const query = parse(res, pageQuery, req.query);
    if (!query) return;
    const records = filterQuestions(await activeQuestions(prisma), { pattern: String(req.params.slug) });
    if (!records.length) return notFound(res, "Pattern");
    res.json({ data: paginate(records.map(summary), query.page, query.limit) });
  });

  router.get("/knowledge-graph", async (req, res) => {
    const query = parse(res, z.object({ questions: z.enum(["true", "false"]).default("true") }), req.query);
    if (!query) return;
    res.json({ data: { ...buildGraph(await activeQuestions(prisma), query.questions === "true"), edgeTypesAvailable: EDGE_TYPES_AVAILABLE } });
  });

  router.get("/knowledge-graph/user", auth, async (req, res) => {
    const groups = await userGroups(prisma, req.user!.id);
    const graph = buildGraph(await activeQuestions(prisma));
    const stats = new Map<string, any>();
    for (const [type, list] of [["topic", groups.topics], ["subtopic", groups.subtopics], ["pattern", groups.patterns]] as const) {
      for (const group of list) stats.set(`${type}:${group.name}`, group);
    }
    const practised = new Set(groups.attempts.filter((row) => row.kind === "SUBMIT" && row.status === "COMPLETED").map((row) => row.slug));
    const solved = new Set(groups.attempts.filter((row) => row.verdict === "ACCEPTED" && row.kind === "SUBMIT").map((row) => row.slug));
    const nodes = graph.nodes.map((item) => {
      if (item.type === "question") return { ...item, practised: practised.has(item.slug), solved: solved.has(item.slug) };
      const group = stats.get(item.id);
      return { ...item, mastery: group ? { attempted: group.attempted, solved: group.solved, solveRate: group.solveRate, confidence: confidence(group.attempted) } : null };
    });
    const edges = [...graph.edges, ...[...practised].filter((slug) => nodes.some((item) => item.id === `question:${slug}`)).map((slug) => ({ from: `question:${slug}`, to: "user:me", type: "PRACTICED_BY" as const }))];
    res.json({ data: { nodes: [...nodes, { id: "user:me", type: "user", slug: "me", label: "You" }], edges, edgeTypesAvailable: EDGE_TYPES_AVAILABLE } });
  });

  /* Weak patterns first (lowest solve rate), then patterns not yet tried, skipping any you have fully solved. */
  router.get("/knowledge-graph/path", auth, async (req, res) => {
    const [learner, groups] = await Promise.all([learnerContext(prisma, req.user!.id), userGroups(prisma, req.user!.id)]);
    const steps = hierarchy(learner.records).flatMap((topic) => topic.patterns.map((pattern) => ({ topic, pattern })))
      .map(({ topic, pattern }) => {
        const questions = filterQuestions(learner.records, { pattern: pattern.slug });
        const group = groups.patterns.find((item) => item.name === pattern.slug);
        const open = questions.filter((record) => !learner.summary.solved.has(record.slug));
        const status = !group ? "new" : group.solveRate < WEAK_BELOW ? "weak" : "progressing";
        return { status, group, pattern, topic, open, total: questions.length };
      })
      .filter((step) => step.open.length)
      .sort((a, b) => ({ weak: 0, new: 1, progressing: 2 })[a.status]! - ({ weak: 0, new: 1, progressing: 2 })[b.status]! || (a.group?.solveRate ?? 0) - (b.group?.solveRate ?? 0) || a.pattern.slug.localeCompare(b.pattern.slug));
    res.json({
      data: {
        policy: "path-v1.0",
        order: "Patterns you struggle with, then patterns not yet tried, then patterns in progress",
        steps: steps.map((step, index) => ({
          order: index + 1, status: step.status, pattern: { id: `pattern:${step.pattern.slug}`, slug: step.pattern.slug, name: step.pattern.name }, topic: step.topic.slug,
          evidence: step.group ? `${step.group.solved} of ${step.group.attempted} attempted questions solved` : "No attempts yet",
          remaining: step.open.length,
          nextQuestions: rankQuestions(step.open, learner.context).slice(0, 3).map((record) => ({ ...summary(record), reason: explainChoice(record, learner.context) }))
        }))
      }
    });
  });

  const lookup = async (id: string) => {
    const records = await activeQuestions(prisma);
    const graph = buildGraph(records);
    return { records, graph, found: graph.nodes.find((item) => item.id === id) };
  };

  router.get("/knowledge-graph/nodes/:id", async (req, res) => {
    const { records, graph, found } = await lookup(String(req.params.id));
    if (!found) return notFound(res, "Node");
    const related = found.type === "question" ? summary(records.find((record) => record.slug === found.slug)) : undefined;
    res.json({ data: { ...found, ...(related && { question: related }), degree: graph.edges.filter((item) => item.from === found.id || item.to === found.id).length } });
  });

  router.get("/knowledge-graph/nodes/:id/neighbors", async (req, res) => {
    const { graph, found } = await lookup(String(req.params.id));
    if (!found) return notFound(res, "Node");
    const edges = graph.edges.filter((item) => item.from === found.id || item.to === found.id);
    const ids = new Set(edges.flatMap((item) => [item.from, item.to]));
    ids.delete(found.id);
    res.json({ data: { node: found, neighbors: graph.nodes.filter((item) => ids.has(item.id)), edges } });
  });

  return router;
}

export { publicQuestion };
