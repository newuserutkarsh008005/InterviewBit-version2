/* Guided roadmaps. A student qualifies for the next stage only by passing that stage's MCQ test; projects are practice and never block. */
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { guards, parse } from "../../common/http.js";
import { afterJump, afterPass, applyTick, JUMP_TEST_SIZE, mark, PASS_PERCENT, pickQuestions, retryAt, SHOWN_STATUSES, STAGE_TEST_SIZE, statusOf, topicProgress, type BankQuestion, type Stored } from "./logic.js";

const problem = (status: number, code: string, message: string, extra?: object) => Object.assign(new Error(message), { status, code, ...extra });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tickBody = z.strictObject({ done: z.boolean() });
const submitBody = z.strictObject({ answers: z.array(z.strictObject({ questionId: z.string().uuid(), option: z.number().int().min(0).max(9) })).max(50) });

export function createRoadmapRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);

  async function roadmapFor(slug: unknown, role: string | undefined) {
    const roadmap = typeof slug === "string" ? await prisma.roadmap.findUnique({ where: { slug } }) : null;
    if (!roadmap || (!roadmap.enabled && role !== "ADMIN")) throw problem(404, "ROADMAP_NOT_FOUND", "Roadmap not found");
    return roadmap;
  }
  const progressOf = async (userId: string, roadmapId: string) => {
    const rows = await prisma.roadmapProgress.findMany({ where: { userId, stage: { roadmapId } }, select: { stageId: true, status: true } });
    return new Map<string, Stored>(rows.map((r) => [r.stageId, r.status]));
  };

  /** A stage's topics for one person: each major topic with its video, its subtopics and what is ticked. */
  async function topicTree(userId: string, stageId: string) {
    const [rows, ticks] = await Promise.all([
      prisma.roadmapTopic.findMany({ where: { stageId }, orderBy: [{ position: "asc" }] }),
      prisma.roadmapTopicCheck.findMany({ where: { userId, topic: { stageId } }, select: { topicId: true } })
    ]);
    const done = new Set(ticks.map((t) => t.topicId));
    return rows.filter((t) => !t.parentId).map((t) => ({
      id: t.id, title: t.title, done: done.has(t.id),
      video: t.videoUrl && t.videoStatus && (SHOWN_STATUSES as readonly string[]).includes(t.videoStatus) ? { title: t.videoTitle, creator: t.videoCreator, language: t.videoLanguage, url: t.videoUrl } : null,
      subtopics: rows.filter((c) => c.parentId === t.id).map((c) => ({ id: c.id, title: c.title, done: done.has(c.id) }))
    }));
  }

  router.get("/roadmaps", auth, async (req, res) => {
    const roadmaps = await prisma.roadmap.findMany({ where: req.user!.role === "ADMIN" ? {} : { enabled: true }, orderBy: { position: "asc" }, include: { _count: { select: { stages: true } }, enrollments: { where: { userId: req.user!.id }, select: { userId: true } } } });
    const data = await Promise.all(roadmaps.map(async (r) => {
      const progress = await progressOf(req.user!.id, r.id);
      return { slug: r.slug, title: r.title, summary: r.summary, stages: r._count.stages, passed: [...progress.values()].filter((s) => s === "PASSED").length, enrolled: r.enrollments.length > 0 };
    }));
    res.json({ data });
  });

  /** Following a roadmap opens its first stage. A person can follow as many roadmaps as they like. */
  router.post("/roadmaps/:slug/enroll", auth, csrf, async (req, res) => {
    const roadmap = await roadmapFor(req.params.slug, req.user!.role);
    const first = await prisma.roadmapStage.findUnique({ where: { roadmapId_position: { roadmapId: roadmap.id, position: 1 } }, select: { id: true } });
    await prisma.$transaction([
      prisma.roadmapEnrollment.createMany({ data: { userId: req.user!.id, roadmapId: roadmap.id }, skipDuplicates: true }),
      ...(first ? [prisma.roadmapProgress.createMany({ data: { userId: req.user!.id, stageId: first.id, status: "OPEN" }, skipDuplicates: true })] : [])
    ]);
    res.json({ data: { enrolled: true } });
  });

  router.get("/roadmaps/:slug", auth, async (req, res) => {
    const roadmap = await roadmapFor(req.params.slug, req.user!.role);
    const [sections, progress, enrolled, topicRows, ticks] = await Promise.all([
      prisma.roadmapSection.findMany({ where: { roadmapId: roadmap.id }, orderBy: { position: "asc" }, include: { stages: { orderBy: { position: "asc" }, include: { _count: { select: { tasks: true, questions: true } } } } } }),
      progressOf(req.user!.id, roadmap.id),
      prisma.roadmapEnrollment.findUnique({ where: { userId_roadmapId: { userId: req.user!.id, roadmapId: roadmap.id } } }),
      prisma.roadmapTopic.findMany({ where: { stage: { roadmapId: roadmap.id } }, select: { id: true, stageId: true, parentId: true } }),
      prisma.roadmapTopicCheck.findMany({ where: { userId: req.user!.id, topic: { stage: { roadmapId: roadmap.id } } }, select: { topicId: true } })
    ]);
    const counts = topicProgress(topicRows, new Set(ticks.map((t) => t.topicId)));
    res.json({
      data: {
        slug: roadmap.slug, title: roadmap.title, summary: roadmap.summary, enrolled: !!enrolled, passPercent: PASS_PERCENT,
        sections: sections.map((s) => ({
          slug: s.slug, title: s.title, objective: s.objective, milestone: s.milestone, weeks: s.weeks,
          stages: s.stages.map((st) => ({ slug: st.slug, title: st.title, position: st.position, status: statusOf(st.position, progress.get(st.id)), tasks: st._count.tasks, questions: st._count.questions, topicsDone: counts.get(st.id)?.done ?? 0, topicsTotal: counts.get(st.id)?.total ?? 0 }))
        }))
      }
    });
  });

  router.get("/roadmaps/:slug/stages/:stage", auth, async (req, res) => {
    const roadmap = await roadmapFor(req.params.slug, req.user!.role);
    const stage = await prisma.roadmapStage.findUnique({
      where: { roadmapId_slug: { roadmapId: roadmap.id, slug: String(req.params.stage) } },
      include: { tasks: { orderBy: { position: "asc" } }, resources: { where: { status: { in: [...SHOWN_STATUSES] } }, orderBy: { position: "asc" } }, _count: { select: { questions: true } } }
    });
    if (!stage) throw problem(404, "STAGE_NOT_FOUND", "Stage not found");
    const stored = (await progressOf(req.user!.id, roadmap.id)).get(stage.id);
    const status = statusOf(stage.position, stored);
    const lastFail = await prisma.roadmapTest.findFirst({ where: { userId: req.user!.id, stageId: stage.id, status: "DONE", passed: false }, orderBy: { finishedAt: "desc" }, select: { finishedAt: true } });
    const wait = retryAt(lastFail?.finishedAt ?? null, new Date());
    // a locked stage shows only its name and what it takes to get in
    if (status === "locked") return void res.json({ data: { slug: stage.slug, title: stage.title, status, questions: stage._count.questions, canJump: stage._count.questions > 0, retryAt: wait } });
    res.json({
      data: {
        slug: stage.slug, title: stage.title, status, topics: await topicTree(req.user!.id, stage.id), questions: stage._count.questions, retryAt: wait,
        resources: stage.resources.map(({ kind, creator, language, topic, url }) => ({ kind: kind.toLowerCase(), creator, language, topic, url })),
        tasks: stage.tasks.map(({ externalId, kind, title, brief, rubric }) => ({ id: externalId, kind: kind.toLowerCase(), title, brief, rubric }))
      }
    });
  });

  /** Ticks a topic or subtopic off, or back on. A tick is the student's own checklist and never opens a stage; only the test does that. */
  router.put("/roadmaps/:slug/topics/:id", auth, csrf, async (req, res) => {
    const input = parse(res, tickBody, req.body); if (!input) return;
    const roadmap = await roadmapFor(req.params.slug, req.user!.role);
    const id = String(req.params.id);
    const topic = UUID.test(id) ? await prisma.roadmapTopic.findFirst({ where: { id, stage: { roadmapId: roadmap.id } }, include: { stage: true } }) : null;
    if (!topic) throw problem(404, "TOPIC_NOT_FOUND", "Topic not found");
    const stored = (await progressOf(req.user!.id, roadmap.id)).get(topic.stageId);
    if (statusOf(topic.stage.position, stored) === "locked") throw problem(403, "STAGE_LOCKED", "Open this stage before ticking its topics");
    const userId = req.user!.id;
    await prisma.$transaction(async (tx) => {
      const rows = await tx.roadmapTopic.findMany({ where: { stageId: topic.stageId }, select: { id: true, stageId: true, parentId: true } });
      const before = new Set((await tx.roadmapTopicCheck.findMany({ where: { userId, topic: { stageId: topic.stageId } }, select: { topicId: true } })).map((c) => c.topicId));
      const after = applyTick(rows, before, topic.id, input.done);
      const add = [...after].filter((t) => !before.has(t)), drop = [...before].filter((t) => !after.has(t));
      if (add.length) await tx.roadmapTopicCheck.createMany({ data: add.map((topicId) => ({ userId, topicId })), skipDuplicates: true });
      if (drop.length) await tx.roadmapTopicCheck.deleteMany({ where: { userId, topicId: { in: drop } } });
    });
    res.json({ data: { topics: await topicTree(userId, topic.stageId) } });
  });

  /** Starts, or returns the one already running, for this person and stage. */
  async function startTest(userId: string, stageId: string, kind: "STAGE" | "JUMP", banks: BankQuestion[][], size: number) {
    const running = await prisma.roadmapTest.findFirst({ where: { userId, stageId, kind, status: "ACTIVE" } });
    const wait = running ? null : retryAt((await prisma.roadmapTest.findFirst({ where: { userId, stageId, kind, status: "DONE", passed: false }, orderBy: { finishedAt: "desc" }, select: { finishedAt: true } }))?.finishedAt ?? null, new Date());
    if (wait) throw problem(429, "TEST_COOLDOWN", "Wait a little before trying this test again", { retryAt: wait.toISOString() });
    const test = running ?? await (async () => {
      const questions = pickQuestions(banks, size);
      if (!questions.length) throw problem(409, "NO_QUESTIONS", "This stage has no test questions yet");
      return prisma.roadmapTest.create({ data: { userId, stageId, kind, snapshot: questions } });
    })();
    const served = test.snapshot as unknown as BankQuestion[];
    return { id: test.id, kind: test.kind.toLowerCase(), passPercent: PASS_PERCENT, questions: served.map(({ id, prompt, options }) => ({ id, prompt, options })) };
  }
  const bankOf = async (stageId: string): Promise<BankQuestion[]> => (await prisma.roadmapQuestion.findMany({ where: { stageId } })).map((q) => ({ id: q.id, stageId: q.stageId, prompt: q.prompt, options: q.options, answer: q.answer, explanation: q.explanation }));

  /** The test that passes a stage you are on. */
  router.post("/roadmaps/:slug/stages/:stage/test", auth, csrf, async (req, res) => {
    const roadmap = await roadmapFor(req.params.slug, req.user!.role);
    const stage = await prisma.roadmapStage.findUnique({ where: { roadmapId_slug: { roadmapId: roadmap.id, slug: String(req.params.stage) } } });
    if (!stage) throw problem(404, "STAGE_NOT_FOUND", "Stage not found");
    const status = statusOf(stage.position, (await progressOf(req.user!.id, roadmap.id)).get(stage.id));
    if (status === "locked") throw problem(403, "STAGE_LOCKED", "Pass the earlier stages first, or take a jump test");
    if (status === "passed") throw problem(409, "ALREADY_PASSED", "You have already passed this stage");
    res.json({ data: await startTest(req.user!.id, stage.id, "STAGE", [await bankOf(stage.id)], STAGE_TEST_SIZE) });
  });

  /** The test for jumping to a locked stage: questions from every earlier stage you have not passed. */
  router.post("/roadmaps/:slug/stages/:stage/jump-test", auth, csrf, async (req, res) => {
    const roadmap = await roadmapFor(req.params.slug, req.user!.role);
    const stages = await prisma.roadmapStage.findMany({ where: { roadmapId: roadmap.id }, orderBy: { position: "asc" } });
    const target = stages.find((s) => s.slug === req.params.stage);
    if (!target) throw problem(404, "STAGE_NOT_FOUND", "Stage not found");
    const progress = await progressOf(req.user!.id, roadmap.id);
    if (statusOf(target.position, progress.get(target.id)) !== "locked") throw problem(409, "NOT_LOCKED", "This stage is already open");
    const skipped = stages.filter((s) => s.position < target.position && progress.get(s.id) !== "PASSED");
    const banks = await Promise.all(skipped.map((s) => bankOf(s.id)));
    res.json({ data: await startTest(req.user!.id, target.id, "JUMP", banks, JUMP_TEST_SIZE) });
  });

  router.post("/roadmap-tests/:id/submit", auth, csrf, async (req, res) => {
    const input = parse(res, submitBody, req.body); if (!input) return;
    const id = String(req.params.id);
    const test = UUID.test(id) ? await prisma.roadmapTest.findFirst({ where: { id, userId: req.user!.id } }) : null;
    if (!test) throw problem(404, "TEST_NOT_FOUND", "Test not found");
    if (test.status !== "ACTIVE") throw problem(409, "TEST_FINISHED", "This test was already submitted");
    const snapshot = test.snapshot as unknown as BankQuestion[];
    const marked = mark(snapshot, new Map(input.answers.map((a) => [a.questionId, a.option])));
    const stage = await prisma.roadmapStage.findUniqueOrThrow({ where: { id: test.stageId } });
    const stages = await prisma.roadmapStage.findMany({ where: { roadmapId: stage.roadmapId }, select: { id: true, position: true, slug: true } });
    let opened: string | null = null;

    await prisma.$transaction(async (tx) => {
      // closing the test first means a second submit of the same test finds it already done and changes nothing
      const closed = await tx.roadmapTest.updateMany({ where: { id: test.id, status: "ACTIVE" }, data: { status: "DONE", answers: input.answers, percent: marked.percent, passed: marked.passed, finishedAt: new Date() } });
      if (closed.count !== 1) throw problem(409, "TEST_FINISHED", "This test was already submitted");
      if (!marked.passed) return;
      const rows = await tx.roadmapProgress.findMany({ where: { userId: req.user!.id, stage: { roadmapId: stage.roadmapId } }, select: { stageId: true, status: true } });
      const progress = new Map<string, Stored>(rows.map((r) => [r.stageId, r.status]));
      const set = (stageId: string, status: Stored) => tx.roadmapProgress.upsert({ where: { userId_stageId: { userId: req.user!.id, stageId } }, update: { status }, create: { userId: req.user!.id, stageId, status } });
      if (test.kind === "STAGE") {
        const next = afterPass(stages, progress, stage.id);
        await set(next.pass, "PASSED");
        if (next.open) { await set(next.open, "OPEN"); opened = stages.find((s) => s.id === next.open)!.slug; }
      } else {
        const jump = afterJump(stages, progress, stage.id);
        for (const skipped of jump.skip) await set(skipped, "SKIPPED");
        if (jump.open) { await set(jump.open, "OPEN"); opened = stage.slug; }
      }
    });
    const byId = new Map(snapshot.map((q) => [q.id, q]));
    res.json({ data: { percent: marked.percent, correct: marked.correct, total: marked.total, passed: marked.passed, passPercent: PASS_PERCENT, opened, results: marked.results.map((r) => ({ ...r, prompt: byId.get(r.id)!.prompt, options: byId.get(r.id)!.options })) } });
  });

  return router;
}
