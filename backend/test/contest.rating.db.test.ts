// A finished contest moves ratings once, from where each person finished, against a private PostgreSQL.
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { rateDueContests, rateFinishedContest, RATING_GRACE_MS } from "../src/modules/contests/contest.rating.js";
import { seedBank } from "./helpers/bank.js";
import { isolatedDatabase } from "./helpers/isolated.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
let iso: Awaited<ReturnType<typeof isolatedDatabase>>;
let env: ReturnType<typeof loadEnvironment>;
let slugs: string[] = [];
const MIN = 60_000;

beforeAll(async () => {
  iso = await isolatedDatabase(url);
  env = loadEnvironment({ NODE_ENV: "test", DATABASE_URL: iso.url, JWT_ACCESS_SECRET: "a", CSRF_SECRET: "c", COOKIE_SECURE: "false", LOG_LEVEL: "silent", RATE_LIMIT_MAX_REQUESTS: "100000" });
  await seedBank(iso.prisma);
  slugs = (await iso.prisma.question.findMany({ where: { status: "PUBLISHED" }, select: { slug: true }, take: 3 })).map((q) => q.slug);
}, 180_000);
afterAll(() => iso.drop());

const player = (rating = 1200) => iso.prisma.user.create({ data: { authSubject: `c|${randomUUID()}`, role: "CANDIDATE", email: `${randomUUID().slice(0, 8)}@example.test`, rating } });
/** A published contest that closed `endedMinAgo` minutes ago with two problems worth 100 each. */
async function contest(endedMinAgo = 30, status = "PUBLISHED") {
  const endsAt = new Date(Date.now() - endedMinAgo * MIN), startsAt = new Date(endsAt.getTime() - 60 * MIN);
  return iso.prisma.contest.create({ data: { slug: `c-${randomUUID().slice(0, 8)}`, title: "Rated Round", description: "", startsAt, endsAt, durationSec: 3600, status, problems: { create: [{ position: 1, questionSlug: slugs[0]!, points: 100 }, { position: 2, questionSlug: slugs[1]!, points: 100 }] } }, include: { problems: true } });
}
async function enter(c: { id: string; startsAt: Date; endsAt: Date }, userId: string, solved: number) {
  await iso.prisma.contestAttempt.create({ data: { contestId: c.id, userId, startedAt: c.startsAt, endsAt: c.endsAt, finishedAt: c.endsAt } });
  for (let i = 0; i < solved; i++) await iso.prisma.contestSubmission.create({ data: { contestId: c.id, userId, questionSlug: slugs[i]!, language: "PYTHON", sourceCode: "x", idempotencyKey: randomUUID(), status: "COMPLETED", verdict: "ACCEPTED", createdAt: new Date(c.startsAt.getTime() + (i + 1) * 10 * MIN) } });
}
const rating = async (id: string) => (await iso.prisma.user.findUniqueOrThrow({ where: { id } })).rating;

describe("rating a finished contest", () => {
  it("moves ratings by finishing place, writes one history row each, and does it only once", async () => {
    const [a, b, c, d, e, f] = await Promise.all([1, 2, 3, 4, 5, 6].map(() => player(1200)));
    const k = await contest();
    await enter(k, a!.id, 2); await enter(k, b!.id, 1); await enter(k, c!.id, 1); await enter(k, d!.id, 0); await enter(k, e!.id, 0); await enter(k, f!.id, 0);

    expect(await rateFinishedContest(iso.prisma, k.id)).toEqual({ rated: true, participants: 6 });
    expect(await rating(a!.id)).toBeGreaterThan(1200);
    expect(await rating(f!.id)).toBeLessThan(1200);
    const rows = await iso.prisma.userRatingHistory.findMany({ where: { sourceType: "CONTEST", sourceKey: k.id } });
    expect(rows).toHaveLength(6);
    for (const row of rows) { expect(row.delta).toBe(row.ratingAfter - row.ratingBefore); expect(row).toMatchObject({ interviewQuestionId: null, questionSlug: null, policyVersion: "contest-rating-v1.0" }); }
    expect((rows.find((r) => r.userId === a!.id)!.reasons as any).contest).toMatchObject({ rank: 1, participants: 6, solved: 2, contestId: k.id });

    const before = await rating(a!.id);
    expect(await rateFinishedContest(iso.prisma, k.id)).toEqual({ rated: false, reason: "already_rated" });
    expect(await rating(a!.id)).toBe(before);
    expect(await iso.prisma.userRatingHistory.count({ where: { sourceType: "CONTEST", sourceKey: k.id } })).toBe(6);
    // Two callers at the same moment: still exactly once.
    const k2 = await contest(); const [x, y, z] = await Promise.all([1, 2, 3].map(() => player(1300)));
    await enter(k2, x!.id, 2); await enter(k2, y!.id, 1); await enter(k2, z!.id, 0);
    const both = await Promise.all([rateFinishedContest(iso.prisma, k2.id), rateFinishedContest(iso.prisma, k2.id)]);
    expect(both.filter((r) => r.rated)).toHaveLength(1);
    expect(await iso.prisma.userRatingHistory.count({ where: { sourceType: "CONTEST", sourceKey: k2.id } })).toBe(3);
  }, 120_000);

  it("waits out the grace period, and ignores draft and cancelled contests", async () => {
    const [p, q] = await Promise.all([player(), player()]);
    const fresh = await contest(1); await enter(fresh, p!.id, 1); await enter(fresh, q!.id, 0);
    expect(await rateFinishedContest(iso.prisma, fresh.id)).toEqual({ rated: false, reason: "not_due" });
    expect(await rateFinishedContest(iso.prisma, fresh.id, new Date(Date.now() + RATING_GRACE_MS))).toMatchObject({ rated: true });
    for (const status of ["DRAFT", "CANCELLED"]) {
      const other = await contest(30, status); await enter(other, p!.id, 1); await enter(other, q!.id, 0);
      expect(await rateFinishedContest(iso.prisma, other.id)).toEqual({ rated: false, reason: "not_due" });
    }
  }, 60_000);

  it("rates nothing when fewer than two people took part or nobody solved a problem, and does not retry", async () => {
    const [p, q] = await Promise.all([player(), player()]);
    const alone = await contest(); await enter(alone, p!.id, 2);
    expect(await rateFinishedContest(iso.prisma, alone.id)).toEqual({ rated: false, reason: "not_ratable" });
    const empty = await contest(); await enter(empty, p!.id, 0); await enter(empty, q!.id, 0);
    expect(await rateFinishedContest(iso.prisma, empty.id)).toEqual({ rated: false, reason: "not_ratable" });
    expect(await rateFinishedContest(iso.prisma, empty.id)).toEqual({ rated: false, reason: "already_rated" });
    expect(await iso.prisma.userRatingHistory.count({ where: { sourceType: "CONTEST", sourceKey: { in: [alone.id, empty.id] } } })).toBe(0);
  }, 60_000);

  it("leaves out disqualified people, and lets the timer's sweep find due contests", async () => {
    const [p, q, cheat] = await Promise.all([player(), player(), player()]);
    const admin = await iso.prisma.user.create({ data: { authSubject: `a|${randomUUID()}`, role: "ADMIN" } });
    const k = await contest(); await enter(k, p!.id, 1); await enter(k, q!.id, 0); await enter(k, cheat!.id, 2);
    await iso.prisma.contestDisqualification.create({ data: { contestId: k.id, userId: cheat!.id, reason: "test", disqualifiedBy: admin.id } });
    const done = await rateDueContests(iso.prisma);
    expect(done.map((r) => r.id)).toContain(k.id);
    expect(await rating(cheat!.id)).toBe(1200);
    expect(await iso.prisma.userRatingHistory.count({ where: { sourceType: "CONTEST", sourceKey: k.id } })).toBe(2);
  }, 60_000);

  it("shows each person their change on the result, the breakdown and the rating history", async () => {
    const [p, q, r] = await Promise.all([player(1500), player(1500), player(1500)]);
    const k = await contest(); await enter(k, p!.id, 2); await enter(k, q!.id, 1); await enter(k, r!.id, 0);
    const cookie = async (userId: string) => `access_token=${(await new AuthService(iso.prisma, env).createSession((await iso.prisma.user.findUniqueOrThrow({ where: { id: userId } })), {})).accessToken}`;
    const get = async (userId: string, path: string) => request(createApp(iso.prisma, env)).get(`/api/v1${path}`).set("cookie", await cookie(userId));
    // The first look after the grace period rates the contest.
    const result = (await get(p!.id, `/contests/${k.id}/result`)).body.data;
    expect(result.rating).toMatchObject({ status: "RATED", ratingBefore: 1500 });
    expect(result.rating.delta).toBeGreaterThan(0); expect(result.ratingImpact).toMatch(/rose by/);
    expect((await get(r!.id, `/contests/${k.id}/result`)).body.data.rating.delta).toBeLessThan(0);
    const breakdown = (await get(p!.id, "/ratings/breakdown")).body.data;
    expect(breakdown).toMatchObject({ source: { type: "CONTEST" }, factors: null, performanceScore: null, formulaVersion: "contest-rating-v1.0" });
    expect(breakdown.contest).toMatchObject({ rank: 1, participants: 3 });
    const me = (await get(p!.id, "/ratings/me")).body.data;
    expect(me.rating).toBe(await rating(p!.id));
    expect(me.recent[0]).toMatchObject({ source: "CONTEST" });
  }, 60_000);

  it("shows PENDING before the contest is rated", async () => {
    const [p, q] = await Promise.all([player(), player()]);
    const k = await contest(1); await enter(k, p!.id, 1); await enter(k, q!.id, 0);
    const session = await new AuthService(iso.prisma, env).createSession(p!, {});
    const result = (await request(createApp(iso.prisma, env)).get(`/api/v1/contests/${k.id}/result`).set("cookie", `access_token=${session.accessToken}`)).body.data;
    expect(result.rating).toMatchObject({ status: "PENDING", delta: null });
  }, 30_000);
});
