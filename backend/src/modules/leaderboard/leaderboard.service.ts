import type { PrismaClient } from "../../generated/prisma/client.js";
import { isMissingSchema } from "../../common/http.js";
import { tierFor } from "../intelligence/rating/engine.js";
import { leagueFor } from "../intelligence/rating/league.js";
import { activityFor, badgesFor, recentSolved } from "../analytics/profile.routes.js";
import { NAME_RULES, anonymousName, checkName } from "./policy.js";

export class LeaderboardError extends Error {
  constructor(readonly code: string, message: string, readonly status = 409, readonly details?: unknown) { super(message); }
}

type Row = { id: string; rating: number; name: string | null; rank: bigint | number };
const num = (value: bigint | number) => Number(value);
/** The candidate's own name; if they have none, the name they chose for the board, then an anonymous code. */
const shownAs = (userId: string, ...names: Array<string | null | undefined>) => names.find((n) => n && n.trim())?.trim() || anonymousName(userId);

export class LeaderboardService {
  constructor(private prisma: PrismaClient, private minRated: number) {}

  private async guard<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      if (isMissingSchema(error)) throw new LeaderboardError("FEATURE_UNAVAILABLE", "The leaderboard is not available yet", 503);
      throw error;
    }
  }

  /** Active users who have at least the minimum rated activities and have not hidden themselves, ranked by rating (equal ratings share a rank: 1, 2, 2, 4). Everyone is listed unless they chose otherwise. */
  private ranked() {
    return this.prisma.$queryRaw<Row[]>`
      WITH eligible AS (
        SELECT u."id", u."rating", COALESCE(NULLIF(btrim(u."displayName"), ''), p."leaderboardName") AS "name"
        FROM "User" u LEFT JOIN "LeaderboardPreference" p ON p."userId" = u."id"
        WHERE COALESCE(p."visible", true) AND u."status" = 'ACTIVE'
          AND (SELECT count(*) FROM "UserRatingHistory" h WHERE h."userId" = u."id") >= ${this.minRated}
      )
      SELECT "id", "rating", "name", RANK() OVER (ORDER BY "rating" DESC) AS "rank" FROM eligible ORDER BY "rank", "id"`;
  }

  /** One page of the public ranking. Each row has the candidate's name, rating, tier and league, and an id so the profile can be opened. Never an email or picture. */
  async list(viewerId: string, page: number, limit: number) {
    return this.guard(async () => {
      const rows = await this.ranked();
      const items = rows.slice((page - 1) * limit, page * limit).map((row) => ({
        userId: row.id, rank: num(row.rank), name: shownAs(row.id, row.name), rating: row.rating, tier: tierFor(row.rating).name, league: leagueFor(row.rating), isYou: row.id === viewerId
      }));
      return { items, page, limit, total: rows.length, minimumRatedActivities: this.minRated, ranking: "Rating, highest first. Equal ratings share a rank." };
    });
  }

  /** The public profile of someone who is on the board. Anyone not listed (hidden, inactive or too few rated activities) is "not found", so nobody can probe for them. */
  async profile(viewerId: string, targetId: string, tz = 0) {
    return this.guard(async () => {
      const rows = await this.ranked();
      const row = rows.find((r) => r.id === targetId);
      if (!row) throw new LeaderboardError("NOT_FOUND", "That profile is not on the leaderboard", 404);
      const user = await this.prisma.user.findUnique({ where: { id: targetId }, select: { createdAt: true, bio: true } });
      const [b, activity, recent] = await Promise.all([badgesFor(this.prisma, targetId, row.rating), activityFor(this.prisma, targetId, { days: 365, tz }), recentSolved(this.prisma, targetId, 15)]);
      return {
        userId: targetId, name: shownAs(targetId, row.name), rank: num(row.rank), outOf: rows.length, rating: row.rating, tier: tierFor(row.rating).name,
        league: b.league, peakLeague: b.peakLeague, peakRating: b.peakRating, memberSince: user?.createdAt ?? null, bio: user?.bio ?? null,
        solved: b.solved, hardSolved: b.hardSolved, badgesEarned: b.earned, badgesTotal: b.total, badges: b.badges.filter((x) => x.earned), activity, recentSolved: recent, isYou: targetId === viewerId
      };
    });
  }

  private async preferenceRow(userId: string) {
    return this.prisma.leaderboardPreference.findUnique({ where: { userId } });
  }

  private async ratedActivities(userId: string) {
    return this.prisma.userRatingHistory.count({ where: { userId } });
  }

  /** The viewer's own place. A rank is given only while they are listed; otherwise it says why not, without revealing anyone else. */
  async me(user: { id: string; rating: number; status?: string; name?: string | null }) {
    return this.guard(async () => {
      const [preference, rated] = await Promise.all([this.preferenceRow(user.id), this.ratedActivities(user.id)]);
      const visible = preference ? preference.visible : true;
      const active = (user.status ?? "ACTIVE") === "ACTIVE";
      const eligible = visible && active && rated >= this.minRated;
      let rank: number | null = null;
      let total: number | null = null;
      if (eligible) {
        const rows = await this.ranked();
        const mine = rows.find((row) => row.id === user.id);
        rank = mine ? num(mine.rank) : null;
        total = rows.length;
      }
      return {
        rank, outOf: total, rating: user.rating, tier: tierFor(user.rating), league: leagueFor(user.rating),
        shownAs: shownAs(user.id, (user as any).name, preference?.leaderboardName), visible, eligible,
        notListedBecause: eligible ? null : !visible ? "You chose to hide yourself from the leaderboard" : !active ? "Your account is not active" : `You need at least ${this.minRated} rated ${this.minRated === 1 ? "activity" : "activities"}`,
        ratedActivities: rated, minimumRatedActivities: this.minRated
      };
    });
  }

  async preference(userId: string) {
    return this.guard(async () => {
      const [row, rated] = await Promise.all([this.preferenceRow(userId), this.ratedActivities(userId)]);
      return this.describe(userId, row, rated);
    });
  }

  private describe(userId: string, row: { visible: boolean; leaderboardName: string | null } | null, rated: number) {
    return {
      visible: row ? row.visible : true, leaderboardName: row?.leaderboardName ?? null, shownAs: shownAs(userId, row?.leaderboardName),
      anonymous: !row?.leaderboardName, listedNow: (row ? row.visible : true) && rated >= this.minRated, ratedActivities: rated, minimumRatedActivities: this.minRated,
      nameRules: NAME_RULES,
      privacy: "Only a rank, your leaderboard name (or an anonymous code), your rating and your tier are shown. Your sign-in name, email, picture and activity are never shown. You are listed by default, and turning visibility off removes you at once."
    };
  }

  /** Turns visibility on or off and sets or clears the leaderboard name. Every field is optional; the others keep their value. */
  async update(userId: string, change: { visible?: boolean; leaderboardName?: string | null }) {
    return this.guard(async () => {
      const data: { visible?: boolean; leaderboardName?: string | null; leaderboardNameKey?: string | null } = {};
      if (change.visible !== undefined) data.visible = change.visible;
      if (change.leaderboardName !== undefined) {
        if (change.leaderboardName === null || change.leaderboardName.trim() === "") { data.leaderboardName = null; data.leaderboardNameKey = null; }
        else {
          const checked = checkName(change.leaderboardName);
          if (!checked.ok) throw new LeaderboardError("INVALID_LEADERBOARD_NAME", checked.reason, 400);
          const taken = await this.prisma.leaderboardPreference.findFirst({ where: { leaderboardNameKey: checked.key, NOT: { userId } }, select: { userId: true } });
          if (taken) throw new LeaderboardError("LEADERBOARD_NAME_TAKEN", "That name is already taken", 409);
          data.leaderboardName = checked.name; data.leaderboardNameKey = checked.key;
        }
      }
      try {
        const row = await this.prisma.leaderboardPreference.upsert({ where: { userId }, create: { userId, visible: true, ...data }, update: data });
        return this.describe(userId, row, await this.ratedActivities(userId));
      } catch (error) {
        // Two people choosing the same name at once: the unique key decides.
        if ((error as { code?: string })?.code === "P2002") throw new LeaderboardError("LEADERBOARD_NAME_TAKEN", "That name is already taken", 409);
        throw error;
      }
    });
  }
}
