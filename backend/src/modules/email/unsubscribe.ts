import { createHmac, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";

/** The preference each kind of optional email is switched by. */
export const REMINDERS = { contest: "emailContestReminders", streak: "emailStreakReminders", announcement: "emailAnnouncements" } as const;
export type Reminder = keyof typeof REMINDERS;
const NAMES: Record<Reminder, string> = { contest: "contest reminder", streak: "streak reminder", announcement: "announcement" };

/** Those of `userIds` who have not switched this kind off. It is on until they do. */
export async function wanting(prisma: PrismaClient, userIds: string[], kind: Reminder) {
  const rows = await prisma.userPreference.findMany({ where: { userId: { in: userIds } } });
  const off = new Set(rows.filter((row) => (row.data as any)?.[REMINDERS[kind]] === false).map((row) => row.userId));
  return userIds.filter((id) => !off.has(id));
}

const sign = (env: Environment, userId: string, kind: string) => createHmac("sha256", env.CSRF_SECRET!).update(`unsubscribe:${userId}:${kind}`).digest("base64url");

export const unsubscribeUrl = (env: Environment, userId: string, kind: Reminder) =>
  `${env.API_BASE_URL.replace(/\/$/, "")}/email/unsubscribe?token=${userId}.${kind}.${sign(env, userId, kind)}`;

function read(env: Environment, token: unknown): { userId: string; kind: Reminder } | null {
  const [userId, kind, signature, extra] = String(token ?? "").split(".");
  if (!userId || !signature || extra !== undefined || !kind || !Object.hasOwn(REMINDERS, kind)) return null;
  const given = Buffer.from(signature), expected = Buffer.from(sign(env, userId, kind));
  return given.length === expected.length && timingSafeEqual(given, expected) ? { userId, kind: kind as Reminder } : null;
}

const page = (body: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Email reminders</title><body>${body}</body></html>`;

/* No sign-in: the signed token in the link is the permission, and it can only switch one reminder off. */
export function createEmailRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();

  // Opening the link changes nothing, because mail scanners open links on their own.
  router.get("/email/unsubscribe", (req, res) => {
    const found = read(env, req.query.token);
    if (!found) return void res.status(400).type("html").send(page("<p>This link is not valid.</p>"));
    res.type("html").send(page(`<p>Stop ${NAMES[found.kind]} emails?</p><form method="post" action="?token=${encodeURIComponent(String(req.query.token))}"><button>Unsubscribe</button></form>`));
  });

  router.post("/email/unsubscribe", async (req, res) => {
    const found = read(env, req.query.token);
    if (!found || !(await prisma.user.findUnique({ where: { id: found.userId }, select: { id: true } }))) return void res.status(400).type("html").send(page("<p>This link is not valid.</p>"));
    const { userId } = found;
    const data = { ...((await prisma.userPreference.findUnique({ where: { userId } }))?.data as object ?? {}), [REMINDERS[found.kind]]: false };
    await prisma.userPreference.upsert({ where: { userId }, create: { userId, data }, update: { data } });
    res.type("html").send(page(`<p>You will no longer get ${NAMES[found.kind]} emails. You can switch them back on in System Settings.</p>`));
  });

  return router;
}
