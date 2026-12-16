import { createHmac, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";

/** The preference each kind of reminder is switched by. */
export const REMINDERS = { contest: "emailContestReminders", streak: "emailStreakReminders" } as const;
export type Reminder = keyof typeof REMINDERS;

const sign = (env: Environment, userId: string, kind: string) => createHmac("sha256", env.CSRF_SECRET!).update(`unsubscribe:${userId}:${kind}`).digest("base64url");

export const unsubscribeUrl = (env: Environment, userId: string, kind: Reminder) =>
  `${env.API_BASE_URL.replace(/\/$/, "")}/email/unsubscribe?token=${userId}.${kind}.${sign(env, userId, kind)}`;

function read(env: Environment, token: unknown): { userId: string; kind: Reminder } | null {
  const [userId, kind, signature, extra] = String(token ?? "").split(".");
  if (!userId || !signature || extra !== undefined || (kind !== "contest" && kind !== "streak")) return null;
  const given = Buffer.from(signature), expected = Buffer.from(sign(env, userId, kind));
  return given.length === expected.length && timingSafeEqual(given, expected) ? { userId, kind } : null;
}

const page = (body: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Email reminders</title><body>${body}</body></html>`;

/* No sign-in: the signed token in the link is the permission, and it can only switch one reminder off. */
export function createEmailRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();

  // Opening the link changes nothing, because mail scanners open links on their own.
  router.get("/email/unsubscribe", (req, res) => {
    const found = read(env, req.query.token);
    if (!found) return void res.status(400).type("html").send(page("<p>This link is not valid.</p>"));
    res.type("html").send(page(`<p>Stop ${found.kind} reminder emails?</p><form method="post" action="?token=${encodeURIComponent(String(req.query.token))}"><button>Unsubscribe</button></form>`));
  });

  router.post("/email/unsubscribe", async (req, res) => {
    const found = read(env, req.query.token);
    if (!found || !(await prisma.user.findUnique({ where: { id: found.userId }, select: { id: true } }))) return void res.status(400).type("html").send(page("<p>This link is not valid.</p>"));
    const { userId } = found;
    const data = { ...((await prisma.userPreference.findUnique({ where: { userId } }))?.data as object ?? {}), [REMINDERS[found.kind]]: false };
    await prisma.userPreference.upsert({ where: { userId }, create: { userId, data }, update: { data } });
    res.type("html").send(page(`<p>You will no longer get ${found.kind} reminder emails. You can switch them back on in System Settings.</p>`));
  });

  return router;
}
