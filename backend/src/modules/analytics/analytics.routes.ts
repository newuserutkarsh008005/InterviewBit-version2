/* Dashboard, rating, mastery and recommendations. Every figure comes from stored rows of the signed-in user. */
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { guards, paginate, pageShape, parse } from "../../common/http.js";
import { activeQuestions, difficultyOf, readQuestions, taxonomyOf } from "../questions/bank.js";
import { learnerContext, recommend, WEAK_BELOW } from "../intelligence/recommend.js";
import { breakdown, graded, loadAttempts, solveSummary, streaks } from "./activity.js";

export const RATING_POLICY = "rating-v1.0";
/** A topic or pattern is a strength when at least this share of at least MIN_EVIDENCE attempted questions is solved. */
const STRONG_FROM = 0.8;
const MIN_EVIDENCE = 2;

export function createAnalyticsRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth } = guards(prisma, env);
  const history = (userId: string) => prisma.userRatingHistory.findMany({
    where: { userId }, orderBy: { createdAt: "asc" },
    include: { InterviewQuestion: { select: { interviewId: true, question: { select: { slug: true, title: true, difficulty: true } } } } }
  });
  const publicChange = (row: any) => ({
    createdAt: row.createdAt, ratingBefore: row.ratingBefore, ratingAfter: row.ratingAfter, delta: row.delta,
    policyVersion: row.policyVersion, reasons: row.reasons, interviewId: row.InterviewQuestion.interviewId,
    question: row.InterviewQuestion.question
  });
  // Past attempts keep their topic even if a question is later unpublished.
  const groups = async (userId: string) => {
    const [attempts, records] = await Promise.all([loadAttempts(prisma, userId), readQuestions()]);
    return {
      attempts, records,
      topics: breakdown(attempts, records, (record) => taxonomyOf(record).topic.slug),
      subtopics: breakdown(attempts, records, (record) => taxonomyOf(record).subtopic.slug),
      patterns: breakdown(attempts, records, (record) => taxonomyOf(record).pattern.slug),
      difficulties: breakdown(attempts, records, difficultyOf)
    };
  };

  router.get("/ratings/current", auth, async (req, res) => {
    const rows = await history(req.user!.id);
    const rating = (req.user as any).rating as number;
    const values = [rating, ...rows.flatMap((row) => [row.ratingBefore, row.ratingAfter])];
    const last = rows.at(-1);
    res.json({ data: { rating, policyVersion: RATING_POLICY, ratedQuestions: rows.length, highest: Math.max(...values), lowest: Math.min(...values), lastChange: last ? publicChange(last) : null } });
  });

  router.get("/ratings/history", auth, async (req, res) => {
    const query = parse(res, z.object(pageShape), req.query);
    if (!query) return;
    const rows = (await history(req.user!.id)).reverse();
    res.json({ data: paginate(rows.map(publicChange), query.page, query.limit) });
  });

  router.get("/mastery", auth, async (req, res) => {
    const query = parse(res, z.object({ level: z.enum(["topic", "subtopic", "pattern"]).default("topic") }), req.query);
    if (!query) return;
    const where = { userId: req.user!.id };
    const rows: any[] = query.level === "topic"
      ? (await prisma.userTopicMastery.findMany({ where, include: { Topic: true } })).map((row) => ({ ...row, entity: row.Topic }))
      : query.level === "subtopic"
        ? (await prisma.userSubtopicMastery.findMany({ where, include: { Subtopic: true } })).map((row) => ({ ...row, entity: row.Subtopic }))
        : (await prisma.userPatternMastery.findMany({ where, include: { Pattern: true } })).map((row) => ({ ...row, entity: row.Pattern }));
    res.json({
      data: {
        level: query.level,
        items: rows.map((row) => ({ slug: row.entity.slug, name: row.entity.name, attempts: row.attempts, solved: row.solved, score: row.score, updatedAt: row.updatedAt }))
          .sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug))
      }
    });
  });

  router.get("/mastery/insights", auth, async (req, res) => {
    const { topics, patterns } = await groups(req.user!.id);
    const tagged = [...topics.map((group) => ({ level: "topic", ...group })), ...patterns.map((group) => ({ level: "pattern", ...group }))];
    res.json({
      data: {
        criteria: { strengthFrom: STRONG_FROM, weaknessBelow: WEAK_BELOW, minimumQuestions: MIN_EVIDENCE },
        strengths: tagged.filter((group) => group.attempted >= MIN_EVIDENCE && group.solveRate >= STRONG_FROM),
        weaknesses: tagged.filter((group) => group.attempted >= MIN_EVIDENCE && group.solveRate < WEAK_BELOW),
        // Anything with an unsolved attempted question, worst first.
        revision: tagged.filter((group) => group.solved < group.attempted).sort((a, b) => a.solveRate - b.solveRate || b.attempted - a.attempted)
      }
    });
  });

  router.get("/analytics/topics", auth, async (req, res) => {
    const { topics, subtopics, patterns } = await groups(req.user!.id);
    res.json({ data: { topics, subtopics, patterns } });
  });

  router.get("/analytics/difficulty", auth, async (req, res) => {
    const { difficulties } = await groups(req.user!.id);
    const records = await activeQuestions();
    res.json({
      data: ["EASY", "MEDIUM", "HARD"].map((difficulty) => {
        const group = difficulties.find((item) => item.name === difficulty);
        return { difficulty, available: records.filter((record) => difficultyOf(record) === difficulty).length, attempted: group?.attempted ?? 0, solved: group?.solved ?? 0, submissions: group?.submissions ?? 0, accepted: group?.accepted ?? 0 };
      })
    });
  });

  router.get("/analytics/progress", auth, async (req, res) => {
    const query = parse(res, z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }), req.query);
    if (!query) return;
    const since = new Date(Date.now() - (query.days - 1) * 86_400_000).toISOString().slice(0, 10);
    const [attempts, changes] = await Promise.all([loadAttempts(prisma, req.user!.id), history(req.user!.id)]);
    const days = new Map<string, { date: string; submissions: number; accepted: number; rating: number | null }>();
    const at = (date: Date) => {
      const key = date.toISOString().slice(0, 10);
      const entry = days.get(key) ?? { date: key, submissions: 0, accepted: 0, rating: null };
      days.set(key, entry);
      return entry;
    };
    for (const row of graded(attempts)) { const entry = at(row.createdAt); entry.submissions++; if (row.verdict === "ACCEPTED") entry.accepted++; }
    for (const row of changes) at(row.createdAt).rating = row.ratingAfter;
    res.json({ data: { timezone: "UTC", days: [...days.values()].filter((entry) => entry.date >= since).sort((a, b) => a.date.localeCompare(b.date)) } });
  });

  router.get("/analytics/dashboard", auth, async (req, res) => {
    const userId = req.user!.id;
    const [{ attempts, records, topics, difficulties }, changes, interviews, interviewCount] = await Promise.all([
      groups(userId), history(userId),
      prisma.interview.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, mode: true, status: true, createdAt: true, completedAt: true } }),
      prisma.interview.count({ where: { userId } })
    ]);
    const summary = solveSummary(attempts);
    const titles = new Map(records.map((record) => [record.slug, record.title]));
    res.json({
      data: {
        rating: (req.user as any).rating,
        ratingProgression: changes.map((row) => ({ createdAt: row.createdAt, rating: row.ratingAfter, delta: row.delta })),
        questionsAttempted: summary.attempted.size,
        questionsSolved: summary.solved.size,
        officialSubmissions: summary.submissions,
        accuracy: summary.accuracy,
        streak: streaks(attempts),
        topics, difficulties,
        interviews: { total: interviewCount, recent: interviews },
        recentSubmissions: attempts.slice(0, 10).map((row) => ({ ...row, title: titles.get(row.slug) ?? row.slug })),
        weakAreas: topics.filter((group) => group.solveRate < WEAK_BELOW)
      }
    });
  });

  router.get("/recommendations", auth, async (req, res) => {
    const userId = req.user!.id;
    const learner = await learnerContext(prisma, userId);
    const describe = (level: string) => (group: any) => ({ level, name: group.name, evidence: `${group.solved} of ${group.attempted} attempted questions solved` });
    res.json({
      data: {
        ...(await recommend(prisma, userId, {}, 5)),
        focusAreas: [...learner.weakTopics.map(describe("topic")), ...learner.weakPatterns.map(describe("pattern"))]
      }
    });
  });

  return router;
}
