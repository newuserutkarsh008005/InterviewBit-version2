// Roadmaps over HTTP with real authentication and a real PostgreSQL. Runs only against TEST_DATABASE_URL, which must be local.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createPrismaClient } from "../src/config/database.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { importRoadmap } from "../src/modules/roadmaps/import.js";
import { readRoadmap } from "../src/modules/roadmaps/load.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("TEST_DATABASE_URL must be a local database");
const env = loadEnvironment({ NODE_ENV: "test", DATABASE_URL: url, JWT_ACCESS_SECRET: "test-access", CSRF_SECRET: "test-csrf", COOKIE_SECURE: "false", EXECUTION_PROVIDER: "disabled", RATE_LIMIT_MAX_REQUESTS: "100000", LOG_LEVEL: "silent" });
const prisma = createPrismaClient(url);

async function signIn() {
  const user = await prisma.user.create({ data: { authSubject: `rm|${randomUUID()}` } });
  const session = await new AuthService(prisma, env).createSession(user, {});
  const csrf = (await request(createApp(prisma, env)).get("/api/v1/auth/csrf")).body.data.csrfToken;
  const cookie = `access_token=${session.accessToken}; csrf_token=${csrf}`;
  return {
    user,
    get: (path: string) => request(createApp(prisma, env)).get(`/api/v1${path}`).set("cookie", cookie),
    put: (path: string, body: object = {}) => request(createApp(prisma, env)).put(`/api/v1${path}`).set("cookie", cookie).set("x-csrf-token", csrf).send(body),
    putNoCsrf: (path: string) => request(createApp(prisma, env)).put(`/api/v1${path}`).set("cookie", cookie).send({ done: true }),
    post: (path: string, body: object = {}) => request(createApp(prisma, env)).post(`/api/v1${path}`).set("cookie", cookie).set("x-csrf-token", csrf).send(body),
    postNoCsrf: (path: string) => request(createApp(prisma, env)).post(`/api/v1${path}`).set("cookie", cookie).send({})
  };
}
type Client = Awaited<ReturnType<typeof signIn>>;

/** The right answers for a test, read from the copy the server stored with it. */
async function rightAnswers(testId: string) {
  const test = await prisma.roadmapTest.findUniqueOrThrow({ where: { id: testId } });
  return (test.snapshot as Array<{ id: string; answer: number; options: string[] }>).map((q) => ({ questionId: q.id, option: q.answer }));
}
async function wrongAnswers(testId: string) {
  const test = await prisma.roadmapTest.findUniqueOrThrow({ where: { id: testId } });
  return (test.snapshot as Array<{ id: string; answer: number; options: string[] }>).map((q) => ({ questionId: q.id, option: (q.answer + 1) % q.options.length }));
}
const statuses = async (c: Client) => (await c.get("/roadmaps/fullstack")).body.data.sections.flatMap((s: any) => s.stages).map((s: any) => s.status);
const firstThree = async (c: Client) => (await statuses(c)).slice(0, 3);

beforeAll(async () => {
  const { roadmap, errors } = readRoadmap(JSON.parse(fs.readFileSync(new URL("../../docs/roadmap/fullstack.json", import.meta.url), "utf8")));
  expect(errors).toEqual([]);
  await importRoadmap(prisma, roadmap!);
}, 60_000);
afterAll(() => prisma.$disconnect());

describe("importing", () => {
  it("is safe to run again and keeps ids, stages and counts steady", async () => {
    const before = await prisma.roadmapStage.findMany({ select: { id: true, slug: true, position: true }, orderBy: { position: "asc" } });
    const { roadmap } = readRoadmap(JSON.parse(fs.readFileSync(new URL("../../docs/roadmap/fullstack.json", import.meta.url), "utf8")));
    const report = await importRoadmap(prisma, roadmap!);
    expect(report).toMatchObject({ roadmap: "fullstack", stages: 22, tasks: 126, questions: 440 });
    expect(await prisma.roadmapStage.findMany({ select: { id: true, slug: true, position: true }, orderBy: { position: "asc" } })).toEqual(before);
    expect(before.map((s) => s.position)).toEqual(Array.from({ length: 22 }, (_, i) => i + 1));
  }, 60_000);
});

describe("reading", () => {
  it("needs a session", async () => {
    expect((await request(createApp(prisma, env)).get("/api/v1/roadmaps")).status).toBe(401);
  });

  it("lists roadmaps and opens only the first stage once started", async () => {
    const c = await signIn();
    expect((await c.get("/roadmaps")).body.data.find((r: any) => r.slug === "fullstack")).toMatchObject({ stages: 22, passed: 0, enrolled: false });
    expect(await statuses(c)).toEqual(["open", ...Array(21).fill("locked")]);
    expect((await c.postNoCsrf("/roadmaps/fullstack/enroll")).status).toBe(403);
    expect((await c.post("/roadmaps/fullstack/enroll")).status).toBe(200);
    expect((await c.post("/roadmaps/fullstack/enroll")).status).toBe(200); // again changes nothing
    expect(await prisma.roadmapProgress.count({ where: { userId: c.user.id } })).toBe(1);
    expect((await c.get("/roadmaps/nope")).status).toBe(404);
  });

  it("shows an open stage in full but a locked one only by name, and never shows answers or unverified links", async () => {
    const c = await signIn();
    const open = (await c.get("/roadmaps/fullstack/stages/s1b1")).body.data;
    expect(open).toMatchObject({ status: "open", questions: 20 });
    expect(open.tasks).toHaveLength(5);
    expect(open.topics).toHaveLength(4);
    expect(open.resources.every((r: any) => r.url)).toBe(true);
    expect(JSON.stringify(open)).not.toMatch(/"answer"/);
    const locked = (await c.get("/roadmaps/fullstack/stages/s1b2")).body.data;
    expect(locked).toMatchObject({ status: "locked", canJump: true });
    expect(locked.tasks).toBeUndefined(); expect(locked.topics).toBeUndefined();
  });
});

describe("topics, videos and ticks", () => {
  const stageTopics = async (c: Client, stage: string) => (await c.get(`/roadmaps/fullstack/stages/${stage}`)).body.data.topics as Array<{ id: string; title: string; done: boolean; video: any; subtopics: Array<{ id: string; title: string; done: boolean }> }>;
  const progress = async (c: Client, stage: string) => (await c.get("/roadmaps/fullstack")).body.data.sections.flatMap((s: any) => s.stages).find((x: any) => x.slug === stage);

  it("lists major topics with subtopics and a video link on each", async () => {
    const c = await signIn();
    const topics = await stageTopics(c, "s1b1");
    expect(topics.map((t) => t.title)).toEqual(["JavaScript basics", "Errors, modules and async code", "How JavaScript really works", "Problem solving"]);
    expect(topics[0]!.subtopics).toHaveLength(6);
    expect(topics[0]!.video).toMatchObject({ creator: "CodeWithHarry", language: "hi" });
    expect(topics[0]!.video.url).toMatch(/^https:\/\/www\.youtube\.com\/watch\?v=/);
    // every topic carries a video link; open the next stage for this student to look at one
    const second = await prisma.roadmapStage.findFirstOrThrow({ where: { slug: "s1b2" } });
    await prisma.roadmapProgress.create({ data: { userId: c.user.id, stageId: second.id, status: "OPEN" } });
    expect((await stageTopics(c, "s1b2")).every((t) => t.video && /youtube\.com/.test(t.video.url))).toBe(true);
    expect(topics.every((t) => !t.done)).toBe(true);
  });

  it("ticks a topic with its subtopics, then one subtopic, and counts progress on the map", async () => {
    const c = await signIn();
    const [first] = await stageTopics(c, "s1b1");
    const a = await c.put(`/roadmaps/fullstack/topics/${first!.id}`, { done: true });
    expect(a.status).toBe(200);
    expect(a.body.data.topics[0]).toMatchObject({ done: true });
    expect(a.body.data.topics[0].subtopics.every((s: any) => s.done)).toBe(true);
    expect(await progress(c, "s1b1")).toMatchObject({ topicsDone: 6, topicsTotal: 18 });
    const one = first!.subtopics[2]!;
    const b = await c.put(`/roadmaps/fullstack/topics/${one.id}`, { done: false });
    expect(b.body.data.topics[0].done).toBe(false); // a major topic is not ticked unless all of it is
    expect(b.body.data.topics[0].subtopics.filter((s: any) => s.done)).toHaveLength(5);
    expect(await progress(c, "s1b1")).toMatchObject({ topicsDone: 5 });
  });

  it("is the student's own list: others do not see it, and it never opens a stage", async () => {
    const a = await signIn(), b = await signIn();
    for (const t of await stageTopics(a, "s1b1")) await a.put(`/roadmaps/fullstack/topics/${t.id}`, { done: true });
    expect((await progress(a, "s1b1")).topicsDone).toBe(18);
    expect((await stageTopics(b, "s1b1")).every((t) => !t.done)).toBe(true);
    expect(await statuses(a)).toEqual(["open", ...Array(21).fill("locked")]);
  });

  it("refuses a locked stage, an unknown topic, a topic of another roadmap, and a bad body; and needs CSRF", async () => {
    const c = await signIn();
    const locked = await prisma.roadmapTopic.findFirstOrThrow({ where: { stage: { slug: "s1b2" } } });
    const refused = await c.put(`/roadmaps/fullstack/topics/${locked.id}`, { done: true });
    expect(refused.status).toBe(403); expect(refused.body.error.code).toBe("STAGE_LOCKED");
    expect((await c.put(`/roadmaps/fullstack/topics/${randomUUID()}`, { done: true })).status).toBe(404);
    expect((await c.put("/roadmaps/fullstack/topics/not-a-uuid", { done: true })).status).toBe(404);
    const [open] = await stageTopics(c, "s1b1");
    expect((await c.put(`/roadmaps/fullstack/topics/${open!.id}`, { done: "yes" })).status).toBe(400);
    expect((await c.put(`/roadmaps/fullstack/topics/${open!.id}`, { done: true, extra: 1 })).status).toBe(400);
    expect((await c.putNoCsrf(`/roadmaps/fullstack/topics/${open!.id}`)).status).toBe(403);
    expect(await prisma.roadmapTopicCheck.count({ where: { userId: c.user.id } })).toBe(0);
  });

  it("keeps a student's ticks when the file is imported again", async () => {
    const c = await signIn();
    const [first] = await stageTopics(c, "s1b1");
    await c.put(`/roadmaps/fullstack/topics/${first!.id}`, { done: true });
    const { roadmap } = readRoadmap(JSON.parse(fs.readFileSync(new URL("../../docs/roadmap/fullstack.json", import.meta.url), "utf8")));
    await importRoadmap(prisma, roadmap!);
    expect((await progress(c, "s1b1")).topicsDone).toBe(6);
    expect((await stageTopics(c, "s1b1"))[0]!.id).toBe(first!.id);
  }, 60_000);
});

describe("the stage test", () => {
  it("serves questions without answers, and refuses a locked stage", async () => {
    const c = await signIn();
    const started = await c.post("/roadmaps/fullstack/stages/s1b1/test");
    expect(started.status).toBe(200);
    expect(started.body.data.questions).toHaveLength(10);
    expect(JSON.stringify(started.body.data)).not.toMatch(/answer|explanation/);
    expect((await c.post("/roadmaps/fullstack/stages/s1b1/test")).body.data.id).toBe(started.body.data.id); // the running one comes back
    const locked = await c.post("/roadmaps/fullstack/stages/s1b2/test");
    expect(locked.status).toBe(403); expect(locked.body.error.code).toBe("STAGE_LOCKED");
  });

  it("fails below the mark, makes the student wait, and does not open the next stage", async () => {
    const c = await signIn();
    const test = (await c.post("/roadmaps/fullstack/stages/s1b1/test")).body.data;
    const done = await c.post(`/roadmap-tests/${test.id}/submit`, { answers: await wrongAnswers(test.id) });
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({ passed: false, percent: 0, opened: null });
    expect(done.body.data.results[0]).toHaveProperty("explanation");
    expect(await statuses(c)).toEqual(["open", ...Array(21).fill("locked")]);
    const again = await c.post("/roadmaps/fullstack/stages/s1b1/test");
    expect(again.status).toBe(429);
    expect(again.body.error.code).toBe("TEST_COOLDOWN");
    expect((await c.get("/roadmaps/fullstack/stages/s1b1")).body.data.retryAt).toBeTruthy();
    // ten minutes later it is allowed, with a fresh test
    await prisma.roadmapTest.updateMany({ where: { id: test.id }, data: { finishedAt: new Date(Date.now() - 11 * 60_000) } });
    const retry = await c.post("/roadmaps/fullstack/stages/s1b1/test");
    expect(retry.status).toBe(200);
    expect(retry.body.data.id).not.toBe(test.id);
  });

  it("passes with more than half right, opens the next stage, and cannot be submitted twice", async () => {
    const c = await signIn();
    const test = (await c.post("/roadmaps/fullstack/stages/s1b1/test")).body.data;
    const right = await rightAnswers(test.id);
    const done = await c.post(`/roadmap-tests/${test.id}/submit`, { answers: right });
    expect(done.body.data).toMatchObject({ passed: true, percent: 100, opened: "s1b2" });
    expect(await firstThree(c)).toEqual(["passed", "open", "locked"]);
    expect((await c.post(`/roadmap-tests/${test.id}/submit`, { answers: right })).status).toBe(409);
    expect((await c.post("/roadmaps/fullstack/stages/s1b1/test")).body.error.code).toBe("ALREADY_PASSED");
  });

  it("counts exactly half as a fail", async () => {
    const c = await signIn();
    const test = (await c.post("/roadmaps/fullstack/stages/s1b1/test")).body.data;
    const right = await rightAnswers(test.id), wrong = await wrongAnswers(test.id);
    const mixed = [...right.slice(0, 5), ...wrong.slice(5)];
    expect((await c.post(`/roadmap-tests/${test.id}/submit`, { answers: mixed })).body.data).toMatchObject({ percent: 50, passed: false });
  });

  it("will not let someone else submit or read a test, and rejects bad bodies and unknown ids", async () => {
    const a = await signIn(), b = await signIn();
    const test = (await a.post("/roadmaps/fullstack/stages/s1b1/test")).body.data;
    expect((await b.post(`/roadmap-tests/${test.id}/submit`, { answers: [] })).status).toBe(404);
    expect((await a.post(`/roadmap-tests/${test.id}/submit`, { answers: [{ questionId: "x", option: 1 }] })).status).toBe(400);
    expect((await a.post(`/roadmap-tests/${test.id}/submit`, { answers: [], extra: 1 })).status).toBe(400);
    expect((await a.post("/roadmap-tests/not-a-uuid/submit", { answers: [] })).status).toBe(404);
    expect((await prisma.roadmapTest.findUniqueOrThrow({ where: { id: test.id } })).status).toBe("ACTIVE");
  });

  it("marks a test from the questions as served, even if the bank changes afterwards", async () => {
    const c = await signIn();
    const test = (await c.post("/roadmaps/fullstack/stages/s1b1/test")).body.data;
    const right = await rightAnswers(test.id);
    await prisma.roadmapQuestion.updateMany({ where: { stage: { slug: "s1b1" } }, data: { answer: 3 } });
    try {
      expect((await c.post(`/roadmap-tests/${test.id}/submit`, { answers: right })).body.data.percent).toBe(100);
    } finally {
      // put the bank back the way the file has it
      const { roadmap } = readRoadmap(JSON.parse(fs.readFileSync(new URL("../../docs/roadmap/fullstack.json", import.meta.url), "utf8")));
      await importRoadmap(prisma, roadmap!);
    }
  }, 60_000);
});

describe("jumping ahead", () => {
  it("draws from every stage being skipped, opens the target, and marks the others skipped, not passed", async () => {
    const c = await signIn();
    expect((await c.post("/roadmaps/fullstack/enroll")).status).toBe(200);
    const jump = await c.post("/roadmaps/fullstack/stages/s1b3/jump-test");
    expect(jump.status).toBe(200);
    expect(jump.body.data.kind).toBe("jump");
    expect(jump.body.data.questions).toHaveLength(15);
    const snapshot = (await prisma.roadmapTest.findUniqueOrThrow({ where: { id: jump.body.data.id } })).snapshot as Array<{ stageId: string }>;
    expect(new Set(snapshot.map((q) => q.stageId)).size).toBe(3 - 1); // stages 1 and 2
    const done = await c.post(`/roadmap-tests/${jump.body.data.id}/submit`, { answers: await rightAnswers(jump.body.data.id) });
    expect(done.body.data).toMatchObject({ passed: true, opened: "s1b3" });
    expect(await firstThree(c)).toEqual(["skipped", "skipped", "open"]);
    // a skipped stage can still be passed for real
    const real = (await c.post("/roadmaps/fullstack/stages/s1b1/test")).body.data;
    expect((await c.post(`/roadmap-tests/${real.id}/submit`, { answers: await rightAnswers(real.id) })).body.data.opened).toBeNull(); // the next stage already has progress
    expect(await firstThree(c)).toEqual(["passed", "skipped", "open"]);
  });

  it("is refused for a stage that is already open", async () => {
    const c = await signIn();
    expect((await c.post("/roadmaps/fullstack/stages/s1b1/jump-test")).body.error.code).toBe("NOT_LOCKED");
  });
});
