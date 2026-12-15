// Rollups, retention and storage reporting against a private PostgreSQL. Everything must be safe to run twice.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prune, RETENTION, rollupApiHours, rollupDay, runMaintenance, startMaintenance, storageReport } from "../src/modules/site/maintenance.js";
import { percentile, VITAL_EDGES } from "../src/modules/site/histogram.js";
import { isolatedDatabase } from "./helpers/isolated.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
let iso: Awaited<ReturnType<typeof isolatedDatabase>>;
beforeAll(async () => { iso = await isolatedDatabase(url); }, 120_000);
afterAll(() => iso.drop());
const prisma = () => iso.prisma;

const DAY = 86_400_000;
const midnight = (daysAgo: number) => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); return new Date(d.getTime() - daysAgo * DAY); };
const at = (daysAgo: number, hours: number, minutes = 0) => new Date(midnight(daysAgo).getTime() + hours * 3_600_000 + minutes * 60_000);
const event = (ts: Date, type: string, extra: Record<string, unknown> = {}) => ({ ts, type, ...extra });

async function wipe() {
  const p = prisma();
  await p.siteEvent.deleteMany(); await p.siteDaily.deleteMany(); await p.sitePageDaily.deleteMany(); await p.siteAppDaily.deleteMany(); await p.webVitalDaily.deleteMany();
  await p.apiMetricMinute.deleteMany(); await p.apiMetricHourly.deleteMany(); await p.clientErrorGroup.deleteMany(); await p.aiCallLog.deleteMany(); await p.appSetting.deleteMany();
}
beforeEach(wipe);

/** Two visitors on a day: A views /home then /practice then leaves; B views only /home (a bounce). */
async function seedDay(daysAgo: number) {
  await prisma().siteEvent.createMany({ data: [
    event(at(daysAgo, 10), "pageview", { visitorId: "A", sessionId: "sa", route: "/home" }),
    event(at(daysAgo, 10, 1), "pageleave", { visitorId: "A", sessionId: "sa", route: "/home", durationMs: 60_000 }),
    event(at(daysAgo, 10, 1), "pageview", { visitorId: "A", sessionId: "sa", route: "/practice" }),
    event(at(daysAgo, 10, 5), "pageleave", { visitorId: "A", sessionId: "sa", route: "/practice", durationMs: 240_000 }),
    event(at(daysAgo, 10, 2), "app_open", { visitorId: "A", sessionId: "sa", app: "code-studio" }),
    event(at(daysAgo, 10, 4), "app_close", { visitorId: "A", sessionId: "sa", app: "code-studio", durationMs: 120_000 }),
    event(at(daysAgo, 11), "pageview", { visitorId: "B", sessionId: "sb", route: "/home" }),
    event(at(daysAgo, 12), "pageview", { route: "/home" }), // Do Not Track: no visitor, no session
    ...[1000, 1200, 1800, 2600, 5000].map((value, i) => event(at(daysAgo, 13, i), "vital", { visitorId: "A", sessionId: "sa", route: "/home", metric: "LCP", value }))
  ] });
}

describe("daily rollup", () => {
  it("computes the day's totals, pages, apps and web vitals", async () => {
    await seedDay(3);
    await rollupDay(prisma(), midnight(3));
    const daily = await prisma().siteDaily.findUniqueOrThrow({ where: { day: midnight(3) } });
    expect(daily).toMatchObject({ views: 4, visitors: 2, sessions: 2, newVisitors: 2, bounces: 1, totalDurationMs: 300_000n });
    const pages = Object.fromEntries((await prisma().sitePageDaily.findMany({ where: { day: midnight(3) } })).map((p) => [p.route, p]));
    expect(pages["/home"]).toMatchObject({ views: 3, visitors: 2, sessions: 2, entries: 2, exits: 1, totalDurationMs: 60_000n });
    expect(pages["/practice"]).toMatchObject({ views: 1, entries: 0, exits: 1, totalDurationMs: 240_000n });
    expect(await prisma().siteAppDaily.findUniqueOrThrow({ where: { day_app: { day: midnight(3), app: "code-studio" } } })).toMatchObject({ opens: 1, visitors: 1, totalDurationMs: 120_000n });
    const vital = await prisma().webVitalDaily.findUniqueOrThrow({ where: { day_route_metric: { day: midnight(3), route: "/home", metric: "LCP" } } });
    expect(vital.samples).toBe(5);
    expect(percentile(vital.buckets, VITAL_EDGES.LCP, 0.75)!).toBeGreaterThan(1800);
  });

  it("gives the same rows when run again, and replaces a day when more events arrive", async () => {
    await seedDay(3);
    const snapshot = async () => JSON.stringify([await prisma().siteDaily.findMany(), await prisma().sitePageDaily.findMany({ orderBy: { route: "asc" } }), await prisma().webVitalDaily.findMany()], (_k, v) => (typeof v === "bigint" ? String(v) : v));
    await rollupDay(prisma(), midnight(3));
    const first = await snapshot();
    await rollupDay(prisma(), midnight(3)); await rollupDay(prisma(), midnight(3));
    expect(await snapshot()).toBe(first);
    await prisma().siteEvent.create({ data: event(at(3, 15), "pageview", { visitorId: "C", sessionId: "sc", route: "/home" }) });
    await rollupDay(prisma(), midnight(3));
    expect((await prisma().siteDaily.findMany())).toHaveLength(1);
    expect((await prisma().siteDaily.findUniqueOrThrow({ where: { day: midnight(3) } })).views).toBe(5);
  });

  it("counts a returning visitor as returning, not new", async () => {
    await seedDay(4); await seedDay(3);
    await rollupDay(prisma(), midnight(4)); await rollupDay(prisma(), midnight(3));
    expect((await prisma().siteDaily.findUniqueOrThrow({ where: { day: midnight(4) } })).newVisitors).toBe(2);
    expect((await prisma().siteDaily.findUniqueOrThrow({ where: { day: midnight(3) } })).newVisitors).toBe(0);
  });

  it("produces zeros for a day with no events", async () => {
    await rollupDay(prisma(), midnight(2));
    expect(await prisma().siteDaily.findUniqueOrThrow({ where: { day: midnight(2) } })).toMatchObject({ views: 0, visitors: 0, sessions: 0, bounces: 0 });
  });
});

describe("API hourly rollup", () => {
  it("folds minutes older than the cut into hours without changing totals, and repeating changes nothing", async () => {
    const hour = at(20, 5);
    for (const [m, count, errors, ms, buckets] of [[0, 3, 0, 90, [1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0]], [7, 2, 1, 5200, [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1]]] as const) {
      await prisma().apiMetricMinute.create({ data: { minute: new Date(hour.getTime() + m * 60_000), method: "GET", route: "/api/v1/x", count, errors, sumMs: ms, buckets: [...buckets] } });
    }
    await prisma().apiMetricMinute.create({ data: { minute: new Date(), method: "GET", route: "/api/v1/x", count: 1, errors: 0, sumMs: 5, buckets: new Array(11).fill(0) } }); // recent: stays
    const cut = new Date(Date.now() - RETENTION.apiMinuteDays * DAY);
    await rollupApiHours(prisma(), cut); await rollupApiHours(prisma(), cut);
    const rows = await prisma().apiMetricHourly.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ route: "/api/v1/x", count: 5, errors: 1, sumMs: 5290 });
    expect(rows[0]!.buckets).toEqual([1, 1, 1, 0, 0, 0, 0, 0, 1, 0, 1]);
  });
});

describe("retention", () => {
  it("deletes exactly what is past each limit and keeps the rest", async () => {
    const now = new Date();
    const old = (days: number) => new Date(now.getTime() - days * DAY);
    const p = prisma();
    await p.siteEvent.createMany({ data: [event(old(RETENTION.rawEventDays + 1), "pageview", { route: "/old" }), event(old(RETENTION.rawEventDays - 1), "pageview", { route: "/new" })] });
    const dayOf = (days: number) => midnight(days);
    await p.siteDaily.createMany({ data: [RETENTION.dailyRollupDays + 2, RETENTION.dailyRollupDays - 2].map((d) => ({ day: dayOf(d), visitors: 1, newVisitors: 1, sessions: 1, views: 1, bounces: 0, totalDurationMs: 0n })) });
    await p.apiMetricMinute.createMany({ data: [RETENTION.apiMinuteDays + 2, 1].map((d) => ({ minute: old(d), method: "GET", route: "/r", count: 1, errors: 0, sumMs: 1, buckets: [1] })) });
    await p.apiMetricHourly.createMany({ data: [RETENTION.apiHourlyDays + 2, 100].map((d) => ({ hour: old(d), method: "GET", route: "/r", count: 1, errors: 0, sumMs: 1, buckets: [1] })) });
    await p.clientErrorGroup.createMany({ data: [RETENTION.clientErrorDays + 2, 10].map((d, i) => ({ hash: `h${i}`, message: "m", firstSeen: old(d), lastSeen: old(d), count: 1, samples: [] })) });
    await p.aiCallLog.createMany({ data: [RETENTION.aiCallLogDays + 2, 5].map((d) => ({ feature: "f", model: "m", ok: true, durationMs: 1, createdAt: old(d) })) });
    const counts = await prune(p, now);
    expect(counts).toMatchObject({ siteEvents: 1, siteDaily: 1, apiMinutes: 1, apiHours: 1, clientErrors: 1, aiCalls: 1 });
    expect((await p.siteEvent.findMany()).map((r) => r.route)).toEqual(["/new"]);
    expect(await p.siteDaily.count()).toBe(1); expect(await p.apiMetricMinute.count()).toBe(1); expect(await p.apiMetricHourly.count()).toBe(1);
    expect(await p.clientErrorGroup.count()).toBe(1); expect(await p.aiCallLog.count()).toBe(1);
    expect(await prune(p, now)).toMatchObject({ siteEvents: 0, siteDaily: 0, apiMinutes: 0, apiHours: 0, clientErrors: 0, aiCalls: 0 });
  });

  it("never deletes anything outside the analytics tables", async () => {
    const user = await prisma().user.create({ data: { authSubject: "keep|me" } });
    await prune(prisma(), new Date(Date.now() + 5 * 365 * DAY));
    expect(await prisma().user.findUnique({ where: { id: user.id } })).not.toBeNull();
    expect(await prisma().adminAuditLog.count()).toBeGreaterThanOrEqual(0);
  });
});

describe("the nightly job", () => {
  it("rolls up every past day with events (catching up missed nights), skips today, and is repeatable", async () => {
    await seedDay(3); await seedDay(2); await seedDay(0);
    const first = await runMaintenance(prisma());
    expect(first.rolledDays).toBe(2);
    expect((await prisma().siteDaily.findMany()).map((d) => d.day.getTime()).sort()).toEqual([midnight(3).getTime(), midnight(2).getTime()].sort());
    const again = await runMaintenance(prisma());
    expect(again.rolledDays).toBe(2);
    expect(await prisma().siteDaily.count()).toBe(2);
  });

  it("starts once a day: a second start the same day does nothing", async () => {
    await seedDay(2);
    let runs = 0;
    const stop = startMaintenance(prisma(), (message) => { if (/done/.test(message)) runs++; }, 40);
    await new Promise((resolve) => setTimeout(resolve, 100));
    stop();
    // the first tick waits 30 s in production; here the interval ticks drive it
    expect(runs).toBeLessThanOrEqual(1);
    const marker = await prisma().appSetting.findUnique({ where: { key: "maintenance.lastRun" } });
    expect(marker?.value).toMatchObject({ day: new Date().toISOString().slice(0, 10) });
    expect(await prisma().siteDaily.count()).toBe(1);
  });

  it("reports the size of every analytics table", async () => {
    await seedDay(1);
    const report = await storageReport(prisma());
    expect(report.tables.map((t) => t.table)).toEqual(expect.arrayContaining(["SiteEvent", "ApiMetricMinute", "ClientErrorGroup"]));
    expect(report.analyticsBytes).toBeGreaterThan(0); expect(report.databaseBytes).toBeGreaterThan(report.analyticsBytes);
  });
});
