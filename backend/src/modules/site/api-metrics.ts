/*
 * Server-side timing of every API request, by route template and minute. Counts are kept in memory and written once a minute, so a request
 * costs a map update, not a database write. A route is the pattern Express matched (/contests/:id), never the real path with ids in it.
 */
import type { Request, RequestHandler } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { addTo, API_EDGES_MS, emptyBuckets } from "./histogram.js";

type Cell = { minute: Date; method: string; route: string; count: number; errors: number; sumMs: number; buckets: number[] };
const SKIP = /^\/(api\/v1\/telemetry|health)/;

export const routeOf = (req: Request): string => {
  const matched = req.route?.path;
  if (typeof matched !== "string") return "unmatched";
  return `${req.baseUrl}${matched === "/" ? "" : matched}` || "/";
};

export class ApiMetrics {
  private cells = new Map<string, Cell>();
  constructor(private prisma: PrismaClient, private onError: (error: unknown) => void = () => undefined) {}

  record(method: string, route: string, status: number, ms: number, at = new Date()) {
    const minute = new Date(Math.floor(at.getTime() / 60_000) * 60_000);
    const key = `${minute.getTime()}|${method}|${route}`;
    let cell = this.cells.get(key);
    if (!cell) { cell = { minute, method, route, count: 0, errors: 0, sumMs: 0, buckets: emptyBuckets(API_EDGES_MS) }; this.cells.set(key, cell); }
    cell.count++; cell.sumMs += ms; if (status >= 500) cell.errors++;
    addTo(cell.buckets, API_EDGES_MS, ms);
  }

  middleware(): RequestHandler {
    return (req, res, next) => {
      const started = process.hrtime.bigint();
      res.on("finish", () => {
        if (SKIP.test(req.originalUrl)) return;
        this.record(req.method, routeOf(req), res.statusCode, Number(process.hrtime.bigint() - started) / 1e6);
      });
      next();
    };
  }

  /** Writes what has been counted and forgets it. Several instances can write the same minute: the counts are added, not replaced. */
  async flush() {
    const batch = [...this.cells.values()];
    this.cells.clear();
    for (const cell of batch) {
      try {
        await this.prisma.$executeRaw`
          INSERT INTO "ApiMetricMinute" ("minute", "method", "route", "count", "errors", "sumMs", "buckets")
          VALUES (${cell.minute}, ${cell.method}, ${cell.route}, ${cell.count}, ${cell.errors}, ${cell.sumMs}, ${cell.buckets}::int[])
          ON CONFLICT ("minute", "method", "route") DO UPDATE SET
            "count" = "ApiMetricMinute"."count" + EXCLUDED."count",
            "errors" = "ApiMetricMinute"."errors" + EXCLUDED."errors",
            "sumMs" = "ApiMetricMinute"."sumMs" + EXCLUDED."sumMs",
            "buckets" = (SELECT array_agg(a + b ORDER BY i) FROM unnest("ApiMetricMinute"."buckets", EXCLUDED."buckets") WITH ORDINALITY AS t(a, b, i))`;
      } catch (error) { this.onError(error); }
    }
  }

  /** Starts the once-a-minute write. Returns a function that stops it and writes what is left. */
  start(every = 60_000) {
    const timer = setInterval(() => void this.flush(), every);
    timer.unref();
    return async () => { clearInterval(timer); await this.flush(); };
  }
}
