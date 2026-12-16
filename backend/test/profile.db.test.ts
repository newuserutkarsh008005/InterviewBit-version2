// League, badges, the activity calendar and the skill matrix over HTTP against a private PostgreSQL.
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { recentSolved } from "../src/modules/analytics/profile.routes.js";
import { seedBank } from "./helpers/bank.js";
import { isolatedDatabase } from "./helpers/isolated.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
let iso: Awaited<ReturnType<typeof isolatedDatabase>>;
let env: ReturnType<typeof loadEnvironment>;
let slugs: Array<{ slug: string; difficulty: string }> = [];
const app = () => createApp(iso.prisma, env);
async function signIn(rating = 1200) {
  const user = await iso.prisma.user.create({ data: { authSubject: `p|${randomUUID()}`, role: "CANDIDATE", email: `${randomUUID().slice(0, 8)}@example.test`, rating } });
  const session = await new AuthService(iso.prisma, env).createSession(user, {});
  const cookie = `access_token=${session.accessToken}`;
  return { user, get: (p: string) => request(app()).get(`/api/v1${p}`).set("cookie", cookie) };
}
const submit = (userId: string, slug: string, verdict: "ACCEPTED" | "WRONG_ANSWER", at: Date) => iso.prisma.practiceSubmission.create({ data: { userId, questionSlug: slug, kind: "SUBMIT", language: "PYTHON", sourceCode: "x", idempotencyKey: randomUUID(), status: "COMPLETED", verdict, passedTests: 1, totalTests: 1, createdAt: at } });
const daysAgo = (n: number, hour = 10) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate(), hour) - n * 86_400_000);

beforeAll(async () => {
  iso = await isolatedDatabase(url);
  env = loadEnvironment({ NODE_ENV: "test", DATABASE_URL: iso.url, JWT_ACCESS_SECRET: "a", CSRF_SECRET: "c", COOKIE_SECURE: "false", LOG_LEVEL: "silent", RATE_LIMIT_MAX_REQUESTS: "100000" });
  await seedBank(iso.prisma);
  slugs = (await iso.prisma.question.findMany({ where: { status: "PUBLISHED" }, select: { slug: true, difficulty: true }, take: 400 })) as never;
}, 180_000);
afterAll(() => iso.drop());

describe("access", () => {
  it("needs a signed-in user", async () => {
    for (const path of ["/leagues", "/badges/me", "/analytics/activity", "/analytics/skills"]) expect((await request(app()).get(`/api/v1${path}`)).status, path).toBe(401);
  });
  it("lists the leagues", async () => {
    const { get } = await signIn();
    const data = (await get("/leagues")).body.data;
    expect(data.map((l: { key: string }) => l.key)).toEqual(["bronze", "silver", "gold", "platinum", "diamond", "master"]);
  });
});

describe("league and badges", () => {
  it("puts a new player in Bronze I with nothing earned and progress toward the rest", async () => {
    const { get } = await signIn(1200);
    const { data } = (await get("/badges/me")).body;
    expect(data.league).toMatchObject({ label: "Bronze I" }); expect(data.earned).toBe(0); expect(data.total).toBeGreaterThan(10);
    expect(data.badges.find((b: { code: string }) => b.code === "solved-25").progress).toEqual({ current: 0, target: 25 });
  });
  it("keeps a league badge after the rating falls back, and shows the rating profile's league", async () => {
    const { user, get } = await signIn(1250);
    await iso.prisma.userRatingHistory.createMany({ data: [
      { userId: user.id, sourceType: "PRACTICE_QUESTION", sourceKey: "a", questionSlug: "x", ratingBefore: 1200, ratingAfter: 1540, delta: 340, policyVersion: "t", reasons: {}, createdAt: daysAgo(5) },
      { userId: user.id, sourceType: "PRACTICE_QUESTION", sourceKey: "b", questionSlug: "y", ratingBefore: 1540, ratingAfter: 1250, delta: -290, policyVersion: "t", reasons: {}, createdAt: daysAgo(2) }
    ] });
    const { data } = (await get("/badges/me")).body;
    expect(data).toMatchObject({ peakRating: 1540, league: { label: "Bronze I" }, peakLeague: { key: "gold" } });
    const byCode = Object.fromEntries(data.badges.map((b: { code: string }) => [b.code, b]));
    expect(byCode["league-silver"]).toMatchObject({ earned: true }); expect(byCode["league-gold"].earned).toBe(true); expect(byCode["league-platinum"].earned).toBe(false);
    const me = (await get("/ratings/me")).body.data; expect(me.league.key).toBe("bronze"); expect(me.peakLeague.key).toBe("gold");
  });
  it("awards practice and streak badges from real submissions", async () => {
    const { user, get } = await signIn();
    const easy = slugs.filter((q) => q.difficulty === "EASY").slice(0, 3);
    for (let d = 0; d < 7; d++) await submit(user.id, easy[d % easy.length]!.slug, "ACCEPTED", daysAgo(d));
    const byCode = Object.fromEntries((await get("/badges/me")).body.data.badges.map((b: { code: string }) => [b.code, b]));
    expect(byCode["solved-1"].earned).toBe(true); expect(byCode["streak-7"].earned).toBe(true); expect(byCode["solved-25"].progress).toEqual({ current: 3, target: 25 });
    expect(byCode["streak-30"].earned).toBe(false);
  });
});

describe("activity calendar", () => {
  it("returns active days with counts, a summary and the viewer's time zone", async () => {
    const { user, get } = await signIn();
    const [a, b] = slugs.slice(0, 2);
    await submit(user.id, a!.slug, "WRONG_ANSWER", daysAgo(1, 9)); await submit(user.id, a!.slug, "ACCEPTED", daysAgo(1, 9)); await submit(user.id, b!.slug, "ACCEPTED", daysAgo(0, 8));
    const { data } = (await get("/analytics/activity?days=30&tz=0")).body;
    expect(data.days.length).toBe(2); expect(data.days[0]).toMatchObject({ total: 2, accepted: 1, practice: 2, newlySolved: 1 });
    expect(data.summary).toMatchObject({ activeDays: 2, submissions: 3, accepted: 2, newlySolved: 2, longestStreak: 2, currentStreak: 2 });
    expect(data.summary.byWeekday.length).toBe(7); expect(data.summary.byHour.length).toBe(24); expect(data.summary.byHour[9]).toBeGreaterThanOrEqual(1);
    // far east of UTC the same submissions may land on a later local day, but never disappear
    const east = (await get("/analytics/activity?days=30&tz=840")).body.data; expect(east.summary.submissions).toBe(3);
  });
  it("counts rating changes by day without treating them as activity, and refuses bad ranges", async () => {
    const { user, get } = await signIn();
    await iso.prisma.userRatingHistory.create({ data: { userId: user.id, sourceType: "PRACTICE_QUESTION", sourceKey: "z", questionSlug: "q", ratingBefore: 1200, ratingAfter: 1215, delta: 15, policyVersion: "t", reasons: {}, createdAt: daysAgo(3) } });
    const { data } = (await get("/analytics/activity?days=30")).body;
    expect(data.days).toEqual([expect.objectContaining({ total: 0, ratingDelta: 15 })]); expect(data.summary).toMatchObject({ activeDays: 0, ratingChange: 15 });
    for (const q of ["days=3", "days=9999", "tz=2000", "days=abc"]) expect((await get(`/analytics/activity?${q}`)).status, q).toBe(400);
  });
});

describe("skill matrix", () => {
  it("shows tried, solved and available per topic and difficulty, and never exposes other users' attempts", async () => {
    const { user, get } = await signIn(); const other = await signIn();
    const q = slugs.find((s) => s.difficulty === "EASY")!;
    await submit(user.id, q.slug, "ACCEPTED", daysAgo(1)); await submit(other.user.id, q.slug, "WRONG_ANSWER", daysAgo(1));
    const { data } = (await get("/analytics/skills")).body;
    expect(data.difficulties).toEqual(["EASY", "MEDIUM", "HARD"]); expect(data.topics.length).toBeGreaterThan(3);
    const total = (key: "attempted" | "solved" | "available") => data.topics.reduce((n: number, t: { cells: Record<string, Record<string, number>> }) => n + Object.values(t.cells).reduce((m, c) => m + c[key]!, 0), 0);
    expect(total("attempted")).toBe(1); expect(total("solved")).toBe(1); expect(total("available")).toBeGreaterThanOrEqual(10);
    expect(data.topics[0]).toMatchObject({ attempted: 1, solved: 1 }); expect(data.topics[0].lastAttemptAt).toBeTruthy();
    expect((await other.get("/analytics/skills")).body.data.topics[0]).toMatchObject({ attempted: 1, solved: 0 });
  });
});

describe("recently solved", () => {
  it("lists each question once, newest first, by the day it was first solved, with its title and difficulty", async () => {
    const { user } = await signIn();
    const [a, b, c] = slugs;
    await submit(user.id, a!.slug, "WRONG_ANSWER", daysAgo(9)); await submit(user.id, a!.slug, "ACCEPTED", daysAgo(8)); await submit(user.id, a!.slug, "ACCEPTED", daysAgo(1));
    await submit(user.id, b!.slug, "ACCEPTED", daysAgo(3)); await submit(user.id, c!.slug, "WRONG_ANSWER", daysAgo(2));
    const rows = await recentSolved(iso.prisma, user.id, 10);
    expect(rows.map((r) => r.slug)).toEqual([b!.slug, a!.slug]);             // c never solved; a counts once, from day 8
    expect(rows[1]!.solvedAt.slice(0, 10)).toBe(daysAgo(8).toISOString().slice(0, 10));
    expect(rows[0]).toMatchObject({ title: expect.any(String), difficulty: expect.any(String) });
    expect(await recentSolved(iso.prisma, user.id, 1)).toHaveLength(1);
  });
});
