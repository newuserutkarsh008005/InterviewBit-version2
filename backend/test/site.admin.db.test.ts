// The administrator's site analytics API over HTTP: access control, then real numbers from stored events, rollups and API metrics.
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { runMaintenance } from "../src/modules/site/maintenance.js";
import { isolatedDatabase } from "./helpers/isolated.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
let iso: Awaited<ReturnType<typeof isolatedDatabase>>;
let env: ReturnType<typeof loadEnvironment>;
beforeAll(async () => { iso = await isolatedDatabase(url); env = loadEnvironment({ NODE_ENV: "test", DATABASE_URL: iso.url, JWT_ACCESS_SECRET: "a", CSRF_SECRET: "c", COOKIE_SECURE: "false", LOG_LEVEL: "silent", RATE_LIMIT_MAX_REQUESTS: "100000" }); }, 120_000);
afterAll(() => iso.drop());
const app = () => createApp(iso.prisma, env);
async function signIn(role: "ADMIN" | "CANDIDATE") {
  const user = await iso.prisma.user.create({ data: { authSubject: `s|${randomUUID()}`, role, email: `${randomUUID().slice(0, 8)}@example.test` } });
  const session = await new AuthService(iso.prisma, env).createSession(user, {});
  return { user, get: (p: string) => request(app()).get(`/api/v1${p}`).set("cookie", `access_token=${session.accessToken}`) };
}
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);

describe("access", () => {
  const paths = ["overview", "timeseries", "pages", "apps", "referrers", "geo", "devices", "realtime", "funnels", "retention", "performance", "performance/api", "errors", "errors/abcdef0123456789", "storage"].map((p) => `site/${p}`).concat(`users/${randomUUID()}/journey`);
  it("refuses the signed-out and candidates on every route", async () => {
    const candidate = await signIn("CANDIDATE");
    for (const p of paths) {
      expect((await request(app()).get(`/api/v1/admin/${p}`)).status, p).toBe(401);
      expect((await candidate.get(`/admin/${p}`)).status, p).toBe(403);
    }
  });
});

describe("with data", () => {
  let admin: Awaited<ReturnType<typeof signIn>>; let member: Awaited<ReturnType<typeof signIn>>;
  beforeAll(async () => {
    admin = await signIn("ADMIN"); member = await signIn("CANDIDATE");
    const p = iso.prisma;
    const e = (ts: Date, type: string, extra: object = {}) => ({ ts, type, ...extra });
    const A = randomUUID(), B = randomUUID(), sa = randomUUID(), sb = randomUUID();
    await p.siteEvent.createMany({ data: [
      e(ago(60), "pageview", { visitorId: A, sessionId: sa, route: "/home", country: "IN", device: "desktop", browser: "Chrome", os: "macOS", referrerHost: "google.com" }),
      e(ago(59), "pageleave", { visitorId: A, sessionId: sa, route: "/home", durationMs: 30_000 }),
      e(ago(58), "pageview", { visitorId: A, sessionId: sa, route: "/practice", country: "IN", device: "desktop", browser: "Chrome", os: "macOS" }),
      e(ago(57), "feature", { visitorId: A, sessionId: sa, name: "signup", userId: member.user.id }),
      e(ago(56), "feature", { visitorId: A, sessionId: sa, name: "first_submission", userId: member.user.id }),
      e(ago(55), "app_open", { visitorId: A, sessionId: sa, app: "code-studio" }),
      e(ago(30), "pageview", { visitorId: B, sessionId: sb, route: "/home", country: "US", device: "mobile", browser: "Safari", os: "iOS" }),
      e(ago(2), "pageview", { visitorId: B, sessionId: sb, route: "/home", country: "US", device: "mobile", browser: "Safari", os: "iOS" }),
      ...[1000, 2000, 3000, 4500].map((value, i) => e(ago(20 + i), "vital", { route: "/home", metric: "LCP", value })),
      e(ago(10), "error", { route: "/home", payload: { hash: "0123456789abcdef" } })
    ] });
    await p.clientErrorGroup.create({ data: { hash: "0123456789abcdef", message: "Boom", route: "/home", firstSeen: ago(10), lastSeen: ago(10), count: 1, samples: [] } });
    const minute = new Date(Math.floor(Date.now() / 60_000) * 60_000);
    await p.apiMetricMinute.create({ data: { minute, method: "GET", route: "/api/v1/questions", count: 10, errors: 1, sumMs: 900, buckets: [0, 0, 2, 4, 2, 1, 1, 0, 0, 0, 0] } });
    await p.aiCallLog.createMany({ data: [{ feature: "voice", model: "m", ok: true, durationMs: 800 }, { feature: "voice", model: "m", ok: false, errorCode: "TIMEOUT", durationMs: 9000 }] });
  });

  const sum = (points: Array<{ value: number }>) => points.reduce((n, p) => n + p.value, 0);
  it("overview gives each number with the previous period beside it", async () => {
    const { data } = (await admin.get("/admin/site/overview?range=24h")).body;
    expect(data.source).toBe("raw");
    expect(data.pageViews).toEqual({ value: 4, previous: 0 }); expect(data.visitors).toEqual({ value: 2, previous: 0 }); expect(data.sessions.value).toBe(2);
    expect(data.pagesPerSession.value).toBe(2); expect(data).toMatchObject({ newVisitors: 2, returningVisitors: 0 });
    expect(Object.keys(data)).toEqual(expect.arrayContaining(["avgDurationSec", "bounceRate"]));
  });

  it("time series is zero-filled, takes every metric the console offers and matches the overview", async () => {
    const { body } = await admin.get("/admin/site/timeseries?range=24h&metric=pageViews");
    expect(body.data.interval).toBe("hour"); expect(body.data.points.length).toBeGreaterThanOrEqual(24); expect(sum(body.data.points)).toBe(4);
    expect(sum((await admin.get("/admin/site/timeseries?range=7d&metric=visitors")).body.data.points)).toBeGreaterThanOrEqual(2);
    for (const metric of ["sessions", "signups", "submissions", "interviews", "errors"]) expect((await admin.get(`/admin/site/timeseries?range=7d&metric=${metric}`)).status, metric).toBe(200);
    expect(sum((await admin.get("/admin/site/timeseries?range=7d&metric=errors")).body.data.points)).toBe(1);
    // sign-ups come from real accounts, so they are counted even for people who opted out of analytics
    expect(sum((await admin.get("/admin/site/timeseries?range=7d&metric=signups")).body.data.points)).toBeGreaterThanOrEqual(2);
    const long = await admin.get("/admin/site/timeseries?range=1y&metric=errors");
    expect(long.status).toBe(200); expect(long.body.data.clamped).toBe(true);
    expect((await admin.get("/admin/site/timeseries?range=nope")).status).toBe(400);
  });

  it("accepts a custom date range and rejects a backwards or oversized one", async () => {
    const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
    expect((await admin.get(`/admin/site/overview?range=${day(2)}..${day(0)}`)).body.data.pageViews.value).toBe(4);
    expect((await admin.get(`/admin/site/overview?range=${day(0)}..${day(2)}`)).body.error.code).toBe("INVALID_RANGE");
    expect((await admin.get(`/admin/site/overview?range=2020-01-01..${day(0)}`)).body.error.code).toBe("INVALID_RANGE");
    expect((await admin.get(`/admin/site/overview?range=${day(5)}..${day(4)}`)).body.data.pageViews.value).toBe(0);
  });

  it("returns tables as plain lists with the columns the console shows", async () => {
    const pages = (await admin.get("/admin/site/pages?range=7d")).body.data;
    expect(pages[0]).toMatchObject({ route: "/home", views: 3, visitors: 2, avgDurationSec: 30, entryRate: expect.any(Number), exitRate: expect.any(Number) });
    expect((await admin.get("/admin/site/apps?range=7d")).body.data[0]).toMatchObject({ app: "code-studio", opens: 1 });
    expect((await admin.get("/admin/site/referrers")).body.data[0]).toMatchObject({ host: "(direct)" });
    expect((await admin.get("/admin/site/geo")).body.data.map((i: { country: string }) => i.country).sort()).toEqual(["IN", "US"]);
    const devices = (await admin.get("/admin/site/devices")).body.data;
    expect(devices.filter((d: { kind: string }) => d.kind === "Device").map((d: { name: string }) => d.name).sort()).toEqual(["desktop", "mobile"]);
    expect(devices.some((d: { kind: string }) => d.kind === "Browser")).toBe(true);
  });

  it("raw-only views use the retained events whatever range is asked for", async () => {
    expect((await admin.get("/admin/site/geo?range=1y")).body.data.length).toBe(2);
  });

  it("realtime shows the last five minutes only", async () => {
    const { data } = (await admin.get("/admin/site/realtime")).body;
    expect(data.active).toBe(1); expect(data.pages[0]).toMatchObject({ route: "/home", visitors: 1 });
  });

  it("funnels list their steps, counting a visitor only if the steps happened in order", async () => {
    const funnels = (await admin.get("/admin/site/funnels")).body.data;
    const signup = funnels.find((f: { key: string }) => f.key === "signup");
    expect(signup.steps.map((s: { count: number }) => s.count)).toEqual([2, 1, 1]); expect(signup.steps[1].label).toBe("Signed up");
  });

  it("retention groups visitors into weekly cohorts", async () => {
    const cohorts = (await admin.get("/admin/site/retention")).body.data;
    expect(cohorts.reduce((n: number, c: { size: number }) => n + c.size, 0)).toBe(2);
    expect(cohorts[0]).toMatchObject({ week: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), retained: expect.any(Array) }); expect(cohorts[0].retained[0]).toBe(cohorts[0].size);
  });

  it("performance rates web vitals by page, and API latency gives percentiles", async () => {
    const rows = (await admin.get("/admin/site/performance?range=7d")).body.data;
    const lcp = rows.find((r: { metric: string; route: string }) => r.metric === "LCP" && r.route === "/home");
    expect(lcp).toMatchObject({ samples: 4, rating: "needs-improvement" }); expect(lcp.p75).toBeGreaterThan(2500);
    const api = (await admin.get("/admin/site/performance/api?range=24h")).body.data;
    expect(api[0]).toMatchObject({ route: "/api/v1/questions", method: "GET", count: 10, errorRate: 0.1 });
    expect(api[0].p95).toBeGreaterThanOrEqual(api[0].p50);
  });

  it("lists error groups for the range and shows one with its samples", async () => {
    expect((await admin.get("/admin/site/errors?range=7d")).body.data[0]).toMatchObject({ hash: "0123456789abcdef", message: "Boom", count: 1 });
    expect((await admin.get("/admin/site/errors/0123456789abcdef")).body.data).toMatchObject({ message: "Boom", samples: [] });
    expect((await admin.get("/admin/site/errors/not-a-hash")).status).toBe(404);
  });

  it("shows one user's journey as a list, and only theirs", async () => {
    const steps = (await admin.get(`/admin/users/${member.user.id}/journey`)).body.data;
    expect(steps.map((e: { name: string }) => e.name).sort()).toEqual(["first_submission", "signup"]);
    expect(steps[0]).toHaveProperty("at");
    expect((await admin.get("/admin/users/not-a-uuid/journey")).status).toBe(404);
  });

  it("reads long ranges from the rollups, and agrees with the raw numbers", async () => {
    await iso.prisma.siteEvent.updateMany({ data: { ts: new Date(Date.now() - 3 * 86_400_000 - 3_600_000) } });
    await runMaintenance(iso.prisma);
    const raw = (await admin.get("/admin/site/overview?range=7d")).body.data;
    const rolled = (await admin.get("/admin/site/overview?range=90d")).body.data;
    expect(raw.source).toBe("raw"); expect(rolled.source).toBe("rollup");
    expect(rolled.pageViews.value).toBe(raw.pageViews.value);
    expect((await admin.get("/admin/site/pages?range=90d")).body.data[0]).toMatchObject({ route: "/home", views: 3 });
    expect((await admin.get("/admin/site/performance?range=90d")).body.data.find((r: { metric: string }) => r.metric === "LCP").samples).toBe(4);
    expect(sum((await admin.get("/admin/site/timeseries?range=90d&metric=pageViews")).body.data.points)).toBe(4);
  });

  it("reports storage", async () => {
    const { data } = (await admin.get("/admin/site/storage")).body;
    expect(data.tables.length).toBeGreaterThan(3); expect(data.retention.rawEventDays).toBe(30);
  });
});
