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
  const paths = ["overview", "timeseries", "pages", "apps", "referrers", "geo", "devices", "realtime", "funnels", "retention", "performance", "performance/api", "errors", "errors/abcdef0123456789", `users/${randomUUID()}/journey`, "storage"];
  it("refuses the signed-out and candidates on every route", async () => {
    const candidate = await signIn("CANDIDATE");
    for (const p of paths) {
      expect((await request(app()).get(`/api/v1/admin/site/${p}`)).status, p).toBe(401);
      expect((await candidate.get(`/admin/site/${p}`)).status, p).toBe(403);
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

  it("overview counts what happened and compares with the period before", async () => {
    const { body } = await admin.get("/admin/site/overview?range=24h");
    expect(body.data.source).toBe("raw");
    expect(body.data.current).toMatchObject({ views: 4, visitors: 2, sessions: 2, newVisitors: 2, pagesPerSession: 2 });
    expect(body.data.previous.views).toBe(0);
    expect(body.data.change.views).toBeNull();
  });

  it("time series is zero-filled and totals match the overview", async () => {
    const { body } = await admin.get("/admin/site/timeseries?range=24h&metric=views");
    expect(body.data.interval).toBe("hour");
    expect(body.data.points.length).toBeGreaterThanOrEqual(24);
    expect(body.data.points.reduce((s: number, p: { value: number }) => s + p.value, 0)).toBe(4);
    expect((await admin.get("/admin/site/timeseries?range=7d&metric=signups")).body.data.points.reduce((s: number, p: { value: number }) => s + p.value, 0)).toBe(1);
    expect((await admin.get("/admin/site/timeseries?range=1y&metric=errors")).status).toBe(400);
    expect((await admin.get("/admin/site/timeseries?range=nope")).status).toBe(400);
  });

  it("ranks pages, apps, referrers, geography and devices", async () => {
    const pages = (await admin.get("/admin/site/pages?range=7d")).body.data.items;
    expect(pages[0]).toMatchObject({ route: "/home", views: 3, visitors: 2, avgTimeSec: 30 });
    expect((await admin.get("/admin/site/apps?range=7d")).body.data.items[0]).toMatchObject({ app: "code-studio", opens: 1 });
    expect((await admin.get("/admin/site/referrers")).body.data.items[0]).toMatchObject({ referrer: "(direct)" });
    expect((await admin.get("/admin/site/geo")).body.data.items.map((i: { country: string }) => i.country).sort()).toEqual(["IN", "US"]);
    const devices = (await admin.get("/admin/site/devices")).body.data;
    expect(devices.devices.map((d: { name: string }) => d.name).sort()).toEqual(["desktop", "mobile"]);
  });

  it("clamps raw-only views and says so", async () => {
    expect((await admin.get("/admin/site/geo?range=1y")).body.data.clamped).toBe(true);
    expect((await admin.get("/admin/site/geo?range=7d")).body.data.clamped).toBe(false);
  });

  it("realtime shows the last five minutes only", async () => {
    const { data } = (await admin.get("/admin/site/realtime")).body;
    expect(data).toMatchObject({ activeVisitors: 1, pageViews: 1 });
    expect(data.topRoutes[0]).toMatchObject({ route: "/home" });
  });

  it("funnel counts a visitor at a step only if the steps happened in order", async () => {
    const f = (await admin.get("/admin/site/funnels")).body.data.funnels.signup;
    expect(f.map((s: { visitors: number }) => s.visitors)).toEqual([2, 1, 1]);
    expect(f[1]).toMatchObject({ fromPrevious: 0.5, fromFirst: 0.5 });
  });

  it("retention groups visitors into weekly cohorts", async () => {
    const { cohorts } = (await admin.get("/admin/site/retention")).body.data;
    expect(cohorts.reduce((s: number, c: { size: number }) => s + c.size, 0)).toBe(2);
    expect(cohorts[0].rate[0]).toBe(1);
  });

  it("performance rates web vitals and API latency gives percentiles", async () => {
    const perf = (await admin.get("/admin/site/performance?range=7d")).body.data;
    const lcp = perf.site.find((s: { metric: string }) => s.metric === "LCP");
    expect(lcp).toMatchObject({ samples: 4 }); expect(lcp.p75).toBeGreaterThan(2500); expect(lcp.rating).toBe("needs-improvement");
    const api = (await admin.get("/admin/site/performance/api?range=24h")).body.data;
    expect(api.items[0]).toMatchObject({ route: "/api/v1/questions", count: 10, errorRate: 0.1, avgMs: 90 });
    expect(api.items[0].p95).toBeGreaterThanOrEqual(api.items[0].p50);
    expect(api.ai[0]).toMatchObject({ feature: "voice", calls: 2, failures: 1 });
  });

  it("lists error groups and shows one", async () => {
    expect((await admin.get("/admin/site/errors")).body.data.items[0]).toMatchObject({ message: "Boom", count: 1 });
    expect((await admin.get("/admin/site/errors/0123456789abcdef")).body.data).toMatchObject({ message: "Boom" });
    expect((await admin.get("/admin/site/errors/not-a-hash")).status).toBe(404);
  });

  it("shows one user's journey, and only theirs", async () => {
    const { data } = (await admin.get(`/admin/site/users/${member.user.id}/journey`)).body;
    expect(data.events.map((e: { name: string }) => e.name).sort()).toEqual(["first_submission", "signup"]);
    expect((await admin.get("/admin/site/users/not-a-uuid/journey")).status).toBe(404);
  });

  it("reads long ranges from the rollups, and agrees with the raw numbers", async () => {
    await iso.prisma.siteEvent.updateMany({ data: { ts: new Date(Date.now() - 3 * 86_400_000 - 3_600_000) } });
    await runMaintenance(iso.prisma);
    const raw = (await admin.get("/admin/site/overview?range=7d")).body.data;
    const rolled = (await admin.get("/admin/site/overview?range=90d")).body.data;
    expect(raw.source).toBe("raw"); expect(rolled.source).toBe("rollup");
    expect(rolled.current.views).toBe(raw.current.views);
    expect((await admin.get("/admin/site/pages?range=90d")).body.data.items[0]).toMatchObject({ route: "/home", views: 3 });
    expect((await admin.get("/admin/site/performance?range=90d")).body.data.site.find((s: { metric: string }) => s.metric === "LCP").samples).toBe(4);
  });

  it("reports storage", async () => {
    const { data } = (await admin.get("/admin/site/storage")).body;
    expect(data.tables.length).toBeGreaterThan(3); expect(data.retention.rawEventDays).toBe(30);
  });
});
