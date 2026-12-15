/*
 * POST /telemetry/events, the one public analytics endpoint. It cannot change anything an account owns, so it needs no CSRF token; instead it is
 * tightly bounded: 8 KB, 20 events, a fixed schema, bots ignored, rate limited by the app, and it always answers without telling a client why.
 */
import express, { Router } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail } from "../../common/http.js";
import { settingsFor } from "../admin/settings.js";
import { verifyAccessToken } from "../auth/tokens.js";
import { batch, MAX_BATCH_BYTES } from "./events.js";
import { ingest } from "./ingest.js";
import { isBot, ownHostsOf } from "./sanitize.js";

export function createTelemetryRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const settings = settingsFor(prisma, env);
  const ownHosts = ownHostsOf(env.CORS_ORIGINS);

  // navigator.sendBeacon sends text/plain without a CORS preflight, so that body is parsed here; ordinary JSON is parsed by the app.
  router.post("/events", express.text({ type: "text/plain", limit: MAX_BATCH_BYTES + 1 }), async (req, res) => {
    const raw = typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {});
    if (Number(req.get("content-length") ?? 0) > MAX_BATCH_BYTES || Buffer.byteLength(raw) > MAX_BATCH_BYTES) return void fail(res, 413, "PAYLOAD_TOO_LARGE", "Too much data in one request");
    try {
      if (isBot(req.get("user-agent")) || !(await settings.bool("site_analytics_enabled"))) return void res.status(204).end();
      let json: unknown;
      try { json = typeof req.body === "string" ? JSON.parse(req.body) : req.body; } catch { return void res.status(204).end(); }
      const parsed = batch.safeParse(json);
      if (!parsed.success) return void res.status(204).end();

      const token = req.get("authorization")?.match(/^Bearer (.+)$/i)?.[1] ?? req.cookies?.access_token;
      let userId: string | null = null;
      if (token) { try { userId = verifyAccessToken(env, token).sub; } catch { /* a stale token is just an anonymous visitor */ } }
      const country = [req.get("x-vercel-ip-country"), req.get("cf-ipcountry")].map((value) => value?.toUpperCase()).find((value) => value && /^[A-Z]{2}$/.test(value)) ?? null;
      const anonymous = req.get("dnt") === "1" || req.get("sec-gpc") === "1";
      await ingest(prisma, parsed.data, { agent: req.get("user-agent")!, country, userId, anonymous, ownHosts });
    } catch {
      // Analytics must never be the reason a page misbehaves: a storage failure is swallowed, not shown.
    }
    res.status(204).end();
  });

  return router;
}
