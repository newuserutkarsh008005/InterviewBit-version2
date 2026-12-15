/*
 * Turns one validated batch into stored rows. Privacy lives here: no address, no query string, nothing typed by the user is kept; a visitor who
 * sent Do Not Track or Global Privacy Control keeps no identifiers at all; high-volume performance events are sampled.
 */
import type { PrismaClient } from "../../generated/prisma/client.js";
import { cleanMessage, describeAgent, errorHash, hostOnly, normalizeRoute, share } from "./sanitize.js";
import type { Batch } from "./events.js";

export const SAMPLE = { vital: 0.25, api: 0.25 } as const;
const ERRORS_PER_BATCH = 5;

export type Context = { agent: string; country: string | null; userId: string | null; anonymous: boolean; ownHosts: Set<string> };

const sampled = (kind: keyof typeof SAMPLE, sessionId: string | undefined) => (sessionId ? share(`${kind}:${sessionId}`) : Math.random()) < SAMPLE[kind];

export async function ingest(prisma: PrismaClient, batch: Batch, ctx: Context): Promise<number> {
  const device = describeAgent(ctx.agent);
  // Do Not Track / Global Privacy Control: the event is counted, but nothing links it to a visitor, a session or an account.
  const visitorId = ctx.anonymous ? null : batch.visitorId ?? null;
  const sessionId = ctx.anonymous ? null : batch.sessionId ?? null;
  const userId = ctx.anonymous ? null : ctx.userId;
  const common = { visitorId, sessionId, userId, country: ctx.country, device: device.device, browser: device.browser, os: device.os };
  const rows: Array<Record<string, unknown>> = [];
  const errors: Array<{ route: string | null; message: string }> = [];

  for (const event of batch.events) {
    switch (event.type) {
      case "page_view": {
        const route = normalizeRoute(event.route); if (!route) break;
        // The visit's referrer and campaign are sent once per batch and belong to its page views.
        const host = hostOnly(batch.context?.referrerHost, ctx.ownHosts);
        const utm = batch.context?.utm && Object.keys(batch.context.utm).length ? { utm: batch.context.utm } : undefined;
        rows.push({ ...common, type: "pageview", route, referrerHost: host, payload: utm });
        break;
      }
      case "pageleave": { const route = normalizeRoute(event.route); if (route) rows.push({ ...common, type: "pageleave", route, durationMs: event.durationMs }); break; }
      case "app_open": if (!ctx.anonymous) rows.push({ ...common, type: "app_open", app: event.app }); break;
      case "app_close": if (!ctx.anonymous) rows.push({ ...common, type: "app_close", app: event.app, durationMs: event.durationMs }); break;
      case "feature": if (!ctx.anonymous) rows.push({ ...common, type: "feature", name: event.name }); break;
      case "vital": {
        const route = normalizeRoute(event.route);
        if (route && sampled("vital", sessionId ?? undefined)) rows.push({ ...common, type: "vital", route, metric: event.metric, value: event.value });
        break;
      }
      case "api_timing": {
        const route = normalizeRoute(event.route);
        if (route && sampled("api", sessionId ?? undefined)) rows.push({ ...common, type: "api", route, name: event.method, durationMs: event.durationMs, payload: { status: event.status } });
        break;
      }
      case "error": {
        if (errors.length >= ERRORS_PER_BATCH) break;
        const route = event.route ? normalizeRoute(event.route) : null;
        const message = cleanMessage(event.message);
        if (message) { errors.push({ route, message }); rows.push({ ...common, type: "error", route, payload: { hash: errorHash(message, route) } }); }
        break;
      }
    }
  }
  if (rows.length) await prisma.siteEvent.createMany({ data: rows as never });
  for (const { route, message } of errors) await recordError(prisma, route, message);
  return rows.length;
}

const SAMPLES_KEPT = 20;
async function recordError(prisma: PrismaClient, route: string | null, message: string) {
  const hash = errorHash(message, route);
  const now = new Date();
  const existing = await prisma.clientErrorGroup.findUnique({ where: { hash } });
  if (!existing) {
    try { await prisma.clientErrorGroup.create({ data: { hash, message, route, firstSeen: now, lastSeen: now, count: 1, samples: [now.toISOString()] } }); return; }
    catch { /* another request created it first: fall through and count this one */ }
  }
  const samples = Array.isArray(existing?.samples) ? (existing!.samples as string[]) : [];
  await prisma.clientErrorGroup.update({ where: { hash }, data: { lastSeen: now, count: { increment: 1 }, samples: [...samples, now.toISOString()].slice(-SAMPLES_KEPT) } });
}
