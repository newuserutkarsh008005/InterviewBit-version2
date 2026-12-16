/* Dashboard, rating, mastery and recommendations. Every figure comes from stored rows of the signed-in user. */
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, guards, isMissingSchema, paginate, pageShape, parse } from "../../common/http.js";
import { activeQuestions, difficultyOf } from "../questions/bank.js";
import { learnerContext, recommend, WEAK_BELOW } from "../intelligence/recommend.js";
import { graded, loadAttempts, solveSummary, streaks } from "./activity.js";
import { userGroups } from "./shared.js";
import { ELO, FACTORS, FORMULA_VERSION, TRANSITION_VERSION, tierFor } from "../intelligence/rating/engine.js";
import { leagueFor } from "../intelligence/rating/league.js";
import { BENCHMARK_VERSION } from "../intelligence/rating/benchmarks.js";

export const RATING_POLICY = "rating-v1.0";
/** A topic or pattern is a strength when at least this share of at least MIN_EVIDENCE attempted questions is solved. */
const STRONG_FROM = 0.8;
const MIN_EVIDENCE = 2;

export function createAnalyticsRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth } = guards(prisma, env);
  const include = { InterviewQuestion: { select: { interviewId: true, question: { select: { slug: true, title: true, difficulty: true } } } } };
  const legacyColumns = { id: true, userId: true, interviewQuestionId: true, ratingBefore: true, ratingAfter: true, delta: true, policyVersion: true, reasons: true, createdAt: true } as const;
  /** Oldest first. Before the 20261218000000 migration the newer columns do not exist, so fall back to the older ones. */
  const history = async (userId: string): Promise<any[]> => {
    const where = { userId }, orderBy = { createdAt: "asc" as const };
    try { return await prisma.userRatingHistory.findMany({ where, orderBy, include }); }
    catch (error) {
      if (!isMissingSchema(error)) throw error;
      return prisma.userRatingHistory.findMany({ where, orderBy, select: { ...legacyColumns, ...include } });
    }
  };
  /** Rows written before rating-v1.0 was reconciled with the approved formula carry no engine block in their reasons. */
  const isLegacy = (row: any) => row.sourceType !== "CONTEST" && !(row.reasons as any)?.engine;
  const publicChange = (row: any) => ({
    createdAt: row.createdAt, ratingBefore: row.ratingBefore, ratingAfter: row.ratingAfter, delta: row.delta,
    policyVersion: isLegacy(row) ? "legacy-pre-v1.0" : row.policyVersion, reasons: row.reasons,
    source: row.sourceType ?? "INTERVIEW_QUESTION", performanceScore: row.performanceScore ?? null,
    interviewId: row.InterviewQuestion?.interviewId ?? null,
    question: row.InterviewQuestion?.question ?? (row.questionSlug ? { slug: row.questionSlug } : null)
  });
  const groups = (userId: string) => userGroups(prisma, userId);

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

  /* Profile rating: the official deterministic rating, its tier and the latest changes. */
  router.get("/ratings/me", auth, async (req, res) => {
    const rows = await history(req.user!.id);
    const rating = (req.user as any).rating as number;
    const values = [rating, ...rows.flatMap((row) => [row.ratingBefore, row.ratingAfter])];
    const last = rows.at(-1);
    res.json({
      data: {
        rating, tier: tierFor(rating), league: leagueFor(rating), peakLeague: leagueFor(Math.max(...values)), startingRating: ELO.startRating, minimumRating: ELO.minRating, maximumRating: ELO.maxRating,
        ratedQuestions: rows.length, highest: Math.max(...values), lowest: Math.min(...values), lastUpdatedAt: last?.createdAt ?? null,
        formulaVersion: FORMULA_VERSION, transitionVersion: TRANSITION_VERSION, benchmarkVersion: BENCHMARK_VERSION,
        recent: rows.slice(-10).reverse().map(publicChange)
      }
    });
  });

  /* Why one rating change was what it was: every factor with its value, weight, and whether it counted. */
  router.get("/ratings/breakdown", auth, async (req, res) => {
    const query = parse(res, z.object({ historyId: z.string().uuid().optional() }), req.query);
    if (!query) return;
    const rows = await history(req.user!.id);
    const row = query.historyId ? rows.find((item) => item.id === query.historyId) : rows.at(-1);
    if (query.historyId && !row) return fail(res, 404, "RATING_RECORD_NOT_FOUND", "Rating record not found");
    if (!row) return void res.json({ data: null });

    const reasons = row.reasons as any;
    const legacy = isLegacy(row);
    // A contest rating has no per-question factors: it comes from where the person finished among the field.
    const contest = row.sourceType === "CONTEST" ? reasons?.contest ?? null : null;
    res.json({
      data: {
        historyId: row.id, createdAt: row.createdAt,
        source: { type: row.sourceType ?? "INTERVIEW_QUESTION", interviewId: row.InterviewQuestion?.interviewId ?? null, question: row.InterviewQuestion?.question ?? (row.questionSlug ? { slug: row.questionSlug } : null) },
        rating: { before: row.ratingBefore, after: row.ratingAfter, delta: row.delta, tier: tierFor(row.ratingAfter) },
        performanceScore: legacy || contest ? null : reasons.score.performanceScore,
        formulaVersion: contest ? contest.version : legacy ? "legacy-pre-v1.0" : reasons.engine.formula,
        transitionVersion: legacy || contest ? null : reasons.engine.transition,
        benchmarkVersion: legacy || contest ? null : reasons.engine.benchmarks,
        // jsonb does not keep key order; list the factors in formula order.
        factors: legacy || contest ? null : Object.fromEntries(FACTORS.map((factor) => [factor, reasons.score.factors[factor]])),
        unavailableFactors: legacy || contest ? [] : reasons.score.unavailableFactors,
        notApplicableFactors: legacy || contest ? [] : reasons.score.notApplicableFactors,
        gradedSubmissions: legacy || contest ? null : reasons.score.gradedSubmissions,
        bestAttempt: legacy || contest ? null : { passedTests: reasons.score.bestAttempt.passedTests, totalTests: reasons.score.bestAttempt.totalTests, verdict: reasons.score.bestAttempt.verdict },
        transition: legacy || contest ? null : reasons.transition,
        contest,
        // Practice only: whether this was the question's baseline or an improvement over an earlier rated attempt.
        practice: legacy || contest ? null : reasons.practice ?? null,
        note: legacy ? "This change was calculated before the approved rating-v1.0 formula was implemented, so it has no factor breakdown." : null
      }
    });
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
    const records = await activeQuestions(prisma);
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

  /* Interview questions only: practice time is not recorded. */
  router.get("/analytics/time", auth, async (req, res) => {
    const rows = await prisma.interviewQuestion.findMany({ where: { interview: { userId: req.user!.id }, startedAt: { not: null } }, select: { status: true, timeSpentSec: true, attempts: true, question: { select: { difficulty: true } } } });
    const average = (values: number[]) => values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
    res.json({
      data: {
        source: "interview questions", questions: rows.length,
        averageTimeSec: average(rows.map((row) => row.timeSpentSec)),
        solvedAverageTimeSec: average(rows.filter((row) => row.status === "SOLVED").map((row) => row.timeSpentSec)),
        byDifficulty: ["EASY", "MEDIUM", "HARD"].map((difficulty) => {
          const items = rows.filter((row) => row.question.difficulty === difficulty);
          return { difficulty, questions: items.length, solved: items.filter((row) => row.status === "SOLVED").length, averageTimeSec: average(items.map((row) => row.timeSpentSec)), averageAttempts: items.length ? Math.round((items.reduce((sum, row) => sum + row.attempts, 0) / items.length) * 100) / 100 : null };
        })
      }
    });
  });

  router.get("/analytics/consistency", auth, async (req, res) => {
    const query = parse(res, z.object({ weeks: z.coerce.number().int().min(1).max(52).default(8) }), req.query);
    if (!query) return;
    const official = graded(await loadAttempts(prisma, req.user!.id));
    const day = 86_400_000, today = Math.floor(Date.now() / day);
    const active = new Set(official.map((row) => Math.floor(row.createdAt.getTime() / day)));
    const weeks = Array.from({ length: query.weeks }, (_, i) => {
      const end = today - i * 7;
      const days = Array.from({ length: 7 }, (_, d) => end - d);
      return { endingOn: new Date(end * day).toISOString().slice(0, 10), activeDays: days.filter((value) => active.has(value)).length, submissions: official.filter((row) => days.includes(Math.floor(row.createdAt.getTime() / day))).length };
    });
    const longestGap = [...active].sort((a, b) => a - b).reduce((gap, value, index, all) => index ? Math.max(gap, value - all[index - 1]! - 1) : 0, 0);
    res.json({ data: { timezone: "UTC", windowWeeks: query.weeks, activeDays: weeks.reduce((sum, week) => sum + week.activeDays, 0), possibleDays: query.weeks * 7, longestGapDays: active.size ? longestGap : null, weeks } });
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
