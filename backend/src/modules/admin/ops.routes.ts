/*
 * Operations: AI and voice usage, failures that need a person, and announcements. Usage reads only counts and timings, never what was said.
 * An announcement is two steps: preview shows how many people it would reach, and sending must repeat that number, so a wrong audience is
 * caught before anyone is notified.
 */
import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Prisma, type PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { pageShape, parse } from "../../common/http.js";
import { actorOf, audited, type Tx } from "./audit.js";
import { AdminError, handler } from "./errors.js";
import { adminGuards } from "./guard.js";

const DAY = 86_400_000;
const RANGES = { "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY, "90d": 90 * DAY } as const;
const num = (value: unknown) => Number(value ?? 0);
const BATCH = 1000;
const MAX_RECIPIENTS = 100_000;

const audience = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("everyone") }),
  z.strictObject({ kind: z.literal("company"), companySlug: z.string().min(1).max(100) }),
  z.strictObject({ kind: z.literal("contest"), contestId: z.string().uuid() })
]);
const message = { title: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(2000), audience };

export function createAdminOpsRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { read, write } = adminGuards(prisma, env);

  router.get("/admin/ai/usage", ...read, handler(async (req, res) => {
    const q = parse(res, z.object({ range: z.enum(["24h", "7d", "30d", "90d"]).default("7d") }), req.query); if (!q) return;
    const from = new Date(Date.now() - RANGES[q.range]);
    const features = await prisma.$queryRaw<Array<{ feature: string; calls: bigint; failures: bigint; avg: number | null; p95: number | null; input: bigint | null; output: bigint | null }>>`
      SELECT "feature", count(*) AS calls, count(*) FILTER (WHERE NOT "ok") AS failures, avg("durationMs") AS avg,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY "durationMs") AS p95, sum("inputTokens") AS input, sum("outputTokens") AS output
      FROM "AiCallLog" WHERE "createdAt" >= ${from} GROUP BY 1 ORDER BY calls DESC`;
    const errors = await prisma.$queryRaw<Array<{ feature: string; code: string; n: bigint }>>`
      SELECT "feature", coalesce("errorCode", 'UNKNOWN') AS code, count(*) AS n FROM "AiCallLog" WHERE "createdAt" >= ${from} AND NOT "ok" GROUP BY 1, 2 ORDER BY n DESC`;
    const seconds = Prisma.raw(String(DAY / 1000));
    const daily = await prisma.$queryRaw<Array<{ b: number; calls: bigint; failures: bigint }>>(Prisma.sql`
      SELECT floor(extract(epoch FROM "createdAt") / ${seconds})::float8 AS b, count(*) AS calls, count(*) FILTER (WHERE NOT "ok") AS failures FROM "AiCallLog" WHERE "createdAt" >= ${from} GROUP BY 1 ORDER BY 1`);
    const voice = await prisma.$queryRaw<Array<{ status: string; n: bigint }>>`SELECT "status"::text AS status, count(*) AS n FROM "VoiceInterview" WHERE "createdAt" >= ${from} GROUP BY 1`;
    const turns = await prisma.voiceTurn.count({ where: { createdAt: { gte: from } } });
    const calls = features.reduce((s, f) => s + num(f.calls), 0), failed = features.reduce((s, f) => s + num(f.failures), 0);
    res.json({ data: {
      range: q.range, totals: { calls, failures: failed, failureRate: calls ? Math.round((failed / calls) * 10000) / 10000 : 0, inputTokens: features.reduce((s, f) => s + num(f.input), 0), outputTokens: features.reduce((s, f) => s + num(f.output), 0) },
      features: features.map((f) => ({ feature: f.feature, calls: num(f.calls), failures: num(f.failures), avgMs: Math.round(f.avg ?? 0), p95Ms: Math.round(f.p95 ?? 0), inputTokens: num(f.input), outputTokens: num(f.output), errors: Object.fromEntries(errors.filter((e) => e.feature === f.feature).map((e) => [e.code, num(e.n)])) })),
      days: daily.map((d) => ({ day: new Date(d.b * DAY).toISOString().slice(0, 10), calls: num(d.calls), failures: num(d.failures) })),
      failuresByCode: [...errors.reduce((m, e) => m.set(e.code, (m.get(e.code) ?? 0) + num(e.n)), new Map<string, number>())].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count),
      voice: { started: voice.reduce((n, v) => n + num(v.n), 0), finished: num(voice.find((v) => v.status === "FINISHED")?.n), sessions: Object.fromEntries(voice.map((v) => [v.status, num(v.n)])), turns },
      note: "Counts and timings only. Prompts and answers are never stored."
    } });
  }));

  /** Failed AI evaluations, newest first, as rows the console can show. Retrying one uses POST /admin/evaluations/{id}/retry. Never includes results. */
  router.get("/admin/failures", ...read, handler(async (req, res) => {
    const q = parse(res, z.object({ ...pageShape, code: z.string().max(60).optional() }), req.query); if (!q) return;
    const where = { status: "FAILED" as const, ...(q.code && { failureCode: q.code }) };
    const [rows, total, byCode] = await Promise.all([
      prisma.aiEvaluation.findMany({ where, orderBy: { requestedAt: "desc" }, skip: (q.page - 1) * q.limit, take: q.limit, select: { id: true, kind: true, failureCode: true, attempts: true, manualRetries: true, requestedAt: true, completedAt: true, questionSlug: true } }),
      prisma.aiEvaluation.count({ where }),
      prisma.aiEvaluation.groupBy({ by: ["failureCode"], where: { status: "FAILED" }, _count: { _all: true } })
    ]);
    const items = rows.map((r) => ({
      id: r.id, kind: "ai_evaluation", ref: r.id, at: r.completedAt ?? r.requestedAt, failureCode: r.failureCode, attempts: r.attempts, manualRetries: r.manualRetries,
      summary: `${r.kind === "INTERVIEW" ? "Interview" : "Practice"} evaluation failed: ${r.failureCode ?? "unknown reason"} after ${r.attempts} attempt${r.attempts === 1 ? "" : "s"}${r.questionSlug ? ` (${r.questionSlug})` : ""}`
    }));
    res.json({ data: { items, page: q.page, limit: q.limit, total, byCode: Object.fromEntries(byCode.map((c) => [c.failureCode ?? "UNKNOWN", c._count._all])) } });
  }));

  /* ---- Announcements ---- */
  const recipientsWhere = (a: z.infer<typeof audience>) => ({
    status: "ACTIVE",
    ...(a.kind === "company" && { targetCompanies: { some: { companySlug: a.companySlug } } }),
    ...(a.kind === "contest" && { contestRegistrations: { some: { contestId: a.contestId } } })
  });

  /** One route for both steps. With dryRun it only counts; sending must repeat the count (expectedRecipients), so a wrong audience is caught first. */
  router.post("/admin/announcements", ...write, handler(async (req, res) => {
    const body = parse(res, z.union([z.strictObject({ ...message, dryRun: z.literal(true) }), z.strictObject({ ...message, expectedRecipients: z.number().int().min(0) })]), req.body); if (!body) return;
    const where = recipientsWhere(body.audience) as never;
    const now = await prisma.user.count({ where });
    if ("dryRun" in body) return void res.json({ data: { recipients: now, max: MAX_RECIPIENTS } });
    if (now !== body.expectedRecipients) throw new AdminError(409, "RECIPIENT_COUNT_CHANGED", `This would reach ${now} people, not ${body.expectedRecipients}. Preview again and confirm the new number.`, { recipients: now });
    if (now === 0) throw new AdminError(422, "NO_RECIPIENTS", "No one matches this audience");
    if (now > MAX_RECIPIENTS) throw new AdminError(422, "TOO_MANY_RECIPIENTS", `An announcement can reach at most ${MAX_RECIPIENTS} people`);
    const announcementId = randomUUID();
    const sent = await audited(prisma, actorOf(req), (count) => ({ action: "announcement.send", targetType: "announcement", targetId: announcementId, summary: `Sent "${body.title}" to ${count} people`, after: { title: body.title, audience: body.audience, recipients: count } }), async (tx: Tx) => {
      // Read and written in pages, all inside the one transaction: either everyone is told and the announcement is recorded, or nobody is.
      let cursor: string | undefined; let count = 0;
      for (;;) {
        const users = await tx.user.findMany({ where, orderBy: { id: "asc" }, take: BATCH, ...(cursor && { cursor: { id: cursor }, skip: 1 }), select: { id: true } });
        if (!users.length) break;
        await tx.notification.createMany({ data: users.map((u) => ({ id: randomUUID(), userId: u.id, type: "ANNOUNCEMENT", title: body.title, body: body.body, data: { announcementId } })) });
        count += users.length; cursor = users[users.length - 1]!.id;
      }
      await tx.announcement.create({ data: { id: announcementId, title: body.title, body: body.body, audience: body.audience, createdBy: req.user!.id, recipients: count } });
      return count;
    }, { timeout: 120_000 });
    res.status(201).json({ data: { id: announcementId, title: body.title, body: body.body, audience: body.audience, recipients: sent, createdAt: new Date() } });
  }));

  router.get("/admin/announcements", ...read, handler(async (req, res) => {
    const q = parse(res, z.object(pageShape), req.query); if (!q) return;
    const [items, total] = await Promise.all([prisma.announcement.findMany({ orderBy: { createdAt: "desc" }, skip: (q.page - 1) * q.limit, take: q.limit }), prisma.announcement.count()]);
    res.json({ data: { items, page: q.page, limit: q.limit, total } });
  }));

  return router;
}
