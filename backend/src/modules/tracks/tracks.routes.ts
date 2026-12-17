/* Learning modes: what there is to practise, and checking one answer at a time. Answers leave the server only after an attempt. */
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { guards, parse } from "../../common/http.js";
import { recordAttempt } from "./attempts.js";
import { isCorrect, type Response } from "./grade.js";
import { problem, uuidParam } from "./errors.js";

const response = z.union([z.array(z.number().int().min(0).max(9)).min(1).max(10), z.string().trim().min(1).max(40)]);
const attemptBody = z.strictObject({ response, idempotencyKey: z.string().uuid(), timeSpentSec: z.number().int().min(0).max(86_400).optional() });

/** A mode that is switched off exists only for administrators, who need to check it before opening it. */
export async function trackFor(prisma: PrismaClient, slug: unknown, role: string | undefined) {
  const track = typeof slug === "string" ? await prisma.track.findUnique({ where: { slug } }) : null;
  if (!track || (!track.enabled && role !== "ADMIN")) throw problem(404, "TRACK_NOT_FOUND", "Mode not found");
  return track;
}

export function createTracksRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);
  const ratingOf = async (userId: string, trackId: string) => (await prisma.trackRating.findUnique({ where: { userId_trackId: { userId, trackId } } }))?.rating ?? 1200;

  /** Per skill: published questions, how many this user has tried, and how many they got right the first time. */
  async function progress(userId: string, trackId: string) {
    const items = await prisma.item.findMany({
      where: { status: "PUBLISHED", skill: { trackId } },
      select: { skillId: true, attempts: { where: { userId }, orderBy: { createdAt: "asc" }, take: 1, select: { correct: true } } }
    });
    const by = new Map<string, { total: number; attempted: number; correct: number }>();
    for (const item of items) {
      const row = by.get(item.skillId) ?? { total: 0, attempted: 0, correct: 0 };
      row.total++;
      if (item.attempts[0]) { row.attempted++; if (item.attempts[0].correct) row.correct++; }
      by.set(item.skillId, row);
    }
    return by;
  }

  router.get("/tracks", auth, async (req, res) => {
    const tracks = await prisma.track.findMany({ where: req.user!.role === "ADMIN" ? {} : { enabled: true }, orderBy: { position: "asc" } });
    const data = await Promise.all(tracks.map(async (t) => {
      const rows = [...(await progress(req.user!.id, t.id)).values()];
      const sum = (key: "total" | "attempted" | "correct") => rows.reduce((n, r) => n + r[key], 0);
      return { slug: t.slug, name: t.name, enabled: t.enabled, rating: await ratingOf(req.user!.id, t.id), total: sum("total"), attempted: sum("attempted"), correct: sum("correct") };
    }));
    res.json({ data });
  });

  router.get("/tracks/:track", auth, async (req, res) => {
    const track = await trackFor(prisma, req.params.track, req.user!.role);
    const by = await progress(req.user!.id, track.id);
    const skills = await prisma.skill.findMany({ where: { trackId: track.id }, orderBy: [{ section: "asc" }, { position: "asc" }, { name: "asc" }] });
    res.json({
      data: {
        slug: track.slug, name: track.name, enabled: track.enabled, rating: await ratingOf(req.user!.id, track.id),
        skills: skills.filter((s) => by.has(s.id)).map((s) => ({ slug: s.slug, name: s.name, section: s.section, ...by.get(s.id)! }))
      }
    });
  });

  router.get("/tracks/:track/skills/:skill", auth, async (req, res) => {
    const track = await trackFor(prisma, req.params.track, req.user!.role);
    const skill = await prisma.skill.findUnique({
      where: { trackId_slug: { trackId: track.id, slug: String(req.params.skill) } },
      include: {
        resources: { orderBy: [{ priority: "asc" }, { title: "asc" }] },
        items: {
          where: { status: "PUBLISHED" }, orderBy: [{ rating: "asc" }, { externalId: "asc" }],
          include: { passage: { select: { text: true } }, attempts: { where: { userId: req.user!.id }, orderBy: { createdAt: "asc" }, take: 1, select: { correct: true } } }
        }
      }
    });
    if (!skill) throw problem(404, "SKILL_NOT_FOUND", "Topic not found");
    res.json({
      data: {
        slug: skill.slug, name: skill.name, section: skill.section,
        resources: skill.resources.map(({ kind, title, creator, url, language }) => ({ kind, title, creator, url, language })),
        items: skill.items.map((i) => ({
          id: i.id, type: i.type, prompt: i.prompt, options: i.options, difficulty: i.difficulty, passage: i.passage?.text ?? null,
          result: i.attempts[0] ? (i.attempts[0].correct ? "correct" : "wrong") : null
        }))
      }
    });
  });

  router.post("/items/:id/attempts", auth, csrf, async (req, res) => {
    const input = parse(res, attemptBody, req.body); if (!input) return;
    const item = await prisma.item.findUnique({ where: { id: uuidParam(req.params.id, "Question") }, include: { skill: { include: { track: true } } } });
    if (!item || item.status !== "PUBLISHED" || (!item.skill.track.enabled && req.user!.role !== "ADMIN")) throw problem(404, "ITEM_NOT_FOUND", "Question not found");
    const open = await prisma.paperSession.findFirst({ where: { userId: req.user!.id, status: "ACTIVE" }, select: { snapshot: true, sectionDeadline: true } });
    // otherwise a question in a running test could be checked in practice to see its answer
    if (open && JSON.stringify(open.snapshot).includes(item.id)) throw problem(409, "IN_OPEN_TEST", "This question is in your running test. Finish the test first");
    const correct = isCorrect(item.type, item.answer, input.response as Response);
    const { attempt, rating } = await prisma.$transaction((tx) => recordAttempt(tx, {
      userId: req.user!.id, trackId: item.skill.trackId, itemId: item.id, itemRating: item.rating,
      response: input.response as Response, correct, idempotencyKey: input.idempotencyKey, timeSpentSec: input.timeSpentSec
    }));
    if (attempt.itemId !== item.id) throw problem(409, "KEY_REUSED", "That request id was already used for another question");
    res.json({ data: { correct: attempt.correct, answer: item.answer, explanation: item.explanation, ratingDelta: attempt.ratingDelta, rating } });
  });

  return router;
}
