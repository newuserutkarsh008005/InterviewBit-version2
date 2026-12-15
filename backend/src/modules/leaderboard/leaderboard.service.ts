import type { PrismaClient } from "../../generated/prisma/client.js";
import { isMissingSchema } from "../../common/http.js";
import { tierFor } from "../intelligence/rating/engine.js";
import { NAME_RULES, anonymousName, checkName } from "./policy.js";

export class LeaderboardError extends Error {
  constructor(readonly code: string, message: string, readonly status = 409, readonly details?: unknown) { super(message); }
}

type Row = { id: string; rating: number; name: string | null; rank: bigint | number };
const num = (value: bigint | number) => Number(value);
const shownAs = (userId: string, chosen: string | null | undefined) => chosen || anonymousName(userId);

export class LeaderboardService {
  constructor(private prisma: PrismaClient, private minRated: number) {}

  private async guard<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      if (isMissingSchema(error)) throw new LeaderboardError("FEATURE_UNAVAILABLE", "The leaderboard is not available yet", 503);
      throw error;
    }
  }

  /** Visible, active users who have at least the minimum rated activities, ranked by rating (equal ratings share a rank: 1, 2, 2, 4). */
  private ranked() {
    return this.prisma.$queryRaw<Row[]>`
      WITH eligible AS (
        SELECT u."id", u."rating", p."leaderboardName" AS "name"
        FROM "LeaderboardPreference" p JOIN "User" u ON u."id" = p."userId"
        WHERE p."visible" AND u."status" = 'ACTIVE'
          AND (SELECT count(*) FROM "UserRatingHistory" h WHERE h."userId" = u."id") >= ${this.minRated}
      )
      SELECT "id", "rating", "name", RANK() OVER (ORDER BY "rating" DESC) AS "rank" FROM eligible ORDER BY "rank", "id"`;
  }

  /** One page of the public ranking. Only a rank, a chosen or anonymous name, a rating and a tier are returned: never an id, email, picture or real name. */
  async list(viewerId: string, page: number, limit: number) {
    return this.guard(async () => {
      const rows = await this.ranked();
      const items = rows.slice((page - 1) * limit, page * limit).map((row) => ({
        rank: num(row.rank), name: shownAs(row.id, row.name), rating: row.rating, tier: tierFor(row.rating).name, isYou: row.id === viewerId
      }));
      return { items, page, limit, total: rows.length, minimumRatedActivities: this.minRated, ranking: "Rating, highest first. Equal ratings share a rank." };
    });
  }

  private async preferenceRow(userId: string) {
    return this.prisma.leaderboardPreference.findUnique({ where: { userId } });
  }

  private async ratedActivities(userId: string) {
    return this.prisma.userRatingHistory.count({ where: { userId } });
  }

  /** The viewer's own place. A rank is given only while they are listed; otherwise it says why not, without revealing anyone else. */
  async me(user: { id: string; rating: number; status?: string }) {
    return this.guard(async () => {
      const [preference, rated] = await Promise.all([this.preferenceRow(user.id), this.ratedActivities(user.id)]);
      const visible = Boolean(preference?.visible);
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
        rank, outOf: total, rating: user.rating, tier: tierFor(user.rating),
        shownAs: shownAs(user.id, preference?.leaderboardName), visible, eligible,
        notListedBecause: eligible ? null : !visible ? "You have not opted in to the leaderboard" : !active ? "Your account is not active" : `You need at least ${this.minRated} rated ${this.minRated === 1 ? "activity" : "activities"}`,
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
      visible: Boolean(row?.visible), leaderboardName: row?.leaderboardName ?? null, shownAs: shownAs(userId, row?.leaderboardName),
      anonymous: !row?.leaderboardName, listedNow: Boolean(row?.visible) && rated >= this.minRated, ratedActivities: rated, minimumRatedActivities: this.minRated,
      nameRules: NAME_RULES,
      privacy: "Only a rank, your leaderboard name (or an anonymous code), your rating and your tier are shown. Your sign-in name, email, picture and activity are never shown. Turning visibility off removes you at once."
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
        const row = await this.prisma.leaderboardPreference.upsert({ where: { userId }, create: { userId, ...data }, update: data });
        return this.describe(userId, row, await this.ratedActivities(userId));
      } catch (error) {
        // Two people choosing the same name at once: the unique key decides.
        if ((error as { code?: string })?.code === "P2002") throw new LeaderboardError("LEADERBOARD_NAME_TAKEN", "That name is already taken", 409);
        throw error;
      }
    });
  }
}
