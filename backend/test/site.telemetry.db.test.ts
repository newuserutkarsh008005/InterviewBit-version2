// First-party telemetry over HTTP against a private PostgreSQL: what is stored, what never is, validation, opt-outs, sampling, limits.
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { settingsFor } from "../src/modules/admin/settings.js";
import { ApiMetrics } from "../src/modules/site/api-metrics.js";
import { SAMPLE } from "../src/modules/site/ingest.js";
import { isolatedDatabase } from "./helpers/isolated.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
let iso: Awaited<ReturnType<typeof isolatedDatabase>>;
let env: ReturnType<typeof loadEnvironment>;
const settings = () => ({ NODE_ENV: "test", DATABASE_URL: iso.url, JWT_ACCESS_SECRET: "a", CSRF_SECRET: "c", COOKIE_SECURE: "false", LOG_LEVEL: "silent", RATE_LIMIT_MAX_REQUESTS: "100000", CORS_ORIGINS: "https://app.example.test" });
beforeAll(async () => { iso = await isolatedDatabase(url); env = loadEnvironment(settings()); }, 120_000);
afterAll(() => iso.drop());

const app = () => createApp(iso.prisma, env);
const send = (body: unknown, headers: Record<string, string> = {}, type: "json" | "text" = "json") => {
  const req = request(app()).post("/api/v1/telemetry/events").set("user-agent", CHROME).set(headers);
  return type === "json" ? req.send(body as object) : req.set("content-type", "text/plain").send(JSON.stringify(body));
};
const stored = (where: object = {}) => iso.prisma.siteEvent.findMany({ where, orderBy: { id: "asc" } });
const clean = () => iso.prisma.siteEvent.deleteMany();
const visitorId = () => randomUUID();

describe("what is stored", () => {
  it("keeps a page view as a route, a referrer host and a browser family, and nothing that identifies a person", async () => {
    await clean();
    const v = visitorId(), s = randomUUID();
    const res = await send({ visitorId: v, sessionId: s, context: { screen: "desktop", referrerHost: "www.google.com", utm: { utm_source: "news", utm_campaign: "launch" } }, events: [{ type: "page_view", route: `/problems/two-sum?token=abc#frag` }] }, { "x-vercel-ip-country": "in" });
    expect(res.status).toBe(204);
    const [row] = await stored();
    expect(row).toMatchObject({ type: "pageview", route: "/problems/two-sum", referrerHost: "google.com", country: "IN", browser: "Chrome", os: "macOS", device: "desktop", visitorId: v, sessionId: s, payload: { utm: { utm_source: "news", utm_campaign: "launch" } } });
    const text = JSON.stringify(row, (_k, value) => (typeof value === "bigint" ? String(value) : value));
    expect(text).not.toMatch(/token=abc|secret|frag|127\.0\.0\.1|::1|::ffff/);
    expect(Object.keys(row!)).not.toContain("ip");
  });

  it("replaces identifiers in routes, drops unusable ones, and ignores the site's own referrer", async () => {
    await clean();
    await send({ context: { referrerHost: "app.example.test" }, events: [
      { type: "page_view", route: `/contests/${randomUUID()}/room` },
      { type: "page_view", route: "/u/12345678" }, { type: "page_view", route: "/profile/a%40b.com" }, { type: "page_view", route: "no-slash" }, { type: "page_view", route: "/has space" }
    ] });
    expect((await stored()).map((r) => [r.route, r.referrerHost])).toEqual([["/contests/:id/room", null], ["/u/:id", null], ["/profile/:id", null]]);
  });

  it("accepts a text/plain body, which is what navigator.sendBeacon sends without a preflight", async () => {
    await clean();
    expect((await send({ events: [{ type: "page_view", route: "/" }] }, {}, "text")).status).toBe(204);
    expect(await stored()).toHaveLength(1);
  });

  it("records the fixed event kinds with their own fields", async () => {
    await clean();
    const s = randomUUID();
    await send({ visitorId: visitorId(), sessionId: s, events: [
      { type: "pageleave", route: "/practice", durationMs: 4200 }, { type: "app_open", app: "code-studio" }, { type: "app_close", app: "code-studio", durationMs: 90_000 }, { type: "feature", name: "signup" }
    ] });
    expect((await stored()).map((r) => [r.type, r.route ?? r.app ?? r.name, r.durationMs])).toEqual([["pageleave", "/practice", 4200], ["app_open", "code-studio", null], ["app_close", "code-studio", 90_000], ["feature", "signup", null]]);
  });
});

describe("what is never stored", () => {
  it("drops a whole batch that contains anything outside the schema, including text a person typed", async () => {
    await clean();
    const bad: unknown[] = [
      { events: [{ type: "page_view", route: "/", email: "a@b.com" }] },
      { events: [{ type: "page_view", route: "/" }], searchText: "binary tree" },
      { events: [{ type: "feature", name: "my_own_event" }] },
      { events: [{ type: "form", values: { password: "x" } }] },
      { events: [] }, { events: Array.from({ length: 21 }, () => ({ type: "page_view", route: "/" })) },
      { visitorId: "not-a-uuid", events: [{ type: "page_view", route: "/" }] }, "just a string", null
    ];
    for (const body of bad) expect((await send(body)).status, JSON.stringify(body)?.slice(0, 60)).toBe(204);
    expect(await stored()).toHaveLength(0);
  });

  it("refuses a request over 8 KB", async () => {
    await clean();
    const big = { events: [{ type: "error", message: "x".repeat(9000) }] };
    expect((await send(big)).status).toBe(413);
    expect(await stored()).toHaveLength(0);
  });

  it("removes emails and long numbers from error messages and groups repeats", async () => {
    await clean(); await iso.prisma.clientErrorGroup.deleteMany();
    const message = "Failed for jane.doe@example.com order 99887766 at https://x.test/path?token=SECRET";
    for (let i = 0; i < 3; i++) await send({ visitorId: visitorId(), sessionId: randomUUID(), events: [{ type: "error", route: "/checkout", message }] });
    const groups = await iso.prisma.clientErrorGroup.findMany();
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ count: 3, route: "/checkout" });
    expect(groups[0]!.message).not.toMatch(/jane|99887766|SECRET/);
    expect(groups[0]!.message).toContain("[email]");
    expect(JSON.stringify(await stored(), (_k, value) => (typeof value === "bigint" ? String(value) : value))).not.toMatch(/jane|SECRET/);
  });

  it("keeps at most 20 samples per error group", async () => {
    await iso.prisma.clientErrorGroup.deleteMany();
    for (let i = 0; i < 25; i++) await send({ events: [{ type: "error", route: "/x", message: "Same problem" }] });
    const [group] = await iso.prisma.clientErrorGroup.findMany();
    expect(group!.count).toBe(25); expect((group!.samples as unknown[]).length).toBe(20);
  });
});

describe("privacy signals, bots and switches", () => {
  it("counts a Do Not Track or Global Privacy Control visitor without any identifier", async () => {
    for (const header of [{ dnt: "1" }, { "sec-gpc": "1" }] as Array<Record<string, string>>) {
      await clean();
      await send({ visitorId: visitorId(), sessionId: randomUUID(), events: [{ type: "page_view", route: "/" }, { type: "app_open", app: "x" }, { type: "feature", name: "signup" }] }, header);
      const rows = await stored();
      expect(rows.map((r) => r.type)).toEqual(["pageview"]);
      expect(rows[0]).toMatchObject({ visitorId: null, sessionId: null, userId: null });
    }
  });

  it("ignores bots and requests with no user agent", async () => {
    await clean();
    for (const agent of ["Googlebot/2.1", "HeadlessChrome/120", "curl/8.0", "Lighthouse"]) await request(app()).post("/api/v1/telemetry/events").set("user-agent", agent).send({ events: [{ type: "page_view", route: "/" }] });
    await request(app()).post("/api/v1/telemetry/events").set("user-agent", "").send({ events: [{ type: "page_view", route: "/" }] });
    expect(await stored()).toHaveLength(0);
  });

  it("attaches the account only when the access token is valid", async () => {
    await clean();
    const user = await iso.prisma.user.create({ data: { authSubject: `tel|${randomUUID()}` } });
    const session = await new AuthService(iso.prisma, env).createSession(user, {});
    await send({ events: [{ type: "page_view", route: "/a" }] }, { cookie: `access_token=${session.accessToken}` });
    await send({ events: [{ type: "page_view", route: "/b" }] }, { cookie: "access_token=garbage" });
    expect((await stored()).map((r) => [r.route, r.userId])).toEqual([["/a", user.id], ["/b", null]]);
  });

  it("stops collecting when the administrator switches site analytics off, and resumes", async () => {
    await clean();
    await iso.prisma.appSetting.upsert({ where: { key: "site_analytics_enabled" }, create: { key: "site_analytics_enabled", value: false }, update: { value: false } });
    settingsFor(iso.prisma, env).forget();
    expect((await send({ events: [{ type: "page_view", route: "/" }] })).status).toBe(204);
    expect(await stored()).toHaveLength(0);
    await iso.prisma.appSetting.update({ where: { key: "site_analytics_enabled" }, data: { value: true } });
    settingsFor(iso.prisma, env).forget();
    await send({ events: [{ type: "page_view", route: "/" }] });
    expect(await stored()).toHaveLength(1);
  });
});

describe("sampling and limits", () => {
  it("keeps about a quarter of performance events, the same sessions every time", async () => {
    await clean();
    const sessions = Array.from({ length: 200 }, () => randomUUID());
    for (const session of sessions) await send({ visitorId: visitorId(), sessionId: session, events: [{ type: "vital", route: "/", metric: "LCP", value: 1800 }, { type: "api_timing", route: "/api/v1/x", method: "GET", status: 200, durationMs: 40 }] });
    const kept = new Set((await stored({ type: "vital" })).map((r) => r.sessionId));
    expect(SAMPLE.vital).toBe(0.25);
    expect(kept.size).toBeGreaterThan(20); expect(kept.size).toBeLessThan(90);
    const again = sessions.slice(0, 20);
    for (const session of again) await send({ visitorId: visitorId(), sessionId: session, events: [{ type: "vital", route: "/", metric: "CLS", value: 0.05 }] });
    const second = new Set((await stored({ type: "vital", metric: "CLS" })).map((r) => r.sessionId));
    expect([...second].every((id) => kept.has(id!))).toBe(true);
    expect(second.size).toBe(again.filter((id) => kept.has(id)).length);
  });

  it("has its own rate limit that does not use up the general one", async () => {
    const tight = loadEnvironment({ ...settings(), RATE_LIMIT_MAX_REQUESTS: "2" });
    const limited = createApp(iso.prisma, tight);
    const codes: number[] = [];
    for (let i = 0; i < 8; i++) codes.push((await request(limited).post("/api/v1/telemetry/events").set("user-agent", CHROME).send({ events: [{ type: "page_view", route: "/" }] })).status);
    expect(codes.slice(0, 6)).toEqual([204, 204, 204, 204, 204, 204]);
    expect(codes.slice(6)).toEqual([429, 429]);
    expect((await request(limited).get("/api/v1/auth/csrf")).status).toBe(200);
  });
});

describe("server API metrics", () => {
  it("records routes as templates, adds repeated flushes into the same minute, and leaves telemetry and health out", async () => {
    await iso.prisma.apiMetricMinute.deleteMany();
    const application = app();
    const metrics = application.locals.apiMetrics as ApiMetrics;
    await request(application).get("/api/v1/questions/two-sum").set("user-agent", CHROME);
    await request(application).get("/api/v1/questions/binary-search").set("user-agent", CHROME);
    await request(application).get("/health/live");
    await request(application).post("/api/v1/telemetry/events").set("user-agent", CHROME).send({ events: [{ type: "page_view", route: "/" }] });
    await metrics.flush();
    const rows = await iso.prisma.apiMetricMinute.findMany();
    const route = rows.find((r) => r.route === "/api/v1/questions/:slug");
    expect(route).toMatchObject({ method: "GET" });
    expect(route!.count).toBe(2);
    expect(route!.buckets.reduce((a, b) => a + b, 0)).toBe(2);
    expect(rows.some((r) => /telemetry|health/.test(r.route))).toBe(false);
    expect(JSON.stringify(rows)).not.toMatch(/two-sum|binary-search/);
    // the same minute written twice adds up
    metrics.record("GET", "/api/v1/questions/:slug", 200, 30, route!.minute); metrics.record("GET", "/api/v1/questions/:slug", 500, 3000, route!.minute);
    await metrics.flush();
    const after = await iso.prisma.apiMetricMinute.findUniqueOrThrow({ where: { minute_method_route: { minute: route!.minute, method: "GET", route: "/api/v1/questions/:slug" } } });
    expect(after.count).toBe(4); expect(after.errors).toBe(1); expect(after.buckets.reduce((a, b) => a + b, 0)).toBe(4);
  });
});
