/*
 * skilldna-v1.0. Every signal is a count or ratio over the signed-in user's own records, reported with how many
 * records it rests on. Confidence is n / (n + 3): zero without evidence, 0.5 at three records, approaching 1.
 * Signals the platform does not record (hints used, complexity chosen) are reported as not measured, not guessed.
 */
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { guards, parse } from "../../common/http.js";
import { graded, streaks } from "../analytics/activity.js";
import { confidence, userGroups } from "../analytics/shared.js";
import { WEAK_BELOW } from "./recommend.js";
import { stressSummary } from "../stress/stress.routes.js";

export const SKILLDNA_POLICY = "skilldna-v1.0";
const STRONG_FROM = 0.8;
const MIN_QUESTIONS = 2;
const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)]! : null; };
const round = (value: number | null, places = 2) => value === null ? null : Math.round(value * 10 ** places) / 10 ** places;

export function createIntelligenceRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth } = guards(prisma, env);

  async function signals(userId: string) {
    const groups = await userGroups(prisma, userId);
    const official = graded(groups.attempts);
    const solved = new Set(official.filter((row) => row.verdict === "ACCEPTED").map((row) => row.slug));
    const attemptsToSolve = [...solved].map((slug) => {
      const rows = official.filter((row) => row.slug === slug).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      return rows.findIndex((row) => row.verdict === "ACCEPTED") + 1;
    });
    const [timed, revisions, stress] = await Promise.all([
      prisma.interviewQuestion.findMany({ where: { interview: { userId }, status: "SOLVED" }, select: { timeSpentSec: true } }),
      prisma.practiceRevision.findMany({ where: { userId }, select: { questionSlug: true } }).catch(() => []),
      stressSummary(prisma, userId)
    ]);
    const days = new Set(official.filter((row) => row.createdAt.getTime() > Date.now() - 28 * 86_400_000).map((row) => row.createdAt.toISOString().slice(0, 10)));
    const patternsTried = groups.patterns.length;
    const measure = (key: string, label: string, value: number | null, unit: string, n: number, definition: string) =>
      ({ key, label, status: n ? "measured" : "insufficient", value: n ? round(value) : null, unit, n, confidence: confidence(n), definition });
    return {
      groups, official, solved, stress,
      list: [
        measure("correctness", "Correctness", official.length ? official.filter((row) => row.verdict === "ACCEPTED").length / official.length : null, "ratio", official.length, "Accepted official submissions divided by all official submissions"),
        measure("attemptsToSolve", "Attempts to solve", attemptsToSolve.length ? attemptsToSolve.reduce((sum, value) => sum + value, 0) / attemptsToSolve.length : null, "submissions", attemptsToSolve.length, "Average official submissions up to and including the first acceptance, over solved questions"),
        measure("timeEfficiency", "Time to solve", median(timed.map((row) => row.timeSpentSec)), "seconds", timed.length, "Median time spent on interview questions you solved (practice time is not recorded)"),
        measure("patternRecognition", "Pattern recognition", patternsTried ? groups.patterns.filter((group) => group.solved > 0).length / patternsTried : null, "ratio", patternsTried, "Patterns with at least one solved question divided by patterns attempted"),
        measure("consistency", "Consistency", days.size / 28, "ratio", days.size, "Days with an official submission in the last 28 days, divided by 28"),
        measure("pressure", "Performance under pressure", stress.averages.pressureScore.mean === null ? null : stress.averages.pressureScore.mean / 100, "ratio", stress.averages.pressureScore.sessions, "Mean pressure score over finished stress interviews"),
        measure("retention", "Revision", solved.size ? revisions.filter((row) => solved.has(row.questionSlug)).length / solved.size : null, "ratio", solved.size, "Solved questions you have since revised, divided by solved questions"),
        { key: "hintDependency", label: "Hint dependency", status: "not_measured", value: null, unit: null, n: 0, confidence: 0, definition: "Hints are not offered or recorded, so this cannot be measured" },
        { key: "complexityChoices", label: "Complexity choices", status: "not_measured", value: null, unit: null, n: 0, confidence: 0, definition: "Solution complexity is not analysed or recorded, so this cannot be measured" }
      ]
    };
  }

  const mastery = (group: any) => ({ slug: group.name, attempted: group.attempted, solved: group.solved, mastery: Math.round(group.solveRate * 100), confidence: confidence(group.attempted) });
  const evidenced = (groups: any[]) => groups.filter((group) => group.attempted >= MIN_QUESTIONS);
  const model = { version: SKILLDNA_POLICY, mastery: "Percent of attempted questions solved", confidence: "n / (n + 3), where n is the number of questions the figure rests on", strengthFrom: STRONG_FROM, weaknessBelow: WEAK_BELOW, minimumQuestions: MIN_QUESTIONS };

  router.get("/intelligence/skill-dna", auth, async (req, res) => { res.json({ data: { model, signals: (await signals(req.user!.id)).list } }); });

  router.get("/intelligence/profile", auth, async (req, res) => {
    const { list, groups, solved } = await signals(req.user!.id);
    res.json({
      data: {
        model, rating: (req.user as any).rating, questionsSolved: solved.size, questionsAttempted: groups.topics.reduce((sum, group) => sum + group.attempted, 0),
        streak: streaks(groups.attempts), signalsMeasured: list.filter((item) => item.status === "measured").length, signalsTotal: list.length,
        overallConfidence: confidence(solved.size)
      }
    });
  });

  for (const level of ["topics", "patterns"] as const) {
    router.get(`/intelligence/${level}`, auth, async (req, res) => { res.json({ data: { model, items: (await userGroups(prisma, req.user!.id))[level].map(mastery) } }); });
  }

  router.get("/intelligence/weaknesses", auth, async (req, res) => {
    const { topics, patterns } = await userGroups(prisma, req.user!.id);
    res.json({ data: { model, items: [...evidenced(topics).map((g) => ({ level: "topic", ...mastery(g) })), ...evidenced(patterns).map((g) => ({ level: "pattern", ...mastery(g) }))].filter((item) => item.mastery < WEAK_BELOW * 100).sort((a, b) => a.mastery - b.mastery) } });
  });

  router.get("/intelligence/strengths", auth, async (req, res) => {
    const { topics, patterns } = await userGroups(prisma, req.user!.id);
    res.json({ data: { model, items: [...evidenced(topics).map((g) => ({ level: "topic", ...mastery(g) })), ...evidenced(patterns).map((g) => ({ level: "pattern", ...mastery(g) }))].filter((item) => item.mastery >= STRONG_FROM * 100).sort((a, b) => b.mastery - a.mastery) } });
  });

  router.get("/intelligence/trends", auth, async (req, res) => {
    const query = parse(res, z.object({ weeks: z.coerce.number().int().min(1).max(52).default(12) }), req.query);
    if (!query) return;
    const { official } = await signals(req.user!.id);
    const end = Math.floor(Date.now() / (7 * 86_400_000));
    const weeks = Array.from({ length: query.weeks }, (_, i) => end - query.weeks + 1 + i).map((week) => {
      const rows = official.filter((row) => Math.floor(row.createdAt.getTime() / (7 * 86_400_000)) === week);
      return { weekStarting: new Date(week * 7 * 86_400_000).toISOString().slice(0, 10), submissions: rows.length, accepted: rows.filter((row) => row.verdict === "ACCEPTED").length, accuracy: rows.length ? round(rows.filter((row) => row.verdict === "ACCEPTED").length / rows.length) : null };
    });
    const ratings = await prisma.userRatingHistory.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: "asc" }, select: { createdAt: true, ratingAfter: true } });
    res.json({ data: { timezone: "UTC", weeks, rating: ratings.map((row) => ({ at: row.createdAt, rating: row.ratingAfter })) } });
  });

  /* Each statement is generated from a number, and carries that number. */
  router.get("/intelligence/insights", auth, async (req, res) => {
    const { list, groups, stress } = await signals(req.user!.id);
    const insights: Array<{ type: string; message: string; evidence: Record<string, unknown> }> = [];
    const weakest = evidenced(groups.topics).sort((a, b) => a.solveRate - b.solveRate)[0];
    if (weakest && weakest.solveRate < WEAK_BELOW) insights.push({ type: "weakness", message: `${weakest.name} is your weakest evidenced topic`, evidence: { solved: weakest.solved, attempted: weakest.attempted } });
    const strongest = evidenced(groups.patterns).sort((a, b) => b.solveRate - a.solveRate)[0];
    if (strongest && strongest.solveRate >= STRONG_FROM) insights.push({ type: "strength", message: `You solve ${strongest.name} questions reliably`, evidence: { solved: strongest.solved, attempted: strongest.attempted } });
    const attempts = list.find((item) => item.key === "attemptsToSolve")!;
    if (attempts.status === "measured" && attempts.value! > 2) insights.push({ type: "efficiency", message: "Solved questions took more than two official submissions on average", evidence: { averageSubmissions: attempts.value, questions: attempts.n } });
    if (stress.averages.panicScore.mean !== null && stress.averages.panicScore.mean >= 50) insights.push({ type: "pace", message: "Over half of your retries in stress interviews came within 30 seconds of a failure", evidence: { panicScore: stress.averages.panicScore.mean, sessions: stress.averages.panicScore.sessions } });
    const consistency = list.find((item) => item.key === "consistency")!;
    if (consistency.value !== null && consistency.value < 0.25) insights.push({ type: "consistency", message: "You practised on fewer than a quarter of the last 28 days", evidence: { activeDays: consistency.n, windowDays: 28 } });
    res.json({ data: { model, insights } });
  });

  return router;
}
