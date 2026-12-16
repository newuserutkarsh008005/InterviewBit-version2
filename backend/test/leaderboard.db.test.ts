// Leaderboard, its privacy preference and the read-only admin views (Phase 6) over HTTP with real authentication and a real PostgreSQL.
// The AI provider is a scripted fake. Runs only against TEST_DATABASE_URL, which must be local.
import { seedBank } from "./helpers/bank.js";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi, beforeAll } from "vitest";
import { createApp } from "../src/app.js";
import { createPrismaClient } from "../src/config/database.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { tierFor } from "../src/modules/intelligence/rating/engine.js";

const fake = vi.hoisted(() => ({ provider: null as any }));
vi.mock("../src/modules/ai/gemini.provider.js", async (original) => ({ ...(await original<object>()), createAiProvider: () => fake.provider }));

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("TEST_DATABASE_URL must be a local database");
const base = {
  NODE_ENV: "test", DATABASE_URL: url, JWT_ACCESS_SECRET: "test-access", CSRF_SECRET: "test-csrf", COOKIE_SECURE: "false",
  EXECUTION_PROVIDER: "disabled", RATE_LIMIT_MAX_REQUESTS: "100000", LOG_LEVEL: "silent",
  AI_PROVIDER: "gemini", AI_API_KEY: "test-key-not-real", AI_BASE_URL: "https://generativelanguage.googleapis.com/some/path?key=nope"
};
const env = loadEnvironment(base);
const prisma = createPrismaClient(url);
beforeAll(() => seedBank(prisma), 120_000);

async function signIn(options: { rating?: number; rated?: number; name?: string; email?: string; role?: "ADMIN" | "CANDIDATE"; status?: string; appEnv?: typeof env } = {}) {
  const appEnv = options.appEnv ?? env;
  const user = await prisma.user.create({ data: { authSubject: `s6|${randomUUID()}`, rating: options.rating ?? 1200, name: options.name, email: options.email, role: options.role ?? "CANDIDATE", status: options.status ?? "ACTIVE" } });
  for (let i = 0; i < (options.rated ?? 0); i++) {
    await prisma.userRatingHistory.create({ data: { userId: user.id, sourceType: "PRACTICE_QUESTION", sourceKey: `k${i}`, questionSlug: `seed-${i}`, ratingBefore: 1200, ratingAfter: options.rating ?? 1200, delta: (options.rating ?? 1200) - 1200, policyVersion: "rating-v1.0", reasons: {} } });
  }
  const session = await new AuthService(prisma, appEnv).createSession(user, {});
  const csrf = (await request(createApp(prisma, appEnv)).get("/api/v1/auth/csrf")).body.data.csrfToken;
  const cookie = `access_token=${session.accessToken}; csrf_token=${csrf}`;
  const get = (path: string) => request(createApp(prisma, appEnv)).get(`/api/v1${path}`).set("cookie", cookie);
  const send = (method: "post" | "patch", path: string, body: object = {}) => request(createApp(prisma, appEnv))[method](`/api/v1${path}`).set("cookie", cookie).set("x-csrf-token", csrf).send(body);
  const noCsrf = (method: "post" | "patch", path: string, body: object = {}) => request(createApp(prisma, appEnv))[method](`/api/v1${path}`).set("cookie", cookie).send(body);
  return { user, get, post: (p: string, b?: object) => send("post", p, b), patch: (p: string, b?: object) => send("patch", p, b), noCsrf };
}
type Client = Awaited<ReturnType<typeof signIn>>;
const optIn = (c: Client, leaderboardName?: string) => c.patch("/users/me/leaderboard-preference", { visible: true, ...(leaderboardName ? { leaderboardName } : {}) });

beforeEach(async () => { await prisma.leaderboardPreference.deleteMany(); await prisma.userRatingHistory.deleteMany(); // everyone with rated activity is listed by default, so earlier tests' people must not leak in
   fake.provider = { name: "gemini", model: "test-model", generate: async () => ({ text: "{}", inputTokens: null, outputTokens: null }) }; });
afterAll(() => prisma.$disconnect());

describe("preference", () => {
  it("starts listed and anonymous, and needs a session and a CSRF token to change", async () => {
    const c = await signIn({ name: "Real Person", email: "real.person@example.com" });
    const first = (await c.get("/users/me/leaderboard-preference")).body.data;
    expect(first).toMatchObject({ visible: true, leaderboardName: null, anonymous: true, listedNow: false }); // listed by default; not yet shown because there is no rated activity
    expect(first.shownAs).toMatch(/^Candidate-[0-9a-f]{6}$/);
    expect(JSON.stringify(first)).not.toMatch(/Real Person|real\.person/);
    expect((await request(createApp(prisma, env)).get("/api/v1/users/me/leaderboard-preference")).status).toBe(401);
    expect((await c.noCsrf("patch", "/users/me/leaderboard-preference", { visible: true })).status).toBe(403);
    expect((await request(createApp(prisma, env)).patch("/api/v1/users/me/leaderboard-preference").send({ visible: true })).status).toBe(401);
    expect(await prisma.leaderboardPreference.count({ where: { userId: c.user.id } })).toBe(0);
  }, 60_000);

  it("validates the body strictly and the name carefully", async () => {
    const c = await signIn();
    const patch = (body: object) => c.patch("/users/me/leaderboard-preference", body);
    expect((await patch({})).status).toBe(400);
    expect((await patch({ visible: "yes" })).status).toBe(400);
    expect((await patch({ visible: true, userId: randomUUID() })).status).toBe(400); // cannot name another user or set unknown fields
    expect((await patch({ visible: true, rating: 3000 })).status).toBe(400);
    for (const bad of ["ab", "Admin", "Candidate-123abc", "me@example.com", "<b>x</b>"]) {
      const response = await patch({ leaderboardName: bad });
      expect([response.status, response.body.error.code], bad).toEqual([400, "INVALID_LEADERBOARD_NAME"]);
    }
    expect(await prisma.leaderboardPreference.count({ where: { userId: c.user.id } })).toBe(0);
    const ok = await patch({ visible: true, leaderboardName: "  Ada   L  " });
    expect(ok.body.data).toMatchObject({ visible: true, leaderboardName: "Ada L", shownAs: "Ada L", anonymous: false });
    // Clearing the name goes back to the anonymous one without changing visibility.
    const cleared = await patch({ leaderboardName: null });
    expect(cleared.body.data).toMatchObject({ visible: true, leaderboardName: null, anonymous: true });
  }, 60_000);

  it("keeps names unique across case and separators, lets you keep your own, and settles a race", async () => {
    const a = await signIn(); const b = await signIn();
    expect((await optIn(a, "Ada_L")).status).toBe(200);
    for (const clash of ["ada l", "ADA-L", "Ada.L"]) {
      const response = await b.patch("/users/me/leaderboard-preference", { leaderboardName: clash });
      expect([response.status, response.body.error.code], clash).toEqual([409, "LEADERBOARD_NAME_TAKEN"]);
    }
    expect((await a.patch("/users/me/leaderboard-preference", { leaderboardName: "ADA_L" })).status).toBe(200); // same person, new capitalisation

    const c = await signIn(); const d = await signIn();
    const race = await Promise.all([c, d].map((who) => who.patch("/users/me/leaderboard-preference", { visible: true, leaderboardName: "Racer One" })));
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.leaderboardPreference.count({ where: { leaderboardNameKey: "racerone" } })).toBe(1);
  }, 60_000);
});

describe("the ranking", () => {
  it("lists active, rated users who have not hidden themselves, ranked by rating with ties sharing a rank", async () => {
    const [first, second, third, fourth] = [await signIn({ rating: 1500, rated: 1 }), await signIn({ rating: 1400, rated: 2 }), await signIn({ rating: 1400, rated: 1 }), await signIn({ rating: 1300, rated: 1 })];
    const hidden = await signIn({ rating: 2000, rated: 3 });         // hides themselves
    const unrated = await signIn({ rating: 1900, rated: 0 });        // opted in, no rated activity
    const inactive = await signIn({ rating: 1800, rated: 1 });
    const optedOut = await signIn({ rating: 1700, rated: 1 });
    for (const [who, name] of [[first, "First"], [second, "Second"], [third, "Third"], [fourth, "Fourth"], [unrated, "Unrated"], [inactive, "Inactive"], [optedOut, "Gone"]] as const) expect((await optIn(who, name)).status).toBe(200);
    await optedOut.patch("/users/me/leaderboard-preference", { visible: false }); // takes effect at once
    await hidden.patch("/users/me/leaderboard-preference", { visible: false });
    await prisma.user.update({ where: { id: inactive.user.id }, data: { status: "SUSPENDED" } }); // suspended after opting in

    const response = await first.get("/leaderboard");
    expect(response.status).toBe(200);
    const items = response.body.data.items;
    // Equal ratings share a rank (1, 2, 2, 4); their order within a rank is stable but not meaningful.
    expect(items.map((i: any) => [i.name, i.rank, i.rating]).sort((x: any, y: any) => x[1] - y[1] || x[0].localeCompare(y[0])))
      .toEqual([["First", 1, 1500], ["Second", 2, 1400], ["Third", 2, 1400], ["Fourth", 4, 1300]]);
    expect(items.map((i: any) => i.rank)).toEqual([1, 2, 2, 4]);
    expect(response.body.data.total).toBe(4);
    expect(items.find((i: any) => i.name === "First").isYou).toBe(true);
    expect(items.filter((i: any) => i.isYou)).toHaveLength(1);
    expect(items[0]).toMatchObject({ tier: tierFor(1500).name });
    expect(JSON.stringify(response.body)).not.toContain(hidden.user.id);
  }, 120_000);

  it("shows the candidate's own name, never their email, picture, bio or sign-in id", async () => {
    const c = await signIn({ rating: 1250, rated: 1, name: "Real Person", email: "real.person@example.com" });
    await prisma.user.update({ where: { id: c.user.id }, data: { avatarUrl: "https://example.com/me.png", bio: "my private bio" } });
    const response = await c.get("/leaderboard");
    const body = JSON.stringify(response.body);
    expect(body).not.toMatch(/real\.person|example\.com|private bio|me\.png|authSubject|email/i);
    const item = response.body.data.items[0];
    expect(Object.keys(item).sort()).toEqual(["isYou", "league", "name", "rank", "rating", "tier", "userId"]);
    expect(item).toMatchObject({ name: "Real Person", userId: c.user.id });
    expect((await c.get("/leaderboard/me")).body.data.shownAs).toBe("Real Person");
  }, 60_000);

  it("opens the profile of a listed candidate, and 404s for anyone not listed", async () => {
    const viewer = await signIn({ rating: 1400, rated: 1, name: "Viewer" });
    const star = await signIn({ rating: 1600, rated: 2, name: "Star Coder", email: "star@example.com" });
    await prisma.user.update({ where: { id: star.user.id }, data: { bio: "I like graphs", avatarUrl: "https://example.com/s.png" } });
    const hidden = await signIn({ rating: 1700, rated: 1, name: "Hidden One" }); await hidden.patch("/users/me/leaderboard-preference", { visible: false });
    const unrated = await signIn({ rating: 1800, rated: 0, name: "Newbie" });
    const profile = await viewer.get(`/leaderboard/users/${star.user.id}`);
    expect(profile.status).toBe(200);
    expect(profile.body.data).toMatchObject({ name: "Star Coder", rank: 1, outOf: 2, rating: 1600, isYou: false, bio: "I like graphs" });
    expect(profile.body.data.league.key).toBe("gold");
    expect(profile.body.data.activity).toMatchObject({ tz: 0, days: expect.any(Array), summary: expect.objectContaining({ activeDays: expect.any(Number) }) });
    expect(profile.body.data.recentSolved).toEqual([]);   // nothing solved in this fixture
    expect((await viewer.get(`/leaderboard/users/${star.user.id}?tz=330`)).body.data.activity.tz).toBe(330);
    expect((await viewer.get(`/leaderboard/users/${star.user.id}?tz=9999`)).status).toBe(400);
    expect(JSON.stringify(profile.body)).not.toMatch(/star@example|s\.png|authSubject/);
    expect((await star.get(`/leaderboard/users/${star.user.id}`)).body.data.isYou).toBe(true);
    for (const id of [hidden.user.id, unrated.user.id, randomUUID()]) expect((await viewer.get(`/leaderboard/users/${id}`)).status).toBe(404);
    expect((await viewer.get("/leaderboard/users/not-an-id")).status).toBe(400);
    expect((await request(createApp(prisma, env)).get(`/api/v1/leaderboard/users/${star.user.id}`)).status).toBe(401);
  }, 60_000);

  it("is limited to signed-in users, paged, and capped at 50 per page", async () => {
    const c = await signIn({ rating: 1200, rated: 1 });
    await optIn(c, "Solo");
    expect((await request(createApp(prisma, env)).get("/api/v1/leaderboard")).status).toBe(401);
    expect((await request(createApp(prisma, env)).get("/api/v1/leaderboard/me")).status).toBe(401);
    expect((await c.get("/leaderboard?limit=51")).status).toBe(400);
    expect((await c.get("/leaderboard?page=0")).status).toBe(400);
    expect((await c.get("/leaderboard?unknown=1")).status).toBe(400);
    const empty = await c.get("/leaderboard?page=5&limit=10");
    expect(empty.body.data).toMatchObject({ items: [], total: 1, page: 5, limit: 10 });
  }, 60_000);

  it("honours a stricter minimum of rated activities", async () => {
    const strict = loadEnvironment({ ...base, LEADERBOARD_MIN_RATED_ACTIVITIES: "3" });
    const few = await signIn({ rating: 1500, rated: 2, appEnv: strict }); const enough = await signIn({ rating: 1400, rated: 3, appEnv: strict });
    await optIn(few, "Few"); await optIn(enough, "Enough");
    const names = (await enough.get("/leaderboard")).body.data.items.map((i: any) => i.name);
    expect(names).toEqual(["Enough"]);
    expect((await few.get("/leaderboard/me")).body.data).toMatchObject({ rank: null, eligible: false, notListedBecause: "You need at least 3 rated activities", ratedActivities: 2 });
  }, 60_000);
});

describe("my place", () => {
  it("explains why I am not listed, and gives my rank once I am", async () => {
    const top = await signIn({ rating: 1600, rated: 1 }); const me = await signIn({ rating: 1300, rated: 1 });
    await optIn(top, "Top One");
    // Listed by default: no sign-up step, an anonymous name until one is chosen.
    const before = (await me.get("/leaderboard/me")).body.data;
    expect(before).toMatchObject({ rank: 2, outOf: 2, visible: true, eligible: true, notListedBecause: null, rating: 1300 });
    expect(before.shownAs).toMatch(/^Candidate-[0-9a-f]{6}$/); expect(before.tier).toMatchObject({ name: tierFor(1300).name });
    await optIn(me, "Me Too");
    expect((await me.get("/leaderboard/me")).body.data).toMatchObject({ rank: 2, outOf: 2, eligible: true, shownAs: "Me Too", notListedBecause: null });
    await me.patch("/users/me/leaderboard-preference", { visible: false });
    expect((await me.get("/leaderboard/me")).body.data).toMatchObject({ rank: null, outOf: null, visible: false, notListedBecause: "You chose to hide yourself from the leaderboard" });
    await me.patch("/users/me/leaderboard-preference", { visible: true });
    expect((await me.get("/leaderboard/me")).body.data).toMatchObject({ rank: 2, outOf: 2, visible: true });
    await me.patch("/users/me/leaderboard-preference", { visible: false });
    // Hiding myself changes nothing for anyone else's rank.
    expect((await top.get("/leaderboard/me")).body.data).toMatchObject({ rank: 1, outOf: 1 });
  }, 120_000);
});

describe("the missing table and the account export", () => {
  it("answers 503 FEATURE_UNAVAILABLE for every leaderboard route before the table exists", async () => {
    const c = await signIn({ rating: 1200, rated: 1 });
    await prisma.$executeRawUnsafe('ALTER TABLE "LeaderboardPreference" RENAME TO "LeaderboardPreference_hidden"');
    try {
      for (const response of [await c.get("/leaderboard"), await c.get("/leaderboard/me"), await c.get("/users/me/leaderboard-preference"), await c.patch("/users/me/leaderboard-preference", { visible: true })]) {
        expect([response.status, response.body.error.code]).toEqual([503, "FEATURE_UNAVAILABLE"]);
      }
      expect((await c.get("/users/me/export")).status).toBe(200); // the export still works without it
    } finally { await prisma.$executeRawUnsafe('ALTER TABLE "LeaderboardPreference_hidden" RENAME TO "LeaderboardPreference"'); }
  }, 60_000);

  it("includes my preference in the export and nobody else's", async () => {
    const c = await signIn({ rating: 1200, rated: 1 }); const other = await signIn();
    await optIn(c, "Exported");
    expect((await c.get("/users/me/export")).body.data.leaderboardPreference).toMatchObject({ visible: true, leaderboardName: "Exported" });
    expect((await other.get("/users/me/export")).body.data.leaderboardPreference).toBeNull();
  }, 60_000);
});

describe("administration", () => {
  const evaluationFor = async (userId: string, status: "FAILED" | "COMPLETED" | "PENDING", extra: object = {}) => {
    const interview = await prisma.interview.create({ data: { userId, mode: "ADAPTIVE", status: "COMPLETED" } });
    return prisma.aiEvaluation.create({ data: { kind: "INTERVIEW", userId, interviewId: interview.id, evaluationVersion: "ai-interview-v1.0", promptVersion: "ai-prompt-v1.0", status, ...extra } });
  };

  it("is for administrators only: everyone else is refused, and anonymous callers are not signed in", async () => {
    const candidate = await signIn(); const admin = await signIn({ role: "ADMIN" });
    const row = await evaluationFor(candidate.user.id, "FAILED", { failureCode: "PROVIDER_UNAVAILABLE" });
    for (const path of ["/admin/stress/config", "/admin/ai/config", `/admin/evaluations/${row.id}`]) {
      expect((await candidate.get(path)).status, path).toBe(403);
      expect((await request(createApp(prisma, env)).get(`/api/v1${path}`)).status, path).toBe(401);
      expect((await admin.get(path)).status, path).toBe(200);
    }
    expect((await candidate.post(`/admin/evaluations/${row.id}/retry`)).status).toBe(403);
    expect((await admin.noCsrf("post", `/admin/evaluations/${row.id}/retry`)).status).toBe(403);
    expect((await prisma.aiEvaluation.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("FAILED");
  }, 60_000);

  it("shows the effective Stress settings, read-only", async () => {
    const admin = await signIn({ role: "ADMIN" });
    const data = (await admin.get("/admin/stress/config")).body.data;
    expect(data.readOnly).toBe(true);
    expect(data.versions).toMatchObject({ scoring: "stress-v2.0", focus: "focus-v1.0", metrics: "stress-v1.1" });
    expect(data.stages).toHaveLength(3);
    expect(data.skipLimit).toBe(3);
    expect(data.changeProcess).toMatch(/redeploy/);
    expect((await admin.patch("/admin/stress/config", { skipLimit: 99 })).status).toBe(404); // there is no way to change a setting
  }, 60_000);

  it("shows the AI settings and usage without any secret", async () => {
    const admin = await signIn({ role: "ADMIN" }); const c = await signIn();
    await evaluationFor(c.user.id, "COMPLETED", { result: { secretLooking: "text" } });
    const response = await admin.get("/admin/ai/config");
    const data = response.body.data;
    expect(data.provider).toMatchObject({ name: "gemini", apiKeyConfigured: true, available: true, host: "generativelanguage.googleapis.com" });
    expect(data.budget).toMatchObject({ perUserPerDay: 5, globalPerDay: 100 });
    expect(data.usage.last24Hours.requested).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(response.body)).not.toMatch(/test-key-not-real|key=nope|some\/path|secretLooking/);
  }, 60_000);

  it("inspects an evaluation's bookkeeping but never the candidate's work or the AI's text", async () => {
    const admin = await signIn({ role: "ADMIN" }); const c = await signIn();
    const row = await evaluationFor(c.user.id, "COMPLETED", { result: { overallAssessment: "private words" }, inputTokens: 10, outputTokens: 5 });
    const data = (await admin.get(`/admin/evaluations/${row.id}`)).body.data;
    expect(data).toMatchObject({ id: row.id, status: "COMPLETED", userId: c.user.id, resultStored: true, inputTokens: 10, outputTokens: 5, evaluationVersion: "ai-interview-v1.0" });
    expect(JSON.stringify(data)).not.toMatch(/private words|sourceCode/);
    expect((await admin.get(`/admin/evaluations/${randomUUID()}`)).status).toBe(404);
    expect((await admin.get("/admin/evaluations/not-a-uuid")).status).toBe(404);
  }, 60_000);

  it("retries only failed evaluations, without spending the user's retries, and refuses when AI is off", async () => {
    const admin = await signIn({ role: "ADMIN" }); const c = await signIn();
    const failed = await evaluationFor(c.user.id, "FAILED", { failureCode: "PROVIDER_UNAVAILABLE", attempts: 3, manualRetries: 2 });
    const done = await evaluationFor(c.user.id, "COMPLETED");
    expect((await admin.post(`/admin/evaluations/${done.id}/retry`)).body.error.code).toBe("EVALUATION_NOT_FAILED");
    fake.provider = null;
    expect((await admin.post(`/admin/evaluations/${failed.id}/retry`)).body.error.code).toBe("AI_DISABLED");
    fake.provider = { name: "gemini", model: "test-model", generate: async () => ({ text: "{}", inputTokens: null, outputTokens: null }) };
    const retried = await admin.post(`/admin/evaluations/${failed.id}/retry`);
    expect(retried.status).toBe(200);
    expect(retried.body.data).toMatchObject({ status: "PENDING", attempts: 0, failureCode: null, manualRetries: 2 });
    expect((await admin.post(`/admin/evaluations/${failed.id}/retry`)).body.error.code).toBe("EVALUATION_NOT_FAILED"); // already queued
    expect((await admin.post(`/admin/evaluations/${randomUUID()}/retry`)).status).toBe(404);
  }, 60_000);
});
