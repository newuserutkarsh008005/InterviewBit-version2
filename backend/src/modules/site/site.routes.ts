/*
 * Site analytics for administrators: /admin/site/*. Reads only the analytics tables.
 * Ranges up to 30 days read the raw events (exact); longer ranges read the daily rollups, and say so in `source`.
 * Raw-only views (referrers, geography, devices, funnels, retention, realtime) are limited to the 30 days of raw events and report `clamped` when asked for more.
 */
import { Router } from "express";
import { z } from "zod";
import { Prisma, type PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { parse } from "../../common/http.js";
import { AdminError, handler } from "../admin/errors.js";
import { adminGuards } from "../admin/guard.js";
import { API_EDGES_MS, mergeBuckets, percentile, rate, VITAL_EDGES, VITALS, type Vital } from "./histogram.js";
import { RETENTION, storageReport } from "./maintenance.js";

const HOUR = 3_600_000, DAY = 86_400_000;
const PRESETS = { "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY, "90d": 90 * DAY, "1y": 365 * DAY } as const;
const RANGE = /^(24h|7d|30d|90d|1y|\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2})$/;
const rangeShape = { range: z.string().regex(RANGE, "range must be 24h, 7d, 30d, 90d, 1y or YYYY-MM-DD..YYYY-MM-DD").default("7d") };
const num = (value: unknown) => Number(value ?? 0);
const startOfDayUtc = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const round = (value: number, places = 3) => Math.round(value * 10 ** places) / 10 ** places;

type Window = { range: string; from: Date; to: Date; prevFrom: Date; source: "raw" | "rollup"; clamped: boolean };
/** A preset ends now; a custom range covers whole UTC days and never extends into the future. Raw-only views are cut back to the retained events. */
function windowOf(range: string, rawOnly = false, now = new Date()): Window {
  let from: Date, to: Date;
  if (range in PRESETS) { to = now; from = new Date(now.getTime() - PRESETS[range as keyof typeof PRESETS]); }
  else {
    const [a, b] = range.split("..") as [string, string];
    from = new Date(`${a}T00:00:00Z`); to = new Date(Math.min(new Date(`${b}T00:00:00Z`).getTime() + DAY, now.getTime()));
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) throw new AdminError(400, "INVALID_RANGE", "The start of the range must be before its end");
    if (to.getTime() - from.getTime() > 366 * DAY) throw new AdminError(400, "INVALID_RANGE", "A range can cover at most a year");
  }
  const rawStart = new Date(now.getTime() - RETENTION.rawEventDays * DAY);
  let clamped = false;
  if (rawOnly && from < rawStart) { from = rawStart; clamped = true; if (to <= from) to = new Date(from.getTime() + 1); }
  const span = to.getTime() - from.getTime();
  return { range, from, to, prevFrom: new Date(from.getTime() - span), source: rawOnly || from >= rawStart ? "raw" : "rollup", clamped };
}

export function createSiteAdminRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { read } = adminGuards(prisma, env);
  const sessionBounces = (from: Date, to: Date) => Prisma.sql`
    SELECT count(*) AS n FROM (SELECT "sessionId" FROM "SiteEvent" WHERE "sessionId" IS NOT NULL AND "ts" >= ${from} AND "ts" < ${to}
      GROUP BY "sessionId" HAVING count(*) FILTER (WHERE "type" = 'pageview') = 1 AND count(*) FILTER (WHERE "type" IN ('app_open', 'feature')) = 0) t`;

  async function totals(from: Date, to: Date, source: "raw" | "rollup") {
    if (source === "rollup") {
      const [r] = await prisma.$queryRaw<Array<{ views: bigint | null; visitors: bigint | null; sessions: bigint | null; fresh: bigint | null; bounces: bigint | null; duration: bigint | null }>>`
        SELECT sum("views") AS views, sum("visitors") AS visitors, sum("sessions") AS sessions, sum("newVisitors") AS fresh, sum("bounces") AS bounces, sum("totalDurationMs") AS duration
        FROM "SiteDaily" WHERE "day" >= ${startOfDayUtc(from)} AND "day" < ${startOfDayUtc(to)}`;
      return shape(num(r!.views), num(r!.visitors), num(r!.sessions), num(r!.fresh), num(r!.bounces), num(r!.duration));
    }
    const [r] = await prisma.$queryRaw<Array<{ views: bigint; visitors: bigint; sessions: bigint; duration: bigint }>>`
      SELECT count(*) FILTER (WHERE "type" = 'pageview') AS views, count(DISTINCT "visitorId") AS visitors, count(DISTINCT "sessionId") AS sessions,
             coalesce(sum("durationMs") FILTER (WHERE "type" = 'pageleave'), 0) AS duration
      FROM "SiteEvent" WHERE "ts" >= ${from} AND "ts" < ${to}`;
    const [fresh] = await prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*) AS n FROM (SELECT "visitorId" FROM "SiteEvent" WHERE "visitorId" IS NOT NULL AND "ts" < ${to} GROUP BY "visitorId" HAVING min("ts") >= ${from}) t`;
    const [bounced] = await prisma.$queryRaw<Array<{ n: bigint }>>(sessionBounces(from, to));
    return shape(num(r!.views), num(r!.visitors), num(r!.sessions), num(fresh!.n), num(bounced!.n), num(r!.duration));
  }
  const shape = (views: number, visitors: number, sessions: number, newVisitors: number, bounces: number, durationMs: number) => ({
    views, visitors, sessions, newVisitors, returningVisitors: Math.max(0, visitors - newVisitors),
    pagesPerSession: sessions ? Math.round((views / sessions) * 100) / 100 : 0,
    avgSessionSec: sessions ? Math.round(durationMs / sessions / 1000) : 0,
    bounceRate: sessions ? Math.round((bounces / sessions) * 1000) / 1000 : 0
  });

  const delta = (value: number, previous: number) => ({ value, previous });
  router.get("/admin/site/overview", ...read, handler(async (req, res) => {
    const q = parse(res, z.object(rangeShape), req.query); if (!q) return;
    const w = windowOf(q.range);
    const [c, p] = await Promise.all([totals(w.from, w.to, w.source), totals(w.prevFrom, w.from, w.source)]);
    res.json({ data: {
      visitors: delta(c.visitors, p.visitors), sessions: delta(c.sessions, p.sessions), pageViews: delta(c.views, p.views), pagesPerSession: delta(c.pagesPerSession, p.pagesPerSession),
      avgDurationSec: delta(c.avgSessionSec, p.avgSessionSec), bounceRate: delta(c.bounceRate, p.bounceRate), newVisitors: c.newVisitors, returningVisitors: c.returningVisitors,
      range: w.range, from: w.from, to: w.to, source: w.source,
      note: w.source === "rollup" ? "Visitors and sessions are the sum of each day's unique counts, so a person who came on several days is counted on each. Today is not included." : "New means not seen earlier in the retained 30 days of events."
    } });
  }));

  const SERIES = ["visitors", "pageViews", "sessions", "signups", "submissions", "interviews", "errors"] as const;
  router.get("/admin/site/timeseries", ...read, handler(async (req, res) => {
    const q = parse(res, z.object({ ...rangeShape, metric: z.enum(SERIES).default("pageViews"), interval: z.enum(["hour", "day"]).optional() }), req.query); if (!q) return;
    const long = windowOf(q.range);
    // Errors are only kept as raw events, so a long range shows the retained part of it.
    const rawMetric = q.metric === "errors";
    const w = rawMetric ? windowOf(q.range, true) : long;
    const interval = q.interval ?? (w.to.getTime() - w.from.getTime() <= 2 * DAY ? "hour" : "day");
    const step = interval === "hour" ? HOUR : DAY;
    const seconds = Prisma.raw(String(step / 1000));
    const bucketed = async (table: string, column: string) => (await prisma.$queryRaw<Array<{ b: number; n: bigint }>>(Prisma.sql`
      SELECT floor(extract(epoch FROM ${Prisma.raw(`"${column}"`)}) / ${seconds})::float8 AS b, count(*) AS n FROM ${Prisma.raw(`"${table}"`)} WHERE ${Prisma.raw(`"${column}"`)} >= ${w.from} AND ${Prisma.raw(`"${column}"`)} < ${w.to} GROUP BY 1`))
      .map((r) => ({ t: new Date(r.b * step), n: r.n }));
    let rows: Array<{ t: Date; n: bigint | number }>;
    if (q.metric === "signups") rows = await bucketed("User", "createdAt");
    else if (q.metric === "interviews") rows = await bucketed("Interview", "createdAt");
    else if (q.metric === "submissions") { const [a, b] = await Promise.all([bucketed("PracticeSubmission", "createdAt"), bucketed("ContestSubmission", "createdAt")]); rows = [...a, ...b]; }
    else if (w.source === "rollup") {
      const column = Prisma.raw(`"${q.metric === "pageViews" ? "views" : q.metric}"`);
      rows = (await prisma.$queryRaw<Array<{ t: Date; n: bigint }>>(Prisma.sql`SELECT "day" AS t, ${column} AS n FROM "SiteDaily" WHERE "day" >= ${startOfDayUtc(w.from)} AND "day" < ${w.to} ORDER BY "day"`))
        .map((r) => ({ t: new Date(r.t), n: r.n }));
    } else {
      const pick = q.metric === "pageViews" ? Prisma.sql`count(*) FILTER (WHERE "type" = 'pageview')` : q.metric === "visitors" ? Prisma.sql`count(DISTINCT "visitorId")`
        : q.metric === "sessions" ? Prisma.sql`count(DISTINCT "sessionId")` : Prisma.sql`count(*) FILTER (WHERE "type" = 'error')`;
      // Buckets are whole multiples of the step since the epoch, so they are the same UTC hours and days whatever the database time zone is.
      rows = (await prisma.$queryRaw<Array<{ b: number; n: bigint }>>(Prisma.sql`SELECT floor(extract(epoch FROM "ts") / ${seconds})::float8 AS b, ${pick} AS n FROM "SiteEvent" WHERE "ts" >= ${w.from} AND "ts" < ${w.to} GROUP BY 1`))
        .map((r) => ({ t: new Date(r.b * step), n: r.n }));
    }
    const byTime = new Map<number, number>();
    for (const r of rows) byTime.set(new Date(r.t).getTime(), (byTime.get(new Date(r.t).getTime()) ?? 0) + num(r.n));
    const points = [];
    for (let t = Math.floor(w.from.getTime() / step) * step; t < w.to.getTime(); t += step) points.push({ t: new Date(t), value: byTime.get(t) ?? 0 });
    res.json({ data: { metric: q.metric, interval, source: w.source, clamped: rawMetric && w.clamped, points } });
  }));

  router.get("/admin/site/pages", ...read, handler(async (req, res) => {
    const q = parse(res, z.object({ ...rangeShape, limit: z.coerce.number().int().min(1).max(100).default(50) }), req.query); if (!q) return;
    const w = windowOf(q.range);
    type Row = { route: string; views: bigint; visitors: bigint; entries: bigint; exits: bigint; duration: number | null };
    const rows = w.source === "rollup"
      ? await prisma.$queryRaw<Row[]>`
        SELECT "route", sum("views") AS views, sum("visitors") AS visitors, sum("entries") AS entries, sum("exits") AS exits, (sum("totalDurationMs") / nullif(sum("views"), 0))::float8 AS duration
        FROM "SitePageDaily" WHERE "day" >= ${startOfDayUtc(w.from)} AND "day" < ${w.to} GROUP BY "route" ORDER BY views DESC LIMIT ${q.limit}`
      : await prisma.$queryRaw<Row[]>`
        WITH v AS (SELECT "route", "visitorId", "sessionId", row_number() OVER (PARTITION BY "sessionId" ORDER BY "ts", "id") AS f, row_number() OVER (PARTITION BY "sessionId" ORDER BY "ts" DESC, "id" DESC) AS l
                   FROM "SiteEvent" WHERE "type" = 'pageview' AND "route" IS NOT NULL AND "ts" >= ${w.from} AND "ts" < ${w.to})
        SELECT v."route", count(*) AS views, count(DISTINCT v."visitorId") AS visitors,
               count(*) FILTER (WHERE v."sessionId" IS NOT NULL AND v.f = 1) AS entries, count(*) FILTER (WHERE v."sessionId" IS NOT NULL AND v.l = 1) AS exits,
               (SELECT avg(l."durationMs") FROM "SiteEvent" l WHERE l."type" = 'pageleave' AND l."route" = v."route" AND l."ts" >= ${w.from} AND l."ts" < ${w.to})::float8 AS duration
        FROM v GROUP BY v."route" ORDER BY views DESC LIMIT ${q.limit}`;
    res.json({ data: rows.map((r) => ({ route: r.route, views: num(r.views), visitors: num(r.visitors), avgDurationSec: r.duration ? Math.round(r.duration / 1000) : 0, entryRate: num(r.views) ? round(num(r.entries) / num(r.views)) : 0, exitRate: num(r.views) ? round(num(r.exits) / num(r.views)) : 0 })) });
  }));

  router.get("/admin/site/apps", ...read, handler(async (req, res) => {
    const q = parse(res, z.object(rangeShape), req.query); if (!q) return;
    const w = windowOf(q.range);
    const rows = w.source === "rollup"
      ? await prisma.$queryRaw<Array<{ app: string; opens: bigint; visitors: bigint; duration: bigint }>>`SELECT "app", sum("opens") AS opens, sum("visitors") AS visitors, sum("totalDurationMs") AS duration FROM "SiteAppDaily" WHERE "day" >= ${startOfDayUtc(w.from)} AND "day" < ${w.to} GROUP BY "app" ORDER BY opens DESC`
      : await prisma.$queryRaw<Array<{ app: string; opens: bigint; visitors: bigint; duration: bigint }>>`SELECT "app", count(*) FILTER (WHERE "type" = 'app_open') AS opens, count(DISTINCT "visitorId") AS visitors, coalesce(sum("durationMs") FILTER (WHERE "type" = 'app_close'), 0) AS duration FROM "SiteEvent" WHERE "app" IS NOT NULL AND "ts" >= ${w.from} AND "ts" < ${w.to} GROUP BY "app" ORDER BY opens DESC`;
    res.json({ data: rows.map((r) => ({ app: r.app, opens: num(r.opens), visitors: num(r.visitors), avgDurationSec: num(r.opens) ? Math.round(num(r.duration) / num(r.opens) / 1000) : 0 })) });
  }));

  /* ---- Raw-only views (the retained 30 days) ---- */
  const rawWindow = (query: unknown, res: any) => { const q = parse(res, z.object(rangeShape), query); return q ? windowOf(q.range, true) : null; };

  router.get("/admin/site/referrers", ...read, handler(async (req, res) => {
    const w = rawWindow(req.query, res); if (!w) return;
    const rows = await prisma.$queryRaw<Array<{ host: string; visitors: bigint; sessions: bigint }>>`
      SELECT coalesce("referrerHost", '(direct)') AS host, count(DISTINCT "visitorId") AS visitors, count(DISTINCT "sessionId") AS sessions FROM "SiteEvent"
      WHERE "type" = 'pageview' AND "ts" >= ${w.from} AND "ts" < ${w.to} GROUP BY 1 ORDER BY count(*) DESC LIMIT 50`;
    res.json({ data: rows.map((r) => ({ host: r.host, visitors: num(r.visitors), sessions: num(r.sessions) })) });
  }));

  router.get("/admin/site/geo", ...read, handler(async (req, res) => {
    const w = rawWindow(req.query, res); if (!w) return;
    const rows = await prisma.$queryRaw<Array<{ country: string | null; visitors: bigint }>>`
      SELECT "country", count(DISTINCT "visitorId") AS visitors FROM "SiteEvent" WHERE "type" = 'pageview' AND "ts" >= ${w.from} AND "ts" < ${w.to} GROUP BY 1 ORDER BY count(*) DESC LIMIT 100`;
    res.json({ data: rows.map((r) => ({ country: r.country ?? "Unknown", visitors: num(r.visitors) })) });
  }));

  router.get("/admin/site/devices", ...read, handler(async (req, res) => {
    const w = rawWindow(req.query, res); if (!w) return;
    const by = async (kind: string, column: "device" | "browser" | "os") => (await prisma.$queryRaw<Array<{ name: string | null; visitors: bigint }>>(Prisma.sql`
      SELECT ${Prisma.raw(`"${column}"`)} AS name, count(DISTINCT "visitorId") AS visitors FROM "SiteEvent" WHERE "type" = 'pageview' AND "ts" >= ${w.from} AND "ts" < ${w.to} GROUP BY 1 ORDER BY count(*) DESC`))
      .map((r) => ({ kind, name: r.name ?? "Unknown", visitors: num(r.visitors) }));
    res.json({ data: [...(await by("Device", "device")), ...(await by("Browser", "browser")), ...(await by("System", "os"))] });
  }));

  router.get("/admin/site/realtime", ...read, handler(async (_req, res) => {
    const since = new Date(Date.now() - 5 * 60_000);
    const [active] = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(DISTINCT coalesce("sessionId"::text, "visitorId"::text)) AS n FROM "SiteEvent" WHERE "ts" >= ${since} AND coalesce("sessionId"::text, "visitorId"::text) IS NOT NULL`;
    const routes = await prisma.$queryRaw<Array<{ route: string; visitors: bigint }>>`
      SELECT "route", count(DISTINCT coalesce("sessionId"::text, "id"::text)) AS visitors FROM "SiteEvent" WHERE "type" = 'pageview' AND "route" IS NOT NULL AND "ts" >= ${since} GROUP BY "route" ORDER BY visitors DESC LIMIT 10`;
    res.json({ data: { active: num(active!.n), windowMinutes: 5, pages: routes.map((r) => ({ route: r.route, visitors: num(r.visitors) })) } });
  }));

  type Step = { label: string; type: string; name?: string; app?: string; routePrefix?: string };
  const FUNNELS: Array<{ key: string; label: string; steps: Step[] }> = [
    { key: "signup", label: "Visit to first submission", steps: [{ label: "Visited", type: "pageview" }, { label: "Signed up", type: "feature", name: "signup" }, { label: "First submission", type: "feature", name: "first_submission" }] },
    { key: "voice", label: "Voice interview", steps: [{ label: "Visited", type: "pageview" }, { label: "Opened Voice Interview", type: "app_open", app: "voice" }, { label: "Started an interview", type: "feature", name: "voice_started" }, { label: "Finished one", type: "feature", name: "voice_finished" }] },
    { key: "contest", label: "Contest", steps: [{ label: "Viewed contests", type: "pageview", routePrefix: "/contest" }, { label: "Registered", type: "feature", name: "contest_registered" }, { label: "Started", type: "feature", name: "contest_started" }, { label: "Submitted", type: "feature", name: "contest_submitted" }] }
  ];
  router.get("/admin/site/funnels", ...read, handler(async (req, res) => {
    const w = rawWindow(req.query, res); if (!w) return;
    const out = [];
    for (const funnel of FUNNELS) {
      // Per visitor, the first time each step happened; a step only counts if it came at or after the step before it.
      const columns = funnel.steps.map((step, i) => {
        const conds = [Prisma.sql`"type" = ${step.type}`, ...(step.name ? [Prisma.sql`"name" = ${step.name}`] : []), ...(step.app ? [Prisma.sql`"app" = ${step.app}`] : []), ...(step.routePrefix ? [Prisma.sql`"route" LIKE ${`${step.routePrefix}%`}`] : [])];
        return Prisma.sql`min("ts") FILTER (WHERE ${Prisma.join(conds, " AND ")}) AS ${Prisma.raw(`s${i}`)}`;
      });
      const rows = await prisma.$queryRaw<Array<Record<string, Date | null>>>(Prisma.sql`SELECT "visitorId", ${Prisma.join(columns)} FROM "SiteEvent" WHERE "visitorId" IS NOT NULL AND "ts" >= ${w.from} AND "ts" < ${w.to} GROUP BY "visitorId"`);
      const counts = funnel.steps.map(() => 0);
      for (const row of rows) {
        let last: number | null = null;
        for (let i = 0; i < funnel.steps.length; i++) {
          const t = row[`s${i}`] ? new Date(row[`s${i}`]!).getTime() : null;
          if (t === null || (last !== null && t < last)) break;
          counts[i]!++; last = t;
        }
      }
      out.push({ key: funnel.key, label: funnel.label, steps: funnel.steps.map((step, i) => ({ label: step.label, count: counts[i]! })) });
    }
    res.json({ data: out });
  }));

  router.get("/admin/site/retention", ...read, handler(async (_req, res) => {
    const rows = await prisma.$queryRaw<Array<{ cohort: number; week: number; visitors: bigint }>>`
      WITH first AS (SELECT "visitorId", floor(extract(epoch FROM min("ts")) / 604800) AS cohort FROM "SiteEvent" WHERE "visitorId" IS NOT NULL GROUP BY 1),
      activity AS (SELECT DISTINCT "visitorId", floor(extract(epoch FROM "ts") / 604800) AS wk FROM "SiteEvent" WHERE "visitorId" IS NOT NULL)
      SELECT f.cohort::float8 AS cohort, (a.wk - f.cohort)::int AS week, count(DISTINCT f."visitorId") AS visitors FROM first f JOIN activity a USING ("visitorId") GROUP BY 1, 2 ORDER BY 1, 2`;
    const cohorts = new Map<number, { size: number; retained: number[] }>();
    for (const r of rows) {
      const entry = cohorts.get(r.cohort) ?? { size: 0, retained: [] };
      entry.retained[r.week] = num(r.visitors); if (r.week === 0) entry.size = num(r.visitors); cohorts.set(r.cohort, entry);
    }
    // Weeks are 7-day blocks counted from the epoch (which began on a Thursday), the same on every server whatever its time zone.
    res.json({ data: [...cohorts.entries()].map(([cohort, c]) => ({ week: new Date(cohort * 604_800_000).toISOString().slice(0, 10), size: c.size, retained: Array.from({ length: c.retained.length }, (_, i) => c.retained[i] ?? 0) })) });
  }));

  /* ---- Performance and errors ---- */
  router.get("/admin/site/performance", ...read, handler(async (req, res) => {
    const q = parse(res, z.object(rangeShape), req.query); if (!q) return;
    const w = windowOf(q.range);
    type Row = { route: string; metric: Vital; samples: number; p75: number | null };
    let rows: Row[];
    if (w.source === "raw") {
      const raw = await prisma.$queryRaw<Array<{ route: string; metric: string; samples: bigint; p75: number | null }>>`
        SELECT "route", "metric", count(*) AS samples, percentile_cont(0.75) WITHIN GROUP (ORDER BY "value") AS p75 FROM "SiteEvent"
        WHERE "type" = 'vital' AND "route" IS NOT NULL AND "ts" >= ${w.from} AND "ts" < ${w.to} GROUP BY 1, 2`;
      rows = raw.map((r) => ({ route: r.route, metric: r.metric as Vital, samples: num(r.samples), p75: r.p75 === null ? null : round(r.p75) }));
    } else {
      const days = await prisma.webVitalDaily.findMany({ where: { day: { gte: startOfDayUtc(w.from), lt: w.to } } });
      const merged = new Map<string, { route: string; metric: Vital; samples: number; buckets: number[] }>();
      for (const d of days) {
        const metric = d.metric as Vital; const key = `${d.route}|${metric}`; const m = merged.get(key);
        merged.set(key, { route: d.route, metric, samples: (m?.samples ?? 0) + d.samples, buckets: m ? mergeBuckets(m.buckets, d.buckets) : [...d.buckets] });
      }
      rows = [...merged.values()].map((m) => ({ route: m.route, metric: m.metric, samples: m.samples, p75: percentile(m.buckets, VITAL_EDGES[m.metric], 0.75) }));
    }
    const valid = rows.filter((r) => (VITALS as readonly string[]).includes(r.metric) && r.p75 !== null);
    res.json({ data: valid.map((r) => ({ route: r.route, metric: r.metric, p75: r.p75!, samples: r.samples, rating: rate(r.metric, r.p75)! })).sort((a, b) => b.samples - a.samples).slice(0, 300) });
  }));

  router.get("/admin/site/performance/api", ...read, handler(async (req, res) => {
    const q = parse(res, z.object(rangeShape), req.query); if (!q) return;
    const w = windowOf(q.range);
    const useMinutes = w.from.getTime() >= Date.now() - RETENTION.apiMinuteDays * DAY;
    const rows = useMinutes
      ? await prisma.apiMetricMinute.findMany({ where: { minute: { gte: w.from, lt: w.to } } })
      : (await prisma.apiMetricHourly.findMany({ where: { hour: { gte: w.from, lt: w.to } } })).map((r) => ({ ...r, minute: r.hour }));
    const merged = new Map<string, { method: string; route: string; count: number; errors: number; buckets: number[] }>();
    for (const r of rows) {
      const key = `${r.method} ${r.route}`; const m = merged.get(key);
      merged.set(key, { method: r.method, route: r.route, count: (m?.count ?? 0) + r.count, errors: (m?.errors ?? 0) + r.errors, buckets: m ? mergeBuckets(m.buckets, r.buckets) : [...r.buckets] });
    }
    res.json({ data: [...merged.values()].map((m) => ({ route: m.route, method: m.method, count: m.count, errorRate: m.count ? round(m.errors / m.count, 4) : 0, p50: percentile(m.buckets, API_EDGES_MS, 0.5) ?? 0, p95: percentile(m.buckets, API_EDGES_MS, 0.95) ?? 0, p99: percentile(m.buckets, API_EDGES_MS, 0.99) ?? 0 }))
      .sort((a, b) => b.p95 - a.p95).slice(0, 100) });
  }));

  router.get("/admin/site/errors", ...read, handler(async (req, res) => {
    const q = parse(res, z.object(rangeShape), req.query); if (!q) return;
    const w = windowOf(q.range, true);
    const rows = await prisma.clientErrorGroup.findMany({ where: { lastSeen: { gte: w.from, lt: w.to } }, orderBy: { count: "desc" }, take: 100 });
    res.json({ data: rows.map((g) => ({ hash: g.hash, message: g.message, route: g.route, count: g.count, firstSeen: g.firstSeen, lastSeen: g.lastSeen })) });
  }));

  router.get("/admin/site/errors/:hash", ...read, handler(async (req, res) => {
    const group = /^[0-9a-f]{16}$/.test(String(req.params.hash)) ? await prisma.clientErrorGroup.findUnique({ where: { hash: String(req.params.hash) } }) : null;
    if (!group) throw new AdminError(404, "ERROR_GROUP_NOT_FOUND", "Error group not found");
    const perDay = await prisma.$queryRaw<Array<{ b: number; n: bigint }>>`SELECT floor(extract(epoch FROM "ts") / 86400)::float8 AS b, count(*) AS n FROM "SiteEvent" WHERE "type" = 'error' AND "payload"->>'hash' = ${group.hash} GROUP BY 1 ORDER BY 1`;
    res.json({ data: { hash: group.hash, message: group.message, route: group.route, count: group.count, firstSeen: group.firstSeen, lastSeen: group.lastSeen, samples: group.samples, perDay: perDay.map((r) => ({ day: new Date(r.b * DAY), count: num(r.n) })) } });
  }));

  /** Recent activity for one signed-in user, newest first. */
  router.get("/admin/users/:id/journey", ...read, handler(async (req, res) => {
    const id = String(req.params.id);
    if (!z.string().uuid().safeParse(id).success) throw new AdminError(404, "USER_NOT_FOUND", "User not found");
    const events = await prisma.siteEvent.findMany({ where: { userId: id }, orderBy: { ts: "desc" }, take: 200, select: { ts: true, type: true, route: true, app: true, name: true } });
    res.json({ data: events.map((e) => ({ at: e.ts, type: e.type, route: e.route, app: e.app, name: e.name })) });
  }));

  router.get("/admin/site/storage", ...read, handler(async (_req, res) => { res.json({ data: { ...(await storageReport(prisma)), retention: RETENTION } }); }));

  return router;
}
