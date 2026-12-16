/*
 * The administrator's own emails to users: /admin/email. Count first, test to yourself, then send; every send is recorded in the audit log.
 * Sending runs after the response. EmailLog holds one row per (user, send id), so repeating a send never gives anyone a second copy.
 */
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { parse } from "../../common/http.js";
import { actorOf, audited } from "../admin/audit.js";
import { audience, recipientsWhere } from "../admin/audience.js";
import { AdminError, handler } from "../admin/errors.js";
import { adminGuards } from "../admin/guard.js";
import { compose, deliver } from "./jobs.js";
import { createMailer, type Mailer } from "./mailer.js";
import { unsubscribeUrl, wanting } from "./unsubscribe.js";

const KIND = "announcement";
const body = z.strictObject({
  id: z.string().uuid(),
  subject: z.string().trim().min(1).max(150),
  message: z.string().trim().min(1).max(4000),
  audience,
  test: z.boolean().optional(),
  dryRun: z.boolean().optional(),
  expectedRecipients: z.number().int().min(1).optional()
});

export function createAdminEmailRouter(prisma: PrismaClient, env: Environment, mailer: Mailer | null = createMailer(env)) {
  const router = Router();
  const { read, write } = adminGuards(prisma, env);

  /** What is left of the provider's daily allowance, going by the emails this app has tried today (UTC). */
  const remaining = async () => Math.max(0, env.EMAIL_DAILY_LIMIT - await prisma.emailLog.count({ where: { attemptedAt: { gte: new Date(new Date().toISOString().slice(0, 10)) } } }));

  async function recipientsOf(id: string, to: z.infer<typeof audience>) {
    const users = await prisma.user.findMany({
      where: { ...recipientsWhere(to), email: { not: null }, emails: { none: { kind: KIND, key: id, sentAt: { not: null } } } },
      select: { id: true, email: true, name: true }
    });
    const allowed = new Set(await wanting(prisma, users.map((user) => user.id), "announcement"));
    return users.filter((user) => allowed.has(user.id));
  }

  router.get("/admin/email", ...read, handler(async (_req, res) => {
    const sends = await prisma.adminAuditLog.findMany({ where: { action: "email.send" }, orderBy: { createdAt: "desc" }, take: 20 });
    const delivered = await prisma.emailLog.groupBy({ by: ["key"], where: { kind: KIND, key: { in: sends.map((row) => row.targetId!) }, sentAt: { not: null } }, _count: true });
    const counts = new Map(delivered.map((row) => [row.key, row._count]));
    res.json({
      data: {
        configured: Boolean(mailer), dailyLimit: env.EMAIL_DAILY_LIMIT, remaining: await remaining(),
        history: sends.map((row) => ({ id: row.targetId!, createdAt: row.createdAt, subject: String((row.after as any)?.subject ?? ""), recipients: Number((row.after as any)?.recipients ?? 0), delivered: counts.get(row.targetId!) ?? 0 }))
      }
    });
  }));

  router.post("/admin/email", ...write, handler(async (req, res) => {
    const input = parse(res, body, req.body); if (!input) return;
    const { id, subject, message, audience: to, test, dryRun, expectedRecipients } = input;
    if (dryRun) return void res.json({ data: { recipients: (await recipientsOf(id, to)).length, remaining: await remaining() } });
    if (!mailer) throw new AdminError(503, "EMAIL_NOT_CONFIGURED", "Email is not set up on this server");
    const paragraphs = message.split(/\n\s*\n/);

    if (test) {
      const me = req.user!.email;
      if (!me) throw new AdminError(422, "NO_ADDRESS", "Your account has no email address");
      // exactly what a recipient gets, unsubscribe link included; only the subject line says it is a test
      const stop = unsubscribeUrl(env, req.user!.id, "announcement");
      const email = compose(env, { id: req.user!.id, email: me, name: (req.user as any).name ?? null }, subject, paragraphs, "", "Open InterviewBit", stop);
      await mailer({ ...email, subject: `[Test] ${subject}`, to: me, idempotencyKey: `test/${id}/${Date.now()}` }).catch((error: Error) => { throw new AdminError(502, "EMAIL_FAILED", error.message); });
      return void res.json({ data: { recipients: 1 } });
    }

    // The unsubscribe link in each email has to work for the person reading it.
    if (env.NODE_ENV !== "test" && /\/\/(localhost|127\.0\.0\.1)/.test(env.API_BASE_URL)) throw new AdminError(409, "LOCAL_SERVER", "Send from the live site: the unsubscribe links from this server would only work on your computer");
    const users = await recipientsOf(id, to);
    if (!users.length) throw new AdminError(422, "NO_RECIPIENTS", "Nobody would receive this");
    if (users.length !== expectedRecipients) throw new AdminError(409, "RECIPIENT_COUNT_CHANGED", `The number of recipients is now ${users.length}. Preview again`);
    const left = await remaining();
    if (users.length > left) throw new AdminError(409, "DAILY_LIMIT", `Only ${left} emails are left today`);
    await audited(prisma, actorOf(req), { action: "email.send", targetType: "email", targetId: id, summary: `Emailed ${users.length} user(s): ${subject}`, after: { subject, message, recipients: users.length } }, async () => null);
    res.status(202).json({ data: { recipients: users.length } });

    const context = { prisma, env, send: mailer, now: new Date() };
    void (async () => {
      for (const user of users) {
        const stop = unsubscribeUrl(env, user.id, "announcement");
        await deliver(context, user, KIND, id, compose(env, user, subject, paragraphs, "", "Open InterviewBit", stop), stop);
      }
    })().catch(() => undefined); // what was not delivered shows in the history
  }));

  return router;
}
