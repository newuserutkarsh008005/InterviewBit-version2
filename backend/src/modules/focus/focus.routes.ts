import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, guards, pageShape, parse, isMissingSchema, FeatureUnavailableError } from "../../common/http.js";
import { findActive } from "../questions/bank.js";

const stored = <T>(work: PromiseLike<T>): Promise<T> => Promise.resolve(work).catch((error) => {
  if (isMissingSchema(error)) throw new FeatureUnavailableError("Focus sessions need a database migration that has not been applied");
  throw error;
});
const publicFocus = (row: any, now = new Date()) => ({
  id: row.id, status: row.status, plannedSec: row.plannedSec, label: row.label, questionSlug: row.questionSlug, startedAt: row.startedAt, endedAt: row.endedAt,
  elapsedSec: row.actualSec ?? Math.max(0, Math.round((now.getTime() - row.startedAt.getTime()) / 1000))
});

export function createFocusRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);
  router.param("id", (_req, res, next, id) => (z.string().uuid().safeParse(id).success ? next() : void fail(res, 404, "FOCUS_SESSION_NOT_FOUND", "Focus session not found")));
  const own = (userId: string, id: string) => stored(prisma.focusSession.findFirst({ where: { id, userId } }));

  router.get("/sessions", auth, async (req, res) => {
    const query = parse(res, z.object({ ...pageShape, status: z.enum(["ACTIVE", "COMPLETED", "ABANDONED"]).optional() }), req.query);
    if (!query) return;
    const where = { userId: req.user!.id, ...(query.status && { status: query.status }) };
    const [items, total] = await stored(Promise.all([
      prisma.focusSession.findMany({ where, orderBy: { startedAt: "desc" }, skip: (query.page - 1) * query.limit, take: query.limit }),
      prisma.focusSession.count({ where })
    ]));
    res.json({ data: { items: items.map((row) => publicFocus(row)), page: query.page, limit: query.limit, total } });
  });

  router.post("/sessions", auth, csrf, async (req, res) => {
    const body = parse(res, z.strictObject({ plannedSec: z.number().int().min(60).max(14_400), label: z.string().trim().min(1).max(100).optional(), questionSlug: z.string().max(200).optional() }), req.body);
    if (!body) return;
    if (body.questionSlug && !(await findActive(prisma, body.questionSlug))) return fail(res, 404, "QUESTION_NOT_FOUND", "Question not found");
    const userId = req.user!.id;
    if (await stored(prisma.focusSession.findFirst({ where: { userId, status: "ACTIVE" } }))) return fail(res, 409, "FOCUS_SESSION_ACTIVE", "A focus session is already running");
    res.status(201).json({ data: publicFocus(await prisma.focusSession.create({ data: { id: randomUUID(), userId, ...body } })) });
  });

  router.get("/sessions/:id", auth, async (req, res) => {
    const row = await own(req.user!.id, String(req.params.id));
    if (!row) return fail(res, 404, "FOCUS_SESSION_NOT_FOUND", "Focus session not found");
    res.json({ data: publicFocus(row) });
  });

  for (const [action, status] of [["complete", "COMPLETED"], ["abandon", "ABANDONED"]] as const) {
    router.post(`/sessions/:id/${action}`, auth, csrf, async (req, res) => {
      const userId = req.user!.id, id = String(req.params.id);
      const row = await own(userId, id);
      if (!row) return fail(res, 404, "FOCUS_SESSION_NOT_FOUND", "Focus session not found");
      if (row.status !== "ACTIVE") return fail(res, 409, "FOCUS_SESSION_ENDED", `This focus session is already ${row.status.toLowerCase()}`);
      const now = new Date();
      const moved = await prisma.focusSession.updateMany({ where: { id, userId, status: "ACTIVE" }, data: { status, endedAt: now, actualSec: Math.round((now.getTime() - row.startedAt.getTime()) / 1000) } });
      if (!moved.count) return fail(res, 409, "FOCUS_SESSION_ENDED", "This focus session has already ended");
      res.json({ data: publicFocus((await own(userId, id))!) });
    });
  }

  router.get("/analytics", auth, async (req, res) => {
    const query = parse(res, z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }), req.query);
    if (!query) return;
    const since = new Date(Date.now() - (query.days - 1) * 86_400_000);
    since.setUTCHours(0, 0, 0, 0);
    const rows = await stored(prisma.focusSession.findMany({ where: { userId: req.user!.id, startedAt: { gte: since }, status: { not: "ACTIVE" } }, orderBy: { startedAt: "asc" } }));
    const done = rows.filter((row) => row.status === "COMPLETED");
    const days = new Map<string, { date: string; sessions: number; focusedSec: number }>();
    for (const row of done) {
      const key = row.startedAt.toISOString().slice(0, 10);
      const entry = days.get(key) ?? { date: key, sessions: 0, focusedSec: 0 };
      entry.sessions++; entry.focusedSec += row.actualSec ?? 0;
      days.set(key, entry);
    }
    const focused = done.reduce((sum, row) => sum + (row.actualSec ?? 0), 0);
    res.json({
      data: {
        windowDays: query.days, timezone: "UTC", completed: done.length, abandoned: rows.length - done.length,
        completionRate: rows.length ? done.length / rows.length : null, focusedSec: focused,
        averageSessionSec: done.length ? Math.round(focused / done.length) : null, days: [...days.values()]
      }
    });
  });

  return router;
}
