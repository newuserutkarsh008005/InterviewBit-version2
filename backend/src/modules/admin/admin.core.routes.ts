/*
 * Administration core: runtime switches, the audit log, and user management. See audit.ts for how a write is recorded.
 */
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, pageShape, parse } from "../../common/http.js";
import { actorOf, audited } from "./audit.js";
import { AdminError, handler } from "./errors.js";
import { adminGuards } from "./guard.js";
import { isSettingKey, SETTINGS, settingsFor } from "./settings.js";
import { ROLES, setRole, setStatus } from "./users.service.js";

const uuid = z.string().uuid();
const reason = z.string().trim().min(5, "Give a reason of at least 5 characters").max(1000);

const csvCell = (value: unknown) => {
  let text = value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  // A cell that starts with these is run as a formula by spreadsheets.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};

export function createAdminCoreRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { read, write } = adminGuards(prisma, env);
  const settings = settingsFor(prisma, env);

  /* ---- Runtime switches ---- */
  router.get("/admin/settings", ...read, handler(async (_req, res) => { res.json({ data: await settings.all() }); }));

  router.put("/admin/settings/:key", ...write, handler(async (req, res) => {
    const key = String(req.params.key);
    if (!isSettingKey(key)) throw new AdminError(404, "SETTING_NOT_FOUND", "No such setting");
    const body = parse(res, z.strictObject({ value: SETTINGS[key].schema, reason: reason.optional() }), req.body);
    if (!body) return;
    const before = (await settings.all()).find((item) => item.key === key)!;
    await audited(prisma, actorOf(req), { action: "setting.change", targetType: "setting", targetId: key, summary: `Setting ${key} set to ${body.value}`, before: { value: before.value, source: before.source }, after: { value: body.value }, reason: body.reason },
      (tx) => tx.appSetting.upsert({ where: { key }, create: { key, value: body.value, updatedBy: req.user!.id }, update: { value: body.value, updatedBy: req.user!.id } }));
    settings.forget(key);
    res.json({ data: (await settings.all()).find((item) => item.key === key) });
  }));

  /* ---- Audit log ---- */
  const auditFilter = z.object({
    ...pageShape, actor: uuid.optional(), action: z.string().max(100).optional(), targetType: z.string().max(60).optional(), targetId: z.string().max(100).optional(),
    from: z.coerce.date().optional(), to: z.coerce.date().optional()
  });
  const auditWhere = (q: z.infer<typeof auditFilter>) => ({
    ...(q.actor && { actorId: q.actor }), ...(q.action && { action: { startsWith: q.action } }), ...(q.targetType && { targetType: q.targetType }), ...(q.targetId && { targetId: q.targetId }),
    ...((q.from || q.to) && { createdAt: { ...(q.from && { gte: q.from }), ...(q.to && { lte: q.to }) } })
  });

  router.get("/admin/audit", ...read, handler(async (req, res) => {
    const q = parse(res, auditFilter, req.query); if (!q) return;
    const where = auditWhere(q);
    const [items, total] = await Promise.all([
      prisma.adminAuditLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (q.page - 1) * q.limit, take: q.limit }),
      prisma.adminAuditLog.count({ where })
    ]);
    res.json({ data: { items, page: q.page, limit: q.limit, total } });
  }));

  router.get("/admin/audit/export", ...read, handler(async (req, res) => {
    const q = parse(res, auditFilter.omit({ page: true, limit: true }), req.query); if (!q) return;
    const rows = await prisma.adminAuditLog.findMany({ where: auditWhere({ ...q, page: 1, limit: 1 }), orderBy: { createdAt: "desc" }, take: 5000 });
    const head = ["createdAt", "actorLabel", "action", "targetType", "targetId", "summary", "reason"];
    res.status(200).set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="audit-log.csv"' })
      .send([head.join(","), ...rows.map((row) => head.map((key) => csvCell(key === "createdAt" ? row.createdAt.toISOString() : (row as never)[key])).join(","))].join("\n"));
  }));

  /* ---- Users ---- */
  const safeUser = (user: { id: string; email: string | null; name: string | null; role: string; status: string; rating: number; createdAt: Date; lastLoginAt: Date | null }) =>
    ({ id: user.id, email: user.email, name: user.name, role: user.role, status: user.status, rating: user.rating, createdAt: user.createdAt, lastLoginAt: user.lastLoginAt });

  router.get("/admin/users", ...read, handler(async (req, res) => {
    const q = parse(res, z.object({ ...pageShape, search: z.string().trim().max(100).optional(), role: z.enum(ROLES).optional(), status: z.enum(["ACTIVE", "SUSPENDED"]).optional(), sort: z.enum(["createdAt", "lastLoginAt", "rating"]).default("createdAt") }), req.query);
    if (!q) return;
    const where = {
      ...(q.role && { role: q.role }), ...(q.status && { status: q.status }),
      ...(q.search && { OR: [{ email: { contains: q.search, mode: "insensitive" as const } }, { name: { contains: q.search, mode: "insensitive" as const } }] })
    };
    const [items, total] = await Promise.all([
      prisma.user.findMany({ where, orderBy: [q.sort === "lastLoginAt" ? { lastLoginAt: { sort: "desc" as const, nulls: "last" as const } } : { [q.sort]: "desc" as const }, { id: "asc" as const }], skip: (q.page - 1) * q.limit, take: q.limit }),
      prisma.user.count({ where })
    ]);
    res.json({ data: { items: items.map(safeUser), page: q.page, limit: q.limit, total } });
  }));

  router.get("/admin/users/:id", ...read, handler(async (req, res) => {
    const id = String(req.params.id);
    const user = uuid.safeParse(id).success ? await prisma.user.findUnique({ where: { id } }) : null;
    if (!user) throw new AdminError(404, "USER_NOT_FOUND", "User not found");
    const [submissions, interviews, voice, contests, sessions, recent, trail] = await Promise.all([
      prisma.practiceSubmission.count({ where: { userId: id } }), prisma.interview.count({ where: { userId: id } }), prisma.voiceInterview.count({ where: { userId: id } }),
      prisma.contestAttempt.count({ where: { userId: id } }),
      prisma.refreshSession.findMany({ where: { userId: id, revokedAt: null, expiresAt: { gt: new Date() } }, select: { createdAt: true, expiresAt: true }, orderBy: { createdAt: "desc" }, take: 10 }),
      prisma.practiceSubmission.findMany({ where: { userId: id }, select: { questionSlug: true, kind: true, language: true, verdict: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 10 }),
      prisma.adminAuditLog.findMany({ where: { targetType: "user", targetId: id }, orderBy: { createdAt: "desc" }, take: 10 })
    ]);
    res.json({ data: { ...safeUser(user), bio: user.bio, counts: { practiceSubmissions: submissions, interviews, voiceInterviews: voice, contestAttempts: contests }, activeSessions: sessions, recentSubmissions: recent, adminHistory: trail } });
  }));

  router.patch("/admin/users/:id/role", ...write, handler(async (req, res) => {
    const body = parse(res, z.strictObject({ role: z.enum(ROLES), reason: reason }), req.body); if (!body) return;
    const updated = await setRole(prisma, { userId: String(req.params.id), role: body.role, actor: actorOf(req), reason: body.reason });
    res.json({ data: safeUser(updated) });
  }));

  for (const [path, status] of [["suspend", "SUSPENDED"], ["restore", "ACTIVE"]] as const) {
    router.post(`/admin/users/:id/${path}`, ...write, handler(async (req, res) => {
      const body = parse(res, z.strictObject({ reason }), req.body); if (!body) return;
      const result = await setStatus(prisma, { userId: String(req.params.id), status, actor: actorOf(req), reason: body.reason });
      res.json({ data: { ...safeUser(result.user), sessionsRevoked: result.sessionsRevoked } });
    }));
  }

  return router;
}
