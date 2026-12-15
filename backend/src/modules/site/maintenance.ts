/*
 * Keeping analytics small and fast: daily rollups, hourly API rollups, pruning to the retention limits, and a storage report.
 * Every step is safe to repeat. A rollup recomputes its period from the source rows and replaces the previous result; a prune only
 * deletes what is past its limit. Nothing here reads anything but the analytics tables.
 */
import type { PrismaClient } from "../../generated/prisma/client.js";
import { addTo, emptyBuckets, VITAL_EDGES, VITALS, type Vital } from "./histogram.js";

const DAY = 86_400_000;
export const RETENTION = {
  rawEventDays: 30,
  dailyRollupDays: 730,
  apiMinuteDays: 14,
  apiHourlyDays: 365,
  clientErrorDays: 90,
  aiCallLogDays: 365
} as const;

export const startOfDay = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
const startOfHour = (date: Date) => new Date(Math.floor(date.getTime() / 3_600_000) * 3_600_000);

/** Recomputes one UTC day of site rollups from the raw events. Repeating it for the same day gives the same rows. */
export async function rollupDay(prisma: PrismaClient, dayInput: Date) {
  const from = startOfDay(dayInput);
  const to = new Date(from.getTime() + DAY);
  const [totals] = await prisma.$queryRaw<Array<{ views: bigint; visitors: bigint; sessions: bigint; duration: bigint | null }>>`
    SELECT count(*) FILTER (WHERE "type" = 'pageview') AS views,
           count(DISTINCT "visitorId") AS visitors, count(DISTINCT "sessionId") AS sessions,
           coalesce(sum("durationMs") FILTER (WHERE "type" = 'pageleave'), 0) AS duration
    FROM "SiteEvent" WHERE "ts" >= ${from} AND "ts" < ${to}`;
  const [fresh] = await prisma.$queryRaw<Array<{ n: bigint }>>`
    SELECT count(*) AS n FROM (SELECT "visitorId" FROM "SiteEvent" WHERE "visitorId" IS NOT NULL AND "ts" < ${to} GROUP BY "visitorId" HAVING min("ts") >= ${from}) t`;
  const [bounced] = await prisma.$queryRaw<Array<{ n: bigint }>>`
    SELECT count(*) AS n FROM (SELECT "sessionId" FROM "SiteEvent" WHERE "sessionId" IS NOT NULL AND "ts" >= ${from} AND "ts" < ${to}
      GROUP BY "sessionId" HAVING count(*) FILTER (WHERE "type" = 'pageview') = 1 AND count(*) FILTER (WHERE "type" IN ('app_open', 'feature')) = 0) t`;
  const pages = await prisma.$queryRaw<Array<{ route: string; views: bigint; visitors: bigint; sessions: bigint; entries: bigint; exits: bigint; duration: bigint }>>`
    WITH views AS (
      SELECT "route", "visitorId", "sessionId", "ts",
             row_number() OVER (PARTITION BY "sessionId" ORDER BY "ts" ASC, "id" ASC) AS first_n, row_number() OVER (PARTITION BY "sessionId" ORDER BY "ts" DESC, "id" DESC) AS last_n
      FROM "SiteEvent" WHERE "type" = 'pageview' AND "route" IS NOT NULL AND "ts" >= ${from} AND "ts" < ${to})
    SELECT v."route", count(*) AS views, count(DISTINCT v."visitorId") AS visitors, count(DISTINCT v."sessionId") AS sessions,
           count(*) FILTER (WHERE v."sessionId" IS NOT NULL AND v.first_n = 1) AS entries, count(*) FILTER (WHERE v."sessionId" IS NOT NULL AND v.last_n = 1) AS exits,
           coalesce((SELECT sum(l."durationMs") FROM "SiteEvent" l WHERE l."type" = 'pageleave' AND l."route" = v."route" AND l."ts" >= ${from} AND l."ts" < ${to}), 0) AS duration
    FROM views v GROUP BY v."route"`;
  const apps = await prisma.$queryRaw<Array<{ app: string; opens: bigint; visitors: bigint; duration: bigint }>>`
    SELECT "app", count(*) FILTER (WHERE "type" = 'app_open') AS opens, count(DISTINCT "visitorId") AS visitors,
           coalesce(sum("durationMs") FILTER (WHERE "type" = 'app_close'), 0) AS duration
    FROM "SiteEvent" WHERE "app" IS NOT NULL AND "ts" >= ${from} AND "ts" < ${to} GROUP BY "app"`;
  const vitals = await prisma.siteEvent.findMany({ where: { type: "vital", ts: { gte: from, lt: to } }, select: { route: true, metric: true, value: true } });
  const histograms = new Map<string, { route: string; metric: Vital; buckets: number[]; samples: number }>();
  for (const v of vitals) {
    if (!v.route || !v.metric || v.value === null || !(VITALS as readonly string[]).includes(v.metric)) continue;
    const metric = v.metric as Vital;
    const key = `${v.route}|${metric}`;
    const h = histograms.get(key) ?? { route: v.route, metric, buckets: emptyBuckets(VITAL_EDGES[metric]), samples: 0 };
    addTo(h.buckets, VITAL_EDGES[metric], v.value); h.samples++; histograms.set(key, h);
  }

  await prisma.$transaction(async (tx) => {
    await tx.siteDaily.deleteMany({ where: { day: from } });
    await tx.sitePageDaily.deleteMany({ where: { day: from } });
    await tx.siteAppDaily.deleteMany({ where: { day: from } });
    await tx.webVitalDaily.deleteMany({ where: { day: from } });
    await tx.siteDaily.create({ data: { day: from, visitors: Number(totals!.visitors), newVisitors: Number(fresh!.n), sessions: Number(totals!.sessions), views: Number(totals!.views), bounces: Number(bounced!.n), totalDurationMs: totals!.duration ?? 0n } });
    if (pages.length) await tx.sitePageDaily.createMany({ data: pages.map((p) => ({ day: from, route: p.route, views: Number(p.views), visitors: Number(p.visitors), sessions: Number(p.sessions), entries: Number(p.entries), exits: Number(p.exits), totalDurationMs: p.duration })) });
    if (apps.length) await tx.siteAppDaily.createMany({ data: apps.map((a) => ({ day: from, app: a.app, opens: Number(a.opens), visitors: Number(a.visitors), totalDurationMs: a.duration })) });
    if (histograms.size) await tx.webVitalDaily.createMany({ data: [...histograms.values()].map((h) => ({ day: from, route: h.route, metric: h.metric, samples: h.samples, buckets: h.buckets })) });
  }, { timeout: 60_000 });
  return { day: from, views: Number(totals!.views), pages: pages.length, apps: apps.length, vitals: histograms.size };
}

/** Folds API minutes older than `before` into hours. Recomputes each hour from its minutes, so repeating it changes nothing. */
export async function rollupApiHours(prisma: PrismaClient, before: Date) {
  const cut = startOfHour(before);
  return prisma.$executeRaw`
    WITH per_bucket AS (
      SELECT date_trunc('hour', m."minute") AS "hour", m."method", m."route", u.i, sum(u.b)::int AS s
      FROM "ApiMetricMinute" m, unnest(m."buckets") WITH ORDINALITY AS u(b, i) WHERE m."minute" < ${cut} GROUP BY 1, 2, 3, 4),
    joined AS (SELECT "hour", "method", "route", array_agg(s ORDER BY i) AS "buckets" FROM per_bucket GROUP BY 1, 2, 3),
    totals AS (
      SELECT date_trunc('hour', "minute") AS "hour", "method", "route", sum("count")::int AS "count", sum("errors")::int AS "errors", sum("sumMs") AS "sumMs"
      FROM "ApiMetricMinute" WHERE "minute" < ${cut} GROUP BY 1, 2, 3)
    INSERT INTO "ApiMetricHourly" ("hour", "method", "route", "count", "errors", "sumMs", "buckets")
    SELECT t."hour", t."method", t."route", t."count", t."errors", t."sumMs", j."buckets" FROM totals t JOIN joined j USING ("hour", "method", "route")
    ON CONFLICT ("hour", "method", "route") DO UPDATE SET "count" = EXCLUDED."count", "errors" = EXCLUDED."errors", "sumMs" = EXCLUDED."sumMs", "buckets" = EXCLUDED."buckets"`;
}

/** Deletes what is past its retention limit. Returns how many rows each table lost. */
export async function prune(prisma: PrismaClient, now = new Date()) {
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  const dayCut = startOfDay(ago(RETENTION.dailyRollupDays));
  const minuteCut = startOfHour(ago(RETENTION.apiMinuteDays));
  const counts = {
    siteEvents: (await prisma.siteEvent.deleteMany({ where: { ts: { lt: ago(RETENTION.rawEventDays) } } })).count,
    siteDaily: (await prisma.siteDaily.deleteMany({ where: { day: { lt: dayCut } } })).count,
    sitePageDaily: (await prisma.sitePageDaily.deleteMany({ where: { day: { lt: dayCut } } })).count,
    siteAppDaily: (await prisma.siteAppDaily.deleteMany({ where: { day: { lt: dayCut } } })).count,
    webVitalDaily: (await prisma.webVitalDaily.deleteMany({ where: { day: { lt: dayCut } } })).count,
    apiMinutes: (await prisma.apiMetricMinute.deleteMany({ where: { minute: { lt: minuteCut } } })).count,
    apiHours: (await prisma.apiMetricHourly.deleteMany({ where: { hour: { lt: ago(RETENTION.apiHourlyDays) } } })).count,
    clientErrors: (await prisma.clientErrorGroup.deleteMany({ where: { lastSeen: { lt: ago(RETENTION.clientErrorDays) } } })).count,
    aiCalls: (await prisma.aiCallLog.deleteMany({ where: { createdAt: { lt: ago(RETENTION.aiCallLogDays) } } })).count
  };
  return counts;
}

/** The whole nightly job: roll up every raw day that has events (so a missed night is caught up), fold old API minutes into hours, then prune. */
export async function runMaintenance(prisma: PrismaClient, now = new Date()) {
  const today = startOfDay(now);
  const found = await prisma.$queryRaw<Array<{ day: number }>>`SELECT DISTINCT (floor(extract(epoch FROM "ts") / 86400) * 86400)::float8 AS day FROM "SiteEvent" WHERE "ts" < ${today} ORDER BY day`;
  const days = found.map((r) => new Date(r.day * 1000));
  const rolled = [];
  for (const day of days) rolled.push(await rollupDay(prisma, day));
  const apiHours = await rollupApiHours(prisma, new Date(now.getTime() - RETENTION.apiMinuteDays * DAY));
  const pruned = await prune(prisma, now);
  return { rolledDays: rolled.length, apiHoursWritten: Number(apiHours), pruned };
}

const TABLES = ["SiteEvent", "SiteDaily", "SitePageDaily", "SiteAppDaily", "WebVitalDaily", "ApiMetricMinute", "ApiMetricHourly", "ClientErrorGroup", "AiCallLog", "AdminAuditLog"] as const;
export async function storageReport(prisma: PrismaClient) {
  const rows = await prisma.$queryRaw<Array<{ name: string; bytes: bigint; rows: number }>>`
    SELECT c.relname AS name, pg_total_relation_size(c.oid) AS bytes, c.reltuples::float8::int AS rows
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = current_schema() AND c.relkind = 'r' AND c.relname = ANY(${[...TABLES]})`;
  const tables = rows.map((r) => ({ table: r.name, bytes: Number(r.bytes), approxRows: Math.max(0, r.rows) })).sort((a, b) => b.bytes - a.bytes);
  const [database] = await prisma.$queryRaw<Array<{ bytes: bigint }>>`SELECT pg_database_size(current_database()) AS bytes`;
  return { tables, analyticsBytes: tables.filter((t) => t.table !== "AdminAuditLog").reduce((sum, t) => sum + t.bytes, 0), databaseBytes: Number(database!.bytes) };
}

/** Runs the nightly job once a day from the server, on one instance at a time. Returns a function that stops it. */
export function startMaintenance(prisma: PrismaClient, log: (message: string) => void = () => undefined, checkEveryMs = 3_600_000) {
  let stopped = false;
  const tick = async () => {
    try {
      const day = startOfDay(new Date()).toISOString().slice(0, 10);
      const claimed = await prisma.$transaction(async (tx) => {
        const [lock] = await tx.$queryRaw<Array<{ ok: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtext('site-maintenance')) AS ok`;
        if (!lock!.ok) return false;
        const last = await tx.appSetting.findUnique({ where: { key: "maintenance.lastRun" } });
        if (last && (last.value as { day?: string })?.day === day) return false;
        await tx.appSetting.upsert({ where: { key: "maintenance.lastRun" }, create: { key: "maintenance.lastRun", value: { day } }, update: { value: { day } } });
        return true;
      });
      if (claimed) { const result = await runMaintenance(prisma); log(`Site maintenance done: ${result.rolledDays} days rolled up`); }
    } catch { log("Site maintenance failed; it will try again"); }
  };
  const timer = setInterval(() => { if (!stopped) void tick(); }, checkEveryMs);
  timer.unref();
  setTimeout(() => { if (!stopped) void tick(); }, 30_000).unref();
  return () => { stopped = true; clearInterval(timer); };
}
