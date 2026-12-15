import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, guards, paginate, pageShape, parse, isMissingSchema, FeatureUnavailableError } from "../../common/http.js";
import { loadAttempts } from "../analytics/activity.js";

const stored = <T>(work: PromiseLike<T>): Promise<T> => Promise.resolve(work).catch((error) => {
  if (isMissingSchema(error)) throw new FeatureUnavailableError("Notifications need a database migration that has not been applied");
  throw error;
});

const publicNotification = (row: any) => ({ id: row.id, type: row.type, title: row.title, body: row.body, data: row.data, read: Boolean(row.readAt), readAt: row.readAt, createdAt: row.createdAt });

/** Everything the signed-in user did, newest first, assembled from stored rows. */
export async function activityFeed(prisma: PrismaClient, userId: string) {
  const [attempts, interviews, practice, focus, ratings] = await Promise.all([
    loadAttempts(prisma, userId),
    prisma.interview.findMany({ where: { userId }, select: { id: true, mode: true, createdAt: true, startedAt: true, completedAt: true, abandonedAt: true }, orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.practiceSession.findMany({ where: { userId }, select: { id: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 100 }).catch(() => []),
    prisma.focusSession.findMany({ where: { userId }, select: { id: true, status: true, actualSec: true, startedAt: true }, orderBy: { startedAt: "desc" }, take: 100 }).catch(() => []),
    prisma.userRatingHistory.findMany({ where: { userId }, select: { id: true, delta: true, ratingAfter: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 100 })
  ]);
  const events = [
    ...attempts.slice(0, 200).map((row) => ({ at: row.createdAt, type: row.kind === "RUN" ? "RUN" : "SUBMISSION", title: `${row.kind === "RUN" ? "Ran" : "Submitted"} ${row.slug}`, detail: row.verdict, ref: { source: row.source, id: row.id } })),
    ...interviews.flatMap((row) => [
      { at: row.createdAt, type: "INTERVIEW_CREATED", title: `Created a ${row.mode.toLowerCase()} interview`, detail: null, ref: { source: "interview", id: row.id } },
      ...(row.startedAt ? [{ at: row.startedAt, type: "INTERVIEW_STARTED", title: "Started an interview", detail: null, ref: { source: "interview", id: row.id } }] : []),
      ...(row.completedAt ? [{ at: row.completedAt, type: "INTERVIEW_COMPLETED", title: "Completed an interview", detail: null, ref: { source: "interview", id: row.id } }] : []),
      ...(row.abandonedAt ? [{ at: row.abandonedAt, type: "INTERVIEW_ABANDONED", title: "Abandoned an interview", detail: null, ref: { source: "interview", id: row.id } }] : [])
    ]),
    ...practice.map((row) => ({ at: row.createdAt, type: "PRACTICE_STARTED", title: "Started a practice session", detail: null, ref: { source: "practice", id: row.id } })),
    ...focus.map((row) => ({ at: row.startedAt, type: "FOCUS", title: "Focus session", detail: row.status, ref: { source: "focus", id: row.id } })),
    ...ratings.map((row) => ({ at: row.createdAt, type: "RATING_CHANGED", title: `Rating ${row.delta >= 0 ? "+" : ""}${row.delta} to ${row.ratingAfter}`, detail: null, ref: { source: "rating", id: row.id } }))
  ];
  return events.sort((a, b) => b.at.getTime() - a.at.getTime());
}

export function createNotificationRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);
  router.param("id", (_req, res, next, id) => (z.string().uuid().safeParse(id).success ? next() : void fail(res, 404, "NOTIFICATION_NOT_FOUND", "Notification not found")));

  router.get("/notifications", auth, async (req, res) => {
    const query = parse(res, z.object({ ...pageShape, unread: z.enum(["true", "false"]).optional() }), req.query);
    if (!query) return;
    const where = { userId: req.user!.id, ...(query.unread === "true" && { readAt: null }) };
    const [items, total] = await stored(Promise.all([
      prisma.notification.findMany({ where, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.limit, take: query.limit }),
      prisma.notification.count({ where })
    ]));
    res.json({ data: { items: items.map(publicNotification), page: query.page, limit: query.limit, total } });
  });

  router.get("/notifications/unread-count", auth, async (req, res) => {
    res.json({ data: { unread: await stored(prisma.notification.count({ where: { userId: req.user!.id, readAt: null } })) } });
  });

  router.post("/notifications/read-all", auth, csrf, async (req, res) => {
    const result = await stored(prisma.notification.updateMany({ where: { userId: req.user!.id, readAt: null }, data: { readAt: new Date() } }));
    res.json({ data: { updated: result.count } });
  });

  router.patch("/notifications/:id/read", auth, csrf, async (req, res) => {
    const where = { id: String(req.params.id), userId: req.user!.id };
    const row = await stored(prisma.notification.findFirst({ where }));
    if (!row) return fail(res, 404, "NOTIFICATION_NOT_FOUND", "Notification not found");
    res.json({ data: publicNotification(row.readAt ? row : await prisma.notification.update({ where: { id: row.id }, data: { readAt: new Date() } })) });
  });

  router.delete("/notifications/:id", auth, csrf, async (req, res) => {
    const result = await stored(prisma.notification.deleteMany({ where: { id: String(req.params.id), userId: req.user!.id } }));
    if (!result.count) return fail(res, 404, "NOTIFICATION_NOT_FOUND", "Notification not found");
    res.json({ data: { deleted: true } });
  });

  // The same feed is reachable from the account and from the notification centre.
  router.get(["/activity", "/users/me/activity"], auth, async (req, res) => {
    const query = parse(res, z.object(pageShape), req.query);
    if (!query) return;
    res.json({ data: paginate(await activityFeed(prisma, req.user!.id), query.page, query.limit) });
  });

  return router;
}
