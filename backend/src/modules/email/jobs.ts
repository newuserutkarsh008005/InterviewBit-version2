/*
 * The three emails: welcome, contest reminder and streak reminder. Each run looks for who is due, so a missed run is caught by the next one.
 * EmailLog holds one row per (user, kind, key), which is what stops a second copy.
 */
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { graded, loadAttempts, streaks } from "../analytics/activity.js";
import type { Mailer } from "./mailer.js";
import { REMINDERS, unsubscribeUrl, type Reminder } from "./unsubscribe.js";

const DAY = 86_400_000;
const RETRY_AFTER_MS = 5 * 60_000;
export const CONTEST_LEAD_MS = 60 * 60_000;
/** 19:00 in India (13:30 UTC). */
const STREAK_FROM_MINUTE_UTC = 13 * 60 + 30;

type Person = { id: string; email: string | null; name: string | null };
const PERSON = { id: true, email: true, name: true } as const;
const reachable = { status: "ACTIVE", email: { not: null } } as const;
type Context = { prisma: PrismaClient; env: Environment; send: Mailer; now: Date };

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function compose(env: Environment, person: Person, subject: string, lines: string[], path: string, action: string, stop?: string) {
  const link = `${env.FRONTEND_URL.replace(/\/$/, "")}${path}`;
  const paragraphs = [`Hi ${person.name?.split(" ")[0] || "there"},`, ...lines];
  return {
    subject,
    text: [...paragraphs, `${action}: ${link}`, ...(stop ? [`Unsubscribe: ${stop}`] : [])].join("\n\n"),
    html: `${paragraphs.map((p) => `<p>${escape(p)}</p>`).join("")}<p><a href="${escape(link)}">${escape(action)}</a></p>${stop ? `<p style="font-size:12px"><a href="${escape(stop)}">Unsubscribe from these reminders</a></p>` : ""}`
  };
}

/** Takes the right to send this email now: a new row, or an earlier failure that may be tried again. */
async function claim({ prisma, env, now }: Context, id: { userId: string; kind: string; key: string }) {
  const created = await prisma.emailLog.createMany({ data: [{ ...id, attemptedAt: now }], skipDuplicates: true });
  if (created.count) return true;
  const retried = await prisma.emailLog.updateMany({
    where: { ...id, sentAt: null, attempts: { lte: env.JOB_MAX_RETRIES }, attemptedAt: { lte: new Date(now.getTime() - RETRY_AFTER_MS) } },
    data: { attempts: { increment: 1 }, attemptedAt: now }
  });
  return retried.count === 1;
}

async function deliver(context: Context, person: Person, kind: string, key: string, message: ReturnType<typeof compose>, stop?: string) {
  const id = { userId: person.id, kind, key };
  if (!person.email || !(await claim(context, id))) return 0;
  try {
    await context.send({ ...message, to: person.email, idempotencyKey: `${kind}/${key}/${person.id}`, ...(stop && { unsubscribeUrl: stop }) });
  } catch {
    return 0; // the row stays unsent and is tried again
  }
  await context.prisma.emailLog.update({ where: { userId_kind_key: id }, data: { sentAt: context.now } });
  return 1;
}

/** Those of `userIds` who have not switched this reminder off. It is on until they do. */
async function wanting(prisma: PrismaClient, userIds: string[], kind: Reminder) {
  const rows = await prisma.userPreference.findMany({ where: { userId: { in: userIds } } });
  const off = new Set(rows.filter((row) => (row.data as any)?.[REMINDERS[kind]] === false).map((row) => row.userId));
  return userIds.filter((id) => !off.has(id));
}

/** Accounts made in the last day, so switching email on does not greet everyone who joined before. */
async function welcome(context: Context) {
  const { prisma, env, now } = context;
  const users = await prisma.user.findMany({ where: { ...reachable, createdAt: { gt: new Date(now.getTime() - DAY) }, emails: { none: { kind: "welcome", sentAt: { not: null } } } }, select: PERSON });
  let sent = 0;
  for (const user of users) {
    sent += await deliver(context, user, "welcome", "once", compose(env, user, "Welcome to InterviewBit",
      ["Your account is ready.", "Pick a problem and submit a solution to start your streak."], "/questions", "Browse problems"));
  }
  return sent;
}

async function contestReminders(context: Context) {
  const { prisma, env, now } = context;
  const contests = await prisma.contest.findMany({
    where: { status: "PUBLISHED", startsAt: { gt: now, lte: new Date(now.getTime() + CONTEST_LEAD_MS) } },
    select: { id: true, title: true, startsAt: true, registrations: { where: { user: reachable }, select: { user: { select: PERSON } } } }
  });
  let sent = 0;
  for (const contest of contests) {
    const allowed = new Set(await wanting(prisma, contest.registrations.map((r) => r.user.id), "contest"));
    const starts = contest.startsAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
    for (const { user } of contest.registrations) {
      if (!allowed.has(user.id)) continue;
      const stop = unsubscribeUrl(env, user.id, "contest");
      sent += await deliver(context, user, "contest", contest.id, compose(env, user, `Starting soon: ${contest.title}`,
        [`${contest.title} starts at ${starts} IST. You are registered.`], "/contest", "Open contests", stop), stop);
    }
  }
  return sent;
}

/** In the evening, to people who submitted yesterday but not yet today. Days are UTC, as streaks are counted in the app. */
async function streakReminders(context: Context) {
  const { prisma, env, now } = context;
  if (now.getUTCHours() * 60 + now.getUTCMinutes() < STREAK_FROM_MINUTE_UTC) return 0;
  const today = now.toISOString().slice(0, 10);
  const from = new Date(Date.parse(today) - DAY);
  const where = { kind: "SUBMIT" as const, status: "COMPLETED" as const, createdAt: { gte: from, lt: new Date(Date.parse(today)) } };
  const interview = await prisma.codeSubmission.findMany({ where, select: { userId: true }, distinct: ["userId"] });
  const practice = await prisma.practiceSubmission.findMany({ where, select: { userId: true }, distinct: ["userId"] });
  const done = await prisma.emailLog.findMany({ where: { kind: "streak", key: today, sentAt: { not: null } }, select: { userId: true } });
  const skip = new Set(done.map((row) => row.userId));
  const candidates = [...new Set([...interview, ...practice].map((row) => row.userId))].filter((id): id is string => id !== null && !skip.has(id));
  const users = await prisma.user.findMany({ where: { ...reachable, id: { in: await wanting(prisma, candidates, "streak") } }, select: PERSON });
  let sent = 0;
  for (const user of users) {
    const attempts = await loadAttempts(prisma, user.id);
    if (graded(attempts).some((row) => row.createdAt.toISOString().slice(0, 10) === today)) continue;
    const { current } = streaks(attempts, now);
    if (!current) continue;
    const stop = unsubscribeUrl(env, user.id, "streak");
    sent += await deliver(context, user, "streak", today, compose(env, user, `Keep your ${current}-day streak`,
      [`You have a ${current}-day streak and nothing submitted today.`, "Submit one solution before 5:30 AM IST to keep it."], "/questions", "Solve a problem", stop), stop);
  }
  return sent;
}

export async function runEmailJobs(prisma: PrismaClient, env: Environment, send: Mailer, now = new Date()) {
  const context = { prisma, env, send, now };
  return { welcome: await welcome(context), contest: await contestReminders(context), streak: await streakReminders(context) };
}

export function startEmailJobs(prisma: PrismaClient, env: Environment, send: Mailer, log: (message: string) => void) {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void runEmailJobs(prisma, env, send)
      .then((sent) => { if (sent.welcome + sent.contest + sent.streak) log(`Emails sent: ${JSON.stringify(sent)}`); })
      .catch((error: Error) => log(`Email run failed: ${error.name}`))
      .finally(() => { running = false; });
  }, 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
