/*
 * Timed tests. The server owns the clock: each section has a deadline, the next one starts the moment it passes (away or not), and a late
 * answer is refused. There is no background job; a session is brought up to date whenever it is read or written.
 */
import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { guards, parse } from "../../common/http.js";
import { recordAttempt } from "./attempts.js";
import { isCorrect, type GradedType, type Response } from "./grade.js";
import { problem, uuidParam } from "./errors.js";
import { trackFor } from "./tracks.routes.js";

/** Time allowed for a request already on its way when the section ends. */
const GRACE_MS = 3000;

type SnapItem = { id: string; type: GradedType; prompt: string; options: string[]; passage: string | null; skill: string; answer: unknown; explanation: string; rating: number; marks: number; penalty: number };
export type Snapshot = { title: string; negativeMarking: boolean; trackId: string; track: string; sections: Array<{ name: string; durationSec: number; items: SnapItem[] }> };
type Answers = Record<string, { response?: Response; marked?: boolean }>;
type Tx = Prisma.TransactionClient;

export function score(snapshot: Snapshot, answers: Answers) {
  const sections = snapshot.sections.map((section) => {
    let marks = 0, correct = 0, wrong = 0;
    for (const item of section.items) {
      const response = answers[item.id]?.response;
      if (response === undefined) continue;
      if (isCorrect(item.type, item.answer, response)) { correct++; marks += item.marks; }
      else { wrong++; if (snapshot.negativeMarking) marks -= item.penalty; }
    }
    const round = (n: number) => Math.round(n * 100) / 100;
    return { name: section.name, questions: section.items.length, correct, wrong, skipped: section.items.length - correct - wrong, score: round(marks), maxScore: round(section.items.reduce((n, i) => n + i.marks, 0)) };
  });
  const total = (key: "correct" | "wrong" | "skipped" | "score" | "maxScore") => Math.round(sections.reduce((n, s) => n + s[key], 0) * 100) / 100;
  return { sections, correct: total("correct"), wrong: total("wrong"), skipped: total("skipped"), score: total("score"), maxScore: total("maxScore") };
}

export function createPapersRouter(prisma: PrismaClient, env: Environment, now: () => Date = () => new Date()) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);

  async function finish(tx: Tx, id: string, userId: string, at: Date) {
    const session = await tx.paperSession.findUniqueOrThrow({ where: { id } });
    const snapshot = session.snapshot as unknown as Snapshot, answers = session.answers as Answers;
    for (const item of snapshot.sections.flatMap((s) => s.items)) {
      const response = answers[item.id]?.response;
      if (response === undefined) continue;
      await recordAttempt(tx, { userId, trackId: snapshot.trackId, itemId: item.id, itemRating: item.rating, response, correct: isCorrect(item.type, item.answer, response), idempotencyKey: `session:${id}:${item.id}`, paperSessionId: id });
    }
    return tx.paperSession.update({ where: { id }, data: { status: "COMPLETED", finishedAt: at, score: score(snapshot, answers).score } });
  }

  /** Locks the user's session, moves it past any deadline that has gone by, then runs `work` in the same transaction. */
  function withSession<T>(userId: string, rawId: unknown, work: (tx: Tx, session: Awaited<ReturnType<typeof finish>>, at: Date) => Promise<T>) {
    const id = uuidParam(rawId, "Test");
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "PaperSession" WHERE "id" = ${id}::uuid FOR UPDATE`;
      let session = await tx.paperSession.findUnique({ where: { id } });
      if (!session || session.userId !== userId) throw problem(404, "SESSION_NOT_FOUND", "Test not found");
      const at = now();
      if (session.status === "ACTIVE") {
        const { sections } = session.snapshot as unknown as Snapshot;
        let section = session.section, deadline = session.sectionDeadline.getTime();
        while (at.getTime() > deadline + GRACE_MS && section < sections.length - 1) deadline += sections[++section]!.durationSec * 1000;
        if (at.getTime() > deadline + GRACE_MS) session = await finish(tx, id, userId, new Date(deadline));
        else if (section !== session.section) session = await tx.paperSession.update({ where: { id }, data: { section, sectionDeadline: new Date(deadline) } });
      }
      return work(tx, session, at);
    }, { timeout: 30_000, maxWait: 10_000 });
  }

  /** What the person taking the test may see: the current section, never an answer. */
  function view(session: Awaited<ReturnType<typeof finish>>, at: Date) {
    const snapshot = session.snapshot as unknown as Snapshot, answers = session.answers as Answers;
    const active = session.status === "ACTIVE";
    const items = active ? snapshot.sections[session.section]!.items : [];
    return {
      id: session.id, status: session.status, title: snapshot.title, track: snapshot.track, negativeMarking: snapshot.negativeMarking,
      sections: snapshot.sections.map((s) => ({ name: s.name, durationSec: s.durationSec, questions: s.items.length })),
      section: session.section,
      secondsLeft: active ? Math.max(0, Math.round((session.sectionDeadline.getTime() - at.getTime()) / 1000)) : 0,
      items: items.map(({ id, type, prompt, options, passage, marks, penalty }) => ({ id, type, prompt, options, passage, marks, penalty: snapshot.negativeMarking ? penalty : 0, response: answers[id]?.response ?? null, marked: Boolean(answers[id]?.marked) }))
    };
  }

  /** Closes an overdue test before anything is listed, so it never blocks the next one. */
  async function settle(userId: string) {
    const open = await prisma.paperSession.findFirst({ where: { userId, status: "ACTIVE" }, select: { id: true } });
    if (!open) return null;
    return withSession(userId, open.id, async (_tx, session) => (session.status === "ACTIVE" ? session.id : null));
  }

  router.get("/tracks/:track/papers", auth, async (req, res) => {
    const track = await trackFor(prisma, req.params.track, req.user!.role);
    const openSessionId = await settle(req.user!.id);
    const papers = await prisma.paper.findMany({
      where: { trackId: track.id, status: "PUBLISHED" }, orderBy: [{ company: "asc" }, { title: "asc" }],
      include: {
        sections: { orderBy: { position: "asc" }, include: { items: { where: { item: { status: "PUBLISHED" } }, select: { id: true } } } },
        sessions: { where: { userId: req.user!.id, status: "COMPLETED" }, orderBy: { startedAt: "desc" }, take: 5, select: { id: true, score: true, finishedAt: true } }
      }
    });
    res.json({
      data: {
        openSessionId,
        papers: papers.map((p) => ({
          id: p.id, title: p.title, company: p.company, negativeMarking: p.negativeMarking,
          sections: p.sections.map((s) => ({ name: s.name, durationSec: s.durationSec, questions: s.items.length })),
          past: p.sessions
        }))
      }
    });
  });

  router.post("/papers/:id/sessions", auth, csrf, async (req, res) => {
    const userId = req.user!.id;
    if (await settle(userId)) throw problem(409, "TEST_ALREADY_OPEN", "You already have a running test. Finish it first");
    const paper = await prisma.paper.findUnique({
      where: { id: uuidParam(req.params.id, "Test") },
      include: { track: true, sections: { orderBy: { position: "asc" }, include: { items: { orderBy: { position: "asc" }, where: { item: { status: "PUBLISHED" } }, include: { item: { include: { passage: true, skill: true } } } } } } }
    });
    if (!paper || paper.status !== "PUBLISHED" || (!paper.track.enabled && req.user!.role !== "ADMIN")) throw problem(404, "PAPER_NOT_FOUND", "Test not found");
    const sections = paper.sections.filter((s) => s.items.length);
    if (!sections.length) throw problem(422, "PAPER_EMPTY", "This test has no published questions");
    const snapshot: Snapshot = {
      title: paper.title, negativeMarking: paper.negativeMarking, trackId: paper.trackId, track: paper.track.slug,
      sections: sections.map((s) => ({
        name: s.name, durationSec: s.durationSec,
        items: s.items.map(({ item, marks, penalty }) => ({ id: item.id, type: item.type, prompt: item.prompt, options: item.options, passage: item.passage?.text ?? null, skill: item.skill.name, answer: item.answer, explanation: item.explanation, rating: item.rating, marks, penalty }))
      }))
    };
    const at = now();
    const session = await prisma.paperSession.create({
      data: { id: randomUUID(), userId, paperId: paper.id, snapshot: snapshot as unknown as Prisma.InputJsonValue, sectionDeadline: new Date(at.getTime() + sections[0]!.durationSec * 1000), startedAt: at }
    }).catch((error: { code?: string }) => { throw error.code === "P2002" ? problem(409, "TEST_ALREADY_OPEN", "You already have a running test. Finish it first") : error; });
    res.status(201).json({ data: view(session, at) });
  });

  router.get("/paper-sessions/:id", auth, async (req, res) => {
    res.json({ data: await withSession(req.user!.id, req.params.id, async (_tx, session, at) => view(session, at)) });
  });

  const answerBody = z.strictObject({ response: z.union([z.array(z.number().int().min(0).max(9)).min(1).max(10), z.string().trim().min(1).max(40)]).nullable(), marked: z.boolean() });
  router.put("/paper-sessions/:id/answers/:itemId", auth, csrf, async (req, res) => {
    const input = parse(res, answerBody, req.body); if (!input) return;
    const itemId = String(req.params.itemId);
    // the refusal is decided inside and thrown outside, so bringing the session up to date is not rolled back with it
    const refused = await withSession(req.user!.id, req.params.id, async (tx, session) => {
      if (session.status !== "ACTIVE") return problem(409, "TEST_FINISHED", "This test is over");
      const snapshot = session.snapshot as unknown as Snapshot;
      if (!snapshot.sections[session.section]!.items.some((i) => i.id === itemId)) return problem(409, "SECTION_CLOSED", "That question's section is closed");
      const answers = { ...(session.answers as Answers), [itemId]: { ...(input.response !== null && { response: input.response as Response }), marked: input.marked } };
      await tx.paperSession.update({ where: { id: session.id }, data: { answers } });
      return null;
    });
    if (refused) throw refused;
    res.json({ data: { saved: true } });
  });

  // `section` says which section the person is leaving, so a repeated click cannot skip two
  router.post("/paper-sessions/:id/next-section", auth, csrf, async (req, res) => {
    const input = parse(res, z.strictObject({ section: z.number().int().min(0) }), req.body); if (!input) return;
    res.json({
      data: await withSession(req.user!.id, req.params.id, async (tx, session, at) => {
        const { sections } = session.snapshot as unknown as Snapshot;
        if (session.status !== "ACTIVE" || session.section !== input.section || session.section >= sections.length - 1) return view(session, at);
        const next = session.section + 1;
        return view(await tx.paperSession.update({ where: { id: session.id }, data: { section: next, sectionDeadline: new Date(at.getTime() + sections[next]!.durationSec * 1000) } }), at);
      })
    });
  });

  router.post("/paper-sessions/:id/submit", auth, csrf, async (req, res) => {
    res.json({ data: await withSession(req.user!.id, req.params.id, async (tx, session, at) => view(session.status === "ACTIVE" ? await finish(tx, session.id, req.user!.id, at) : session, at)) });
  });

  router.get("/paper-sessions/:id/result", auth, async (req, res) => {
    const data = await withSession(req.user!.id, req.params.id, async (_tx, session) => {
      if (session.status !== "COMPLETED") return null;
      const snapshot = session.snapshot as unknown as Snapshot, answers = session.answers as Answers;
      return {
        id: session.id, title: snapshot.title, track: snapshot.track, negativeMarking: snapshot.negativeMarking,
        timeSpentSec: Math.max(0, Math.round((session.finishedAt!.getTime() - session.startedAt.getTime()) / 1000)),
        ...score(snapshot, answers),
        review: snapshot.sections.flatMap((s) => s.items.map((i) => {
          const response = answers[i.id]?.response;
          return { section: s.name, skill: i.skill, type: i.type, prompt: i.prompt, options: i.options, passage: i.passage, answer: i.answer, explanation: i.explanation, response: response ?? null, correct: response === undefined ? null : isCorrect(i.type, i.answer, response) };
        }))
      };
    });
    if (!data) throw problem(409, "TEST_RUNNING", "Results appear after the test is submitted");
    res.json({ data });
  });

  return router;
}
