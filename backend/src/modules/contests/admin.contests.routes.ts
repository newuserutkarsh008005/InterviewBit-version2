/*
 * The administrator's contest manager: /admin/contests/*. Every write is validated, needs an administrator and a CSRF token, and records one
 * audit row in the same transaction. A contest is never hard deleted once it has been published: it is cancelled, and registrants are told.
 */
import { Router } from "express";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { pageShape, parse } from "../../common/http.js";
import { actorOf, audited, type Tx } from "../admin/audit.js";
import { AdminError, handler } from "../admin/errors.js";
import { adminGuards } from "../admin/guard.js";
import { contestPhase, contestProblem } from "./contest.rules.js";
import { CONTEST_POLICY, standings } from "./scoring.js";

const uuid = z.string().uuid();
const reason = z.string().trim().min(5).max(1000);
const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(100);
const problem = z.object({ questionSlug: z.string().min(1).max(200), points: z.number().int().min(1).max(1000).default(100) });
const edit = z.strictObject({
  title: z.string().trim().min(1).max(200).optional(), description: z.string().max(5000).optional(), slug: slug.optional(),
  companySlug: z.string().max(100).nullable().optional(), startsAt: z.coerce.date().optional(), endsAt: z.coerce.date().optional(), durationSec: z.number().int().min(300).max(28_800).optional()
});
const DUPLICATE_MIN_USERS = 2;
const BURST = { windowSec: 30, count: 8 };

export function createAdminContestsRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { read, write } = adminGuards(prisma, env);

  const load = async (id: string) => {
    if (!uuid.safeParse(id).success) throw new AdminError(404, "CONTEST_NOT_FOUND", "Contest not found");
    const contest = await prisma.contest.findUnique({ where: { id }, include: { problems: { orderBy: { position: "asc" } } } });
    if (!contest) throw new AdminError(404, "CONTEST_NOT_FOUND", "Contest not found");
    return contest;
  };
  const summary = (c: { id: string; slug: string; title: string; description?: string; companySlug: string | null; status: string; startsAt: Date; endsAt: Date; durationSec: number; createdAt: Date; problems?: unknown[]; _count?: { problems?: number; attempts?: number } }) =>
    ({ description: c.description ?? "", problemCount: c.problems?.length ?? c._count?.problems ?? 0, participants: c._count?.attempts, id: c.id, slug: c.slug, title: c.title, companySlug: c.companySlug, status: c.status, phase: c.status === "PUBLISHED" ? contestPhase(c) : c.status.toLowerCase(), startsAt: c.startsAt, endsAt: c.endsAt, durationSec: c.durationSec, createdAt: c.createdAt });
  const snapshot = (c: { title: string; slug: string; status: string; startsAt: Date; endsAt: Date; durationSec: number; companySlug: string | null; problems?: Array<{ questionSlug: string; points: number }> }) =>
    ({ title: c.title, slug: c.slug, status: c.status, startsAt: c.startsAt, endsAt: c.endsAt, durationSec: c.durationSec, companySlug: c.companySlug, problems: c.problems?.map((p) => `${p.questionSlug}:${p.points}`) });
  const draftOnly = (c: { status: string }) => { if (c.status !== "DRAFT") throw new AdminError(409, "CONTEST_NOT_DRAFT", "Only a draft can be changed"); };

  /* ---- Read ---- */
  router.get("/admin/contests", ...read, handler(async (req, res) => {
    const q = parse(res, z.object({ ...pageShape, status: z.enum(["DRAFT", "PUBLISHED", "CANCELLED"]).optional(), phase: z.enum(["upcoming", "active", "ended"]).optional(), search: z.string().trim().max(100).optional() }), req.query); if (!q) return;
    const now = new Date();
    const where = {
      ...(q.status && { status: q.status }), ...(q.search && { OR: [{ title: { contains: q.search, mode: "insensitive" as const } }, { slug: { contains: q.search, mode: "insensitive" as const } }] }),
      ...(q.phase === "upcoming" && { status: "PUBLISHED", startsAt: { gt: now } }), ...(q.phase === "active" && { status: "PUBLISHED", startsAt: { lte: now }, endsAt: { gt: now } }), ...(q.phase === "ended" && { status: "PUBLISHED", endsAt: { lte: now } })
    };
    const [rows, total] = await Promise.all([
      prisma.contest.findMany({ where, orderBy: [{ startsAt: "desc" }, { id: "asc" }], skip: (q.page - 1) * q.limit, take: q.limit, include: { _count: { select: { problems: true, registrations: true, attempts: true } } } }),
      prisma.contest.count({ where })
    ]);
    res.json({ data: { items: rows.map((c) => ({ ...summary(c), registrations: c._count.registrations, attempts: c._count.attempts })), page: q.page, limit: q.limit, total } });
  }));

  router.get("/admin/contests/:id", ...read, handler(async (req, res) => {
    const contest = await load(String(req.params.id));
    const [registrations, attempts, submissions, disqualified, titles] = await Promise.all([
      prisma.contestRegistration.count({ where: { contestId: contest.id } }), prisma.contestAttempt.count({ where: { contestId: contest.id } }),
      prisma.contestSubmission.count({ where: { contestId: contest.id } }), prisma.contestDisqualification.count({ where: { contestId: contest.id } }),
      prisma.question.findMany({ where: { slug: { in: contest.problems.map((p) => p.questionSlug) } }, select: { slug: true, title: true, difficulty: true, status: true } })
    ]);
    const byslug = new Map(titles.map((t) => [t.slug, t]));
    res.json({ data: { ...summary(contest), participants: attempts, registrations, policy: CONTEST_POLICY, counts: { registrations, attempts, submissions, disqualified },
      problems: contest.problems.map((p) => ({ position: p.position, questionSlug: p.questionSlug, points: p.points, title: byslug.get(p.questionSlug)?.title ?? null, difficulty: byslug.get(p.questionSlug)?.difficulty ?? null, questionStatus: byslug.get(p.questionSlug)?.status ?? "MISSING" })) } });
  }));

  router.get("/admin/contests/:id/registrations", ...read, handler(async (req, res) => {
    const q = parse(res, z.object(pageShape), req.query); if (!q) return;
    const contest = await load(String(req.params.id));
    const where = { contestId: contest.id };
    const [rows, total] = await Promise.all([
      prisma.contestRegistration.findMany({ where, orderBy: [{ registeredAt: "asc" }, { userId: "asc" }], skip: (q.page - 1) * q.limit, take: q.limit, include: { user: { select: { id: true, name: true, email: true } } } }),
      prisma.contestRegistration.count({ where })
    ]);
    const attempts = await prisma.contestAttempt.findMany({ where: { contestId: contest.id, userId: { in: rows.map((r) => r.userId) } }, select: { userId: true } });
    const started = new Set(attempts.map((a) => a.userId));
    const out = new Set((await prisma.contestDisqualification.findMany({ where: { contestId: contest.id, userId: { in: rows.map((r) => r.userId) } }, select: { userId: true } })).map((d) => d.userId));
    res.json({ data: { items: rows.map((r) => ({ userId: r.userId, name: r.user.name, email: r.user.email, registeredAt: r.registeredAt, started: started.has(r.userId), disqualified: out.has(r.userId) })), page: q.page, limit: q.limit, total } });
  }));

  /** Everyone who started, in contest order, with disqualified people shown (and marked) instead of removed. Never any source code. */
  const fullBoard = async (contest: Awaited<ReturnType<typeof load>>) => {
    const [attempts, subs, out] = await Promise.all([
      prisma.contestAttempt.findMany({ where: { contestId: contest.id }, select: { userId: true, startedAt: true, user: { select: { name: true, email: true } } } }),
      prisma.contestSubmission.findMany({ where: { contestId: contest.id }, select: { userId: true, questionSlug: true, status: true, verdict: true, createdAt: true } }),
      prisma.contestDisqualification.findMany({ where: { contestId: contest.id } })
    ]);
    const disqualified = new Map(out.map((d) => [d.userId, d]));
    const who = new Map(attempts.map((a) => [a.userId, a.user]));
    const ranked = standings(contest.problems, attempts.filter((a) => !disqualified.has(a.userId)), subs);
    const rest = attempts.filter((a) => disqualified.has(a.userId)).map((a) => ({ userId: a.userId, rank: null as number | null, score: 0, solved: 0, penaltyMin: 0 }));
    return [...ranked, ...rest].map((row) => ({ userId: row.userId, name: who.get(row.userId)?.name ?? null, email: who.get(row.userId)?.email ?? null, rank: row.rank ?? null, score: row.score, solved: row.solved, penaltyMin: row.penaltyMin, disqualified: disqualified.has(row.userId) ? { reason: disqualified.get(row.userId)!.reason, at: disqualified.get(row.userId)!.createdAt } : null }));
  };

  router.get("/admin/contests/:id/leaderboard", ...read, handler(async (req, res) => {
    const q = parse(res, z.object(pageShape), req.query); if (!q) return;
    const rows = await fullBoard(await load(String(req.params.id)));
    res.json({ data: { policy: CONTEST_POLICY, items: rows.slice((q.page - 1) * q.limit, q.page * q.limit), page: q.page, limit: q.limit, total: rows.length } });
  }));

  /** Signals worth a human look, not verdicts: the same code from different people, and bursts of submissions. Source code itself is never returned. */
  router.get("/admin/contests/:id/flags", ...read, handler(async (req, res) => {
    const contest = await load(String(req.params.id));
    const subs = await prisma.contestSubmission.findMany({ where: { contestId: contest.id }, select: { userId: true, questionSlug: true, sourceCode: true, createdAt: true, verdict: true }, orderBy: { createdAt: "asc" } });
    const groups = new Map<string, { questionSlug: string; users: Set<string> }>();
    for (const s of subs) {
      const normal = s.sourceCode.replace(/\s+/g, "").replace(/\/\/.*|#.*/g, "");
      if (normal.length < 40) continue;
      const key = `${s.questionSlug}|${createHash("sha256").update(normal).digest("hex")}`;
      const g = groups.get(key) ?? { questionSlug: s.questionSlug, users: new Set() }; g.users.add(s.userId); groups.set(key, g);
    }
    const duplicates = [...groups.values()].filter((g) => g.users.size >= DUPLICATE_MIN_USERS).map((g) => ({ kind: "identical_code", questionSlug: g.questionSlug, userIds: [...g.users] }));
    const bursts: Array<{ kind: string; userId: string; count: number; windowSec: number }> = [];
    const byUser = new Map<string, Date[]>();
    for (const s of subs) byUser.set(s.userId, [...(byUser.get(s.userId) ?? []), s.createdAt]);
    for (const [userId, times] of byUser) {
      let best = 0;
      for (let i = 0, j = 0; i < times.length; i++) { while (times[i]!.getTime() - times[j]!.getTime() > BURST.windowSec * 1000) j++; best = Math.max(best, i - j + 1); }
      if (best >= BURST.count) bursts.push({ kind: "submission_burst", userId, count: best, windowSec: BURST.windowSec });
    }
    const flagged = new Set([...duplicates.flatMap((d) => d.userIds), ...bursts.map((x) => x.userId)]);
    const people = new Map((await prisma.user.findMany({ where: { id: { in: [...flagged] } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
    // One row per person per signal. These are leads for a human to check, not findings; identical code can be a shared template.
    const rows = [
      ...duplicates.flatMap((d) => d.userIds.map((userId) => ({ userId, name: people.get(userId) ?? null, kind: "identical_code", detail: `Same code as ${d.userIds.length - 1} other participant${d.userIds.length === 2 ? "" : "s"} on ${d.questionSlug}` }))),
      ...bursts.map((x) => ({ userId: x.userId, name: people.get(x.userId) ?? null, kind: "submission_burst", detail: `${x.count} submissions within ${x.windowSec} seconds` }))
    ];
    res.json({ data: rows });
  }));

  /* ---- Draft editing ---- */
  router.patch("/admin/contests/:id", ...write, handler(async (req, res) => {
    const body = parse(res, edit, req.body); if (!body) return;
    const contest = await load(String(req.params.id)); draftOnly(contest);
    const merged = { ...contest, ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)) } as typeof contest;
    const why = await contestProblem(prisma, { startsAt: merged.startsAt, endsAt: merged.endsAt, durationSec: merged.durationSec, problems: contest.problems });
    if (why && !/not available for judging/.test(why)) throw new AdminError(422, "INVALID_CONTEST", why);
    try {
      const updated = await audited(prisma, actorOf(req), (after) => ({ action: "contest.update", targetType: "contest", targetId: contest.id, summary: `Edited draft contest ${after.slug}`, before: snapshot(contest), after: snapshot(after) }),
        (tx: Tx) => tx.contest.update({ where: { id: contest.id }, data: body, include: { problems: true } }));
      res.json({ data: summary(updated) });
    } catch (error) { if ((error as { code?: string }).code === "P2002") throw new AdminError(409, "CONTEST_SLUG_TAKEN", "A contest with this slug exists"); throw error; }
  }));

  router.put("/admin/contests/:id/problems", ...write, handler(async (req, res) => {
    const body = parse(res, z.strictObject({ problems: z.array(problem).min(1).max(20) }), req.body); if (!body) return;
    const contest = await load(String(req.params.id)); draftOnly(contest);
    const why = await contestProblem(prisma, { startsAt: contest.startsAt, endsAt: contest.endsAt, durationSec: contest.durationSec, problems: body.problems });
    if (why) throw new AdminError(422, "INVALID_CONTEST", why);
    const after = await audited(prisma, actorOf(req), (result) => ({ action: "contest.problems", targetType: "contest", targetId: contest.id, summary: `Set ${result.length} problems on draft ${contest.slug}`, before: contest.problems.map((p) => `${p.questionSlug}:${p.points}`), after: result.map((p) => `${p.questionSlug}:${p.points}`) }), async (tx: Tx) => {
      await tx.contestProblem.deleteMany({ where: { contestId: contest.id } });
      await tx.contestProblem.createMany({ data: body.problems.map((p, i) => ({ contestId: contest.id, position: i + 1, questionSlug: p.questionSlug, points: p.points })) });
      return tx.contestProblem.findMany({ where: { contestId: contest.id }, orderBy: { position: "asc" } });
    });
    res.json({ data: { problems: after } });
  }));

  router.delete("/admin/contests/:id", ...write, handler(async (req, res) => {
    const body = parse(res, z.strictObject({ reason }), req.body); if (!body) return;
    const contest = await load(String(req.params.id)); draftOnly(contest);
    await audited(prisma, actorOf(req), { action: "contest.delete", targetType: "contest", targetId: contest.id, summary: `Deleted draft contest ${contest.slug}`, before: snapshot(contest), reason: body.reason }, async (tx: Tx) => {
      // Re-check inside the transaction: a draft cannot have participants, but a publish could have raced this request.
      const gone = await tx.contest.deleteMany({ where: { id: contest.id, status: "DRAFT" } });
      if (gone.count !== 1) throw new AdminError(409, "CONTEST_NOT_DRAFT", "Only a draft can be deleted");
    });
    res.json({ data: { deleted: true } });
  }));

  /* ---- Lifecycle ---- */
  router.post("/admin/contests/:id/publish", ...write, handler(async (req, res) => {
    const contest = await load(String(req.params.id)); draftOnly(contest);
    if (contest.endsAt <= new Date()) throw new AdminError(409, "CONTEST_ENDED", "The contest window has already passed");
    const why = await contestProblem(prisma, { startsAt: contest.startsAt, endsAt: contest.endsAt, durationSec: contest.durationSec, problems: contest.problems });
    if (why) throw new AdminError(422, "INVALID_CONTEST", why);
    const published = await audited(prisma, actorOf(req), { action: "contest.publish", targetType: "contest", targetId: contest.id, summary: `Published contest ${contest.slug}`, before: { status: "DRAFT" }, after: { status: "PUBLISHED" } }, async (tx: Tx) => {
      const flipped = await tx.contest.updateMany({ where: { id: contest.id, status: "DRAFT" }, data: { status: "PUBLISHED" } });
      if (flipped.count !== 1) throw new AdminError(409, "CONTEST_NOT_DRAFT", "Only a draft can be published");
      return tx.contest.findUniqueOrThrow({ where: { id: contest.id } });
    });
    res.json({ data: summary(published) });
  }));

  router.post("/admin/contests/:id/cancel", ...write, handler(async (req, res) => {
    const body = parse(res, z.strictObject({ reason }), req.body); if (!body) return;
    const contest = await load(String(req.params.id));
    if (contest.status !== "PUBLISHED") throw new AdminError(409, "CONTEST_NOT_PUBLISHED", "Only a published contest can be cancelled");
    if (contestPhase(contest) === "ended") throw new AdminError(409, "CONTEST_ENDED", "An ended contest keeps its results and cannot be cancelled");
    const notified = await audited(prisma, actorOf(req), (count) => ({ action: "contest.cancel", targetType: "contest", targetId: contest.id, summary: `Cancelled contest ${contest.slug}; ${count} registrants notified`, before: { status: "PUBLISHED" }, after: { status: "CANCELLED", notified: count }, reason: body.reason }), async (tx: Tx) => {
      const flipped = await tx.contest.updateMany({ where: { id: contest.id, status: "PUBLISHED" }, data: { status: "CANCELLED" } });
      if (flipped.count !== 1) throw new AdminError(409, "CONTEST_NOT_PUBLISHED", "Only a published contest can be cancelled");
      // Registrants and anyone who started: the notice is written in the same transaction as the cancellation, so nobody is left uninformed.
      const people = new Set([...(await tx.contestRegistration.findMany({ where: { contestId: contest.id }, select: { userId: true } })), ...(await tx.contestAttempt.findMany({ where: { contestId: contest.id }, select: { userId: true } }))].map((p) => p.userId));
      if (people.size) await tx.notification.createMany({ data: [...people].map((userId) => ({ id: randomUUID(), userId, type: "CONTEST_CANCELLED", title: `${contest.title} was cancelled`, body: `The contest has been cancelled. Reason: ${body.reason}`, data: { contestId: contest.id, slug: contest.slug } })) });
      return people.size;
    });
    const after = await prisma.contest.findUniqueOrThrow({ where: { id: contest.id }, include: { problems: true } });
    res.json({ data: { ...summary(after), cancelled: true, notified } });
  }));

  /* ---- Abuse ---- */
  router.post("/admin/contests/:id/disqualify", ...write, handler(async (req, res) => {
    const body = parse(res, z.strictObject({ userId: uuid, reason }), req.body); if (!body) return;
    const contest = await load(String(req.params.id));
    if (contest.status !== "PUBLISHED") throw new AdminError(409, "CONTEST_NOT_PUBLISHED", "Only a published contest has participants");
    const taking = (await prisma.contestRegistration.findUnique({ where: { contestId_userId: { contestId: contest.id, userId: body.userId } } })) || (await prisma.contestAttempt.findUnique({ where: { contestId_userId: { contestId: contest.id, userId: body.userId } } }));
    if (!taking) throw new AdminError(404, "PARTICIPANT_NOT_FOUND", "That user is not in this contest");
    await audited(prisma, actorOf(req), { action: "contest.disqualify", targetType: "contest", targetId: contest.id, summary: `Disqualified user ${body.userId} from ${contest.slug}`, after: { userId: body.userId }, reason: body.reason }, async (tx: Tx) => {
      const exists = await tx.contestDisqualification.findUnique({ where: { contestId_userId: { contestId: contest.id, userId: body.userId } } });
      if (exists) throw new AdminError(409, "ALREADY_DISQUALIFIED", "This user is already disqualified");
      await tx.contestDisqualification.create({ data: { contestId: contest.id, userId: body.userId, reason: body.reason, disqualifiedBy: req.user!.id } });
      await tx.notification.create({ data: { id: randomUUID(), userId: body.userId, type: "CONTEST_DISQUALIFIED", title: `You were disqualified from ${contest.title}`, body: `Reason: ${body.reason}`, data: { contestId: contest.id } } });
    });
    res.status(201).json({ data: { disqualified: true } });
  }));

  router.post("/admin/contests/:id/reinstate", ...write, handler(async (req, res) => {
    const body = parse(res, z.strictObject({ userId: uuid, reason }), req.body); if (!body) return;
    const contest = await load(String(req.params.id));
    await audited(prisma, actorOf(req), { action: "contest.reinstate", targetType: "contest", targetId: contest.id, summary: `Reinstated user ${body.userId} in ${contest.slug}`, after: { userId: body.userId }, reason: body.reason }, async (tx: Tx) => {
      const gone = await tx.contestDisqualification.deleteMany({ where: { contestId: contest.id, userId: body.userId } });
      if (gone.count !== 1) throw new AdminError(404, "NOT_DISQUALIFIED", "This user is not disqualified");
    });
    res.json({ data: { disqualified: false } });
  }));

  return router;
}
