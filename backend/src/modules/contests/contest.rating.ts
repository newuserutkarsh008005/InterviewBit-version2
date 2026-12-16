/* Moves participants' ratings once, after a contest has finished (contest-rating-v1.0, see intelligence/rating/contest.ts). */
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { notify } from "../../common/notify.js";
import { CONTEST_RATING, rateContest as rate } from "../intelligence/rating/contest.js";
import { standings } from "./scoring.js";

/** After the window closes, judging that was already running gets this long to finish before ratings are worked out. */
export const RATING_GRACE_MS = 2 * 60_000;
const marker = (contestId: string) => `contest.rated:${contestId}`;

export type ContestRatingOutcome = { rated: true; participants: number } | { rated: false; reason: "not_due" | "already_rated" | "not_ratable" | "unavailable" };

/**
 * Rates one finished contest, exactly once. Safe to call from many places at once: the contest is locked, and a marker records that it
 * has been handled, so a second caller does nothing. A contest that cannot be rated (fewer than two people, or nobody solved anything)
 * is marked too, so it is not looked at again.
 */
export async function rateFinishedContest(prisma: PrismaClient, contestId: string, now = new Date()): Promise<ContestRatingOutcome> {
  try {
    const notifications: Array<{ userId: string; delta: number; ratingAfter: number }> = [];
    const outcome = await prisma.$transaction(async (tx): Promise<ContestRatingOutcome> => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${marker(contestId)}))`;
      const contest = await tx.contest.findUnique({ where: { id: contestId }, include: { problems: true } });
      if (!contest || contest.status !== "PUBLISHED" || contest.endsAt.getTime() + RATING_GRACE_MS > now.getTime()) return { rated: false, reason: "not_due" };
      if (await tx.appSetting.findUnique({ where: { key: marker(contestId) } })) return { rated: false, reason: "already_rated" };

      const [attempts, submissions] = await Promise.all([
        tx.contestAttempt.findMany({ where: { contestId, user: { disqualifications: { none: { contestId } } } }, select: { userId: true, startedAt: true } }),
        tx.contestSubmission.findMany({ where: { contestId }, select: { userId: true, questionSlug: true, status: true, verdict: true, createdAt: true } })
      ]);
      const mark = (state: string) => tx.appSetting.create({ data: { key: marker(contestId), value: { at: now.toISOString(), state } } });
      const table = standings(contest.problems, attempts, submissions);
      const ids = table.map((row) => row.userId).sort();
      // Lock everyone in one order so two contests ending together cannot wait on each other.
      if (ids.length) await tx.$executeRaw`SELECT id FROM "User" WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
      const users = new Map((await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, rating: true } })).map((u) => [u.id, u.rating]));
      const changes = rate(table.map((row) => ({ userId: row.userId, rating: users.get(row.userId) ?? 1200, score: row.score, penaltyMin: row.penaltyMin })));
      if (!changes) { await mark("not_ratable"); return { rated: false, reason: "not_ratable" }; }

      const byUser = new Map(table.map((row) => [row.userId, row]));
      for (const change of changes) {
        const row = byUser.get(change.userId)!;
        await tx.user.update({ where: { id: change.userId }, data: { rating: change.ratingAfter } });
        await tx.userRatingHistory.create({
          data: {
            id: randomUUID(), userId: change.userId, interviewQuestionId: null, ratingBefore: change.ratingBefore, ratingAfter: change.ratingAfter, delta: change.delta,
            policyVersion: CONTEST_RATING.version, sourceType: "CONTEST", sourceKey: contestId, questionSlug: null, performanceScore: null,
            reasons: { contest: { version: CONTEST_RATING.version, contestId, title: contest.title, rank: change.rank, participants: changes.length, expectedRank: change.expectedRank, score: row.score, solved: row.solved, penaltyMin: row.penaltyMin, rawChange: change.rawChange, capped: change.capped, k: CONTEST_RATING.k } }
          }
        });
        if (change.delta !== 0) notifications.push({ userId: change.userId, delta: change.delta, ratingAfter: change.ratingAfter });
      }
      await mark("rated");
      return { rated: true, participants: changes.length };
    }, { maxWait: 20_000, timeout: 60_000 });
    for (const n of notifications) {
      await notify(prisma, n.userId, { type: "RATING_CHANGED", title: `Contest rating ${n.delta > 0 ? "up" : "down"} ${Math.abs(n.delta)}`, body: `Your rating is now ${n.ratingAfter}.`, data: { delta: n.delta, ratingAfter: n.ratingAfter, contestId } }).catch(() => undefined);
    }
    return outcome;
  } catch {
    // The database may not have the migration yet, or two callers collided. Nothing was applied; a later call tries again.
    return { rated: false, reason: "unavailable" };
  }
}

/** Every published contest that ended long enough ago and has not been handled. Used by the server's timer. */
export async function rateDueContests(prisma: PrismaClient, now = new Date()) {
  const due = await prisma.contest.findMany({ where: { status: "PUBLISHED", endsAt: { lte: new Date(now.getTime() - RATING_GRACE_MS) } }, select: { id: true }, orderBy: { endsAt: "asc" }, take: 50 }).catch(() => []);
  const results = [];
  for (const { id } of due) results.push({ id, ...(await rateFinishedContest(prisma, id, now)) });
  return results.filter((r) => r.rated);
}

/** The state of one person's contest rating, for the result screen. */
export async function contestRatingFor(prisma: PrismaClient, contestId: string, userId: string) {
  const row = await prisma.userRatingHistory.findUnique({ where: { userId_sourceType_sourceKey: { userId, sourceType: "CONTEST", sourceKey: contestId } }, select: { ratingBefore: true, ratingAfter: true, delta: true, reasons: true } }).catch(() => null);
  if (row) return { status: "RATED" as const, ratingBefore: row.ratingBefore, ratingAfter: row.ratingAfter, delta: row.delta, expectedRank: (row.reasons as any)?.contest?.expectedRank ?? null };
  const handled = await prisma.appSetting.findUnique({ where: { key: marker(contestId) } }).catch(() => null);
  const none = { ratingBefore: null, ratingAfter: null, delta: null, expectedRank: null };
  return handled ? { status: "NOT_RATED" as const, ...none } : { status: "PENDING" as const, ...none };
}
