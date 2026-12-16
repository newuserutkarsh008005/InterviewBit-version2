/* The player's profile: league, badges, the activity calendar and the skill matrix. Everything is read from the signed-in user's own rows. */
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { guards, parse } from "../../common/http.js";
import { difficultyOf, taxonomyOf } from "../questions/bank.js";
import { standings } from "../contests/scoring.js";
import { LEAGUES, leagueFor } from "../intelligence/rating/league.js";
import { graded, loadAttempts } from "./activity.js";
import { evaluateBadges, streakDates, type BadgeFacts } from "./badges.js";
import { buildCalendar, localDay, type Event } from "./calendar.js";
import { userGroups } from "./shared.js";

const DAY = 86_400_000;

/** Where the user stands in each contest they took part in and finished. Disqualified people are not ranked. */
async function contestResults(prisma: PrismaClient, userId: string) {
  const mine = await prisma.contestAttempt.findMany({ where: { userId }, include: { contest: { include: { problems: true } } } });
  const now = Date.now(), out: BadgeFacts["contests"] = [];
  for (const attempt of mine) {
    if (!attempt.finishedAt && attempt.endsAt.getTime() > now) continue;
    const [attempts, subs, disqualified] = await Promise.all([
      prisma.contestAttempt.findMany({ where: { contestId: attempt.contestId, user: { disqualifications: { none: { contestId: attempt.contestId } } } }, select: { userId: true, startedAt: true } }),
      prisma.contestSubmission.findMany({ where: { contestId: attempt.contestId }, select: { userId: true, questionSlug: true, status: true, verdict: true, createdAt: true } }),
      prisma.contestDisqualification.count({ where: { contestId: attempt.contestId, userId } })
    ]);
    if (disqualified) continue;
    const rows = standings(attempt.contest.problems, attempts, subs);
    const me = rows.find((row) => row.userId === userId);
    if (me) out.push({ endedAt: (attempt.finishedAt ?? attempt.endsAt).toISOString(), rank: me.rank, participants: rows.length, solved: me.solved, problems: attempt.contest.problems.length });
  }
  return out.sort((a, b) => a.endedAt.localeCompare(b.endedAt));
}

/** A user's league and badges, calculated from their stored activity. Used for their own page and, for listed users, their public profile. */
export async function badgesFor(prisma: PrismaClient, userId: string, rating: number) {
  const [{ attempts, topics }, history, contests, interviews, voices] = await Promise.all([
    userGroups(prisma, userId),
    prisma.userRatingHistory.findMany({ where: { userId }, orderBy: { createdAt: "asc" }, select: { createdAt: true, ratingAfter: true } }),
    contestResults(prisma, userId),
    prisma.interview.findMany({ where: { userId, status: "COMPLETED", completedAt: { not: null } }, orderBy: { completedAt: "asc" }, select: { completedAt: true } }),
    prisma.voiceInterview.findMany({ where: { userId, status: "FINISHED", finishedAt: { not: null } }, orderBy: { finishedAt: "asc" }, select: { finishedAt: true } })
  ]);
  // First accepted graded submission per question, oldest first: that is when it was "solved".
  const firstSolve = new Map<string, Date>();
  for (const row of [...graded(attempts)].reverse()) if (row.verdict === "ACCEPTED" && !firstSolve.has(row.slug)) firstSolve.set(row.slug, row.createdAt);
  const solved = [...firstSolve].sort((a, b) => a[1].getTime() - b[1].getTime());
  const hardSlugs = new Set((await prisma.question.findMany({ where: { slug: { in: solved.map(([slug]) => slug) }, difficulty: "HARD" }, select: { slug: true } })).map((q) => q.slug));
  const streak = streakDates(graded(attempts).map((row) => localDay(row.createdAt, 0)));
  const facts: BadgeFacts = {
    peakRating: Math.max(rating, ...history.map((row) => row.ratingAfter)),
    ratingPoints: history.map((row) => [row.createdAt.toISOString(), row.ratingAfter]),
    streakReached: streak.reached, longestStreak: streak.longest,
    solvedDates: solved.map(([, at]) => at.toISOString()), hardSolvedDates: solved.filter(([slug]) => hardSlugs.has(slug)).map(([, at]) => at.toISOString()),
    topicsMastered: topics.filter((group) => group.attempted >= 2 && group.solveRate >= 0.8).length,
    contests, interviewDates: interviews.map((row) => row.completedAt!.toISOString()), voiceDates: voices.map((row) => row.finishedAt!.toISOString())
  };
  const badges = evaluateBadges(facts);
  return { league: leagueFor(rating), peakLeague: leagueFor(facts.peakRating), rating, peakRating: facts.peakRating, earned: badges.filter((b) => b.earned).length, total: badges.length, solved: solved.length, hardSolved: facts.hardSolvedDates.length, badges };
}

/** Every active day in the window, in the given time zone, with the summary the calendar shows. */
export async function activityFor(prisma: PrismaClient, userId: string, query: { days: number; tz: number }) {
  const now = new Date(), from = new Date(now.getTime() - query.days * DAY);
  const [attempts, contestRows, voices, mocks, history] = await Promise.all([
    loadAttempts(prisma, userId),
    prisma.contestSubmission.findMany({ where: { userId, createdAt: { gte: from }, status: "COMPLETED" }, select: { createdAt: true, verdict: true } }),
    prisma.voiceInterview.findMany({ where: { userId, createdAt: { gte: from } }, select: { createdAt: true } }),
    prisma.interview.findMany({ where: { userId, createdAt: { gte: from } }, select: { createdAt: true } }),
    prisma.userRatingHistory.findMany({ where: { userId, createdAt: { gte: from } }, select: { createdAt: true, delta: true } })
  ]);
  const official = graded(attempts);
  const firstSolve = new Set<string>(); const solveRows = new Set<string>();
  for (const row of [...official].reverse()) if (row.verdict === "ACCEPTED" && !firstSolve.has(row.slug)) { firstSolve.add(row.slug); solveRows.add(row.id); }
  const events: Event[] = [
    ...official.map((row): Event => ({ at: row.createdAt, kind: row.source === "interview" ? "interview" : "practice", accepted: row.verdict === "ACCEPTED", firstSolve: solveRows.has(row.id) })),
    ...contestRows.map((row): Event => ({ at: row.createdAt, kind: "contest", accepted: row.verdict === "ACCEPTED" })),
    ...voices.map((row): Event => ({ at: row.createdAt, kind: "voice" })),
    ...mocks.map((row): Event => ({ at: row.createdAt, kind: "mock" }))
  ];
  const built = buildCalendar(events, query.tz, from, now);
  const deltas = new Map<string, number>();
  for (const row of history) { const d = localDay(row.createdAt, query.tz); deltas.set(d, (deltas.get(d) ?? 0) + row.delta); }
  const days = built.days.map((day) => ({ ...day, ratingDelta: deltas.get(day.date) ?? 0 }));
  for (const [date, delta] of deltas) if (!days.some((day) => day.date === date)) days.push({ date, total: 0, accepted: 0, practice: 0, interview: 0, contest: 0, mock: 0, voice: 0, newlySolved: 0, ratingDelta: delta });
  days.sort((a, b) => a.date.localeCompare(b.date));
  return { from: localDay(from, query.tz), to: localDay(now, query.tz), tz: query.tz, days, summary: { ...built.summary, ratingChange: history.reduce((n, row) => n + row.delta, 0) } };
}

/** The most recent questions this user first solved, newest first. */
export async function recentSolved(prisma: PrismaClient, userId: string, limit = 15) {
  const first = new Map<string, Date>();
  for (const row of [...graded(await loadAttempts(prisma, userId))].reverse()) if (row.verdict === "ACCEPTED" && !first.has(row.slug)) first.set(row.slug, row.createdAt);
  const latest = [...first].sort((a, b) => b[1].getTime() - a[1].getTime()).slice(0, limit);
  const questions = await prisma.question.findMany({ where: { slug: { in: latest.map(([slug]) => slug) } }, select: { slug: true, title: true, difficulty: true } });
  const byslug = new Map(questions.map((q) => [q.slug, q]));
  return latest.map(([slug, at]) => ({ slug, title: byslug.get(slug)?.title ?? slug, difficulty: byslug.get(slug)?.difficulty ?? null, solvedAt: at.toISOString() }));
}

export function createProfileRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth } = guards(prisma, env);

  router.get("/leagues", auth, (_req, res) => {
    res.json({ data: LEAGUES.map((l) => ({ key: l.key, name: l.name, min: l.min, max: l.max, divisions: l.divisions })) });
  });

  router.get("/badges/me", auth, async (req, res) => {
    res.json({ data: await badgesFor(prisma, req.user!.id, (req.user as any).rating) });
  });

  /** One entry per active day, plus the figures the calendar's summary shows. `tz` is the viewer's offset in minutes east of UTC. */
  router.get("/analytics/activity", auth, async (req, res) => {
    const query = parse(res, z.object({ days: z.coerce.number().int().min(7).max(730).default(365), tz: z.coerce.number().int().min(-840).max(840).default(0) }), req.query);
    if (!query) return;
    res.json({ data: await activityFor(prisma, req.user!.id, query) });
  });

  /** Topic by difficulty: how many questions were tried and solved in each cell, and how many exist, so empty cells show what is left. */
  router.get("/analytics/skills", auth, async (req, res) => {
    const { attempts, records } = await userGroups(prisma, req.user!.id);
    const official = graded(attempts), bySlug = new Map(records.map((r) => [r.slug, r]));
    const tried = new Set(official.map((row) => row.slug)), solved = new Set(official.filter((row) => row.verdict === "ACCEPTED").map((row) => row.slug));
    const last = new Map<string, Date>();
    for (const row of official) { const t = last.get(row.slug); if (!t || row.createdAt > t) last.set(row.slug, row.createdAt); }
    const DIFFS = ["EASY", "MEDIUM", "HARD"] as const;
    type Cell = { available: number; attempted: number; solved: number };
    const rows = new Map<string, { name: string; slug: string; cells: Record<string, Cell>; lastAttemptAt: Date | null }>();
    for (const record of records) {
      const topic = taxonomyOf(record).topic, difficulty = difficultyOf(record);
      if (!(DIFFS as readonly string[]).includes(difficulty)) continue;
      const row = rows.get(topic.slug) ?? { name: topic.name, slug: topic.slug, cells: Object.fromEntries(DIFFS.map((d) => [d, { available: 0, attempted: 0, solved: 0 }])), lastAttemptAt: null };
      const cell = row.cells[difficulty]!; if (record.status === "PUBLISHED") cell.available++;
      rows.set(topic.slug, row);
    }
    // A past attempt keeps its topic even if the question is later unpublished.
    for (const slug of tried) {
      const record = bySlug.get(slug); if (!record) continue;
      const topic = taxonomyOf(record).topic, difficulty = difficultyOf(record); const row = rows.get(topic.slug); if (!row || !row.cells[difficulty]) continue;
      row.cells[difficulty]!.attempted++; if (solved.has(slug)) row.cells[difficulty]!.solved++;
      const at = last.get(slug); if (at && (!row.lastAttemptAt || at > row.lastAttemptAt)) row.lastAttemptAt = at;
    }
    const topics = [...rows.values()].map((row) => {
      const all = Object.values(row.cells);
      return { ...row, attempted: all.reduce((n, c) => n + c.attempted, 0), solved: all.reduce((n, c) => n + c.solved, 0), available: all.reduce((n, c) => n + c.available, 0) };
    }).sort((a, b) => b.attempted - a.attempted || a.name.localeCompare(b.name));
    res.json({ data: { difficulties: DIFFS, topics } });
  });

  return router;
}
