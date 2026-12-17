// A learning mode from upload to result, against a private PostgreSQL.
import { randomUUID } from "node:crypto";
import request from "supertest";
import express from "express";
import cookieParser from "cookie-parser";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { createPapersRouter } from "../src/modules/tracks/papers.routes.js";
import { isolatedDatabase } from "./helpers/isolated.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
let iso: Awaited<ReturnType<typeof isolatedDatabase>>;
let env: ReturnType<typeof loadEnvironment>;
let app: ReturnType<typeof createApp>;
let clock = new Date("2031-01-01T10:00:00Z");
/** The timed-test routes with a clock the test can move. */
let timed: express.Express;
let admin: Person, student: Person;
type Person = { id: string; get: (path: string, on?: express.Express) => request.Test; send: (method: "post" | "put", path: string, body?: object, on?: express.Express) => request.Test };

async function person(role: "ADMIN" | "CANDIDATE"): Promise<Person> {
  const user = await iso.prisma.user.create({ data: { authSubject: randomUUID(), email: `${randomUUID().slice(0, 8)}@example.test`, role } });
  const { accessToken } = await new AuthService(iso.prisma, env).createSession(user, {});
  const csrf = await request(app).get("/api/v1/auth/csrf");
  const cookies = `access_token=${accessToken}; csrf_token=${csrf.body.data.csrfToken}`;
  return {
    id: user.id,
    get: (path, on = app) => request(on).get(`/api/v1${path}`).set("Cookie", cookies),
    send: (method, path, body = {}, on = app) => request(on)[method](`/api/v1${path}`).set("Cookie", cookies).set("x-csrf-token", csrf.body.data.csrfToken).send(body)
  };
}

const questions = `id,section,skill,type,difficulty,question,option_a,option_b,option_c,answer,explanation,resource_url
q1,Quantitative,Percentages,single_choice,easy,What is 10% of 50?,4,5,6,b,Ten percent is a tenth,https://www.youtube.com/watch?v=abc
q2,Quantitative,Percentages,numeric,medium,What is 25% of 80?,,,,20,A quarter,
q3,Logical,Series,single_choice,hard,"2, 4, 8, ?",10,16,12,b,Doubles,`;
const papers = `paper,title,company,negative_marking,section,minutes,question_id,marks,penalty
mock-1,Mock 1,,yes,Quantitative,10,q1,4,1
mock-1,,,,Quantitative,,q2,4,1
mock-1,,,,Logical,5,q3,4,1`;

beforeAll(async () => {
  iso = await isolatedDatabase(url);
  env = loadEnvironment({ NODE_ENV: "test", DATABASE_URL: iso.url, JWT_ACCESS_SECRET: "a", CSRF_SECRET: "c", LOG_LEVEL: "silent", RATE_LIMIT_MAX_REQUESTS: "100000" });
  app = createApp(iso.prisma, env);
  timed = express();
  timed.use(express.json(), cookieParser());
  timed.use("/api/v1", createPapersRouter(iso.prisma, env, () => clock));
  timed.use((error: any, _req: any, res: any, _next: any) => res.status(error.status || 500).json({ error: { code: error.code, message: error.message } }));
  admin = await person("ADMIN"); student = await person("CANDIDATE");
}, 180_000);
afterAll(() => iso.drop());

const item = async (externalId: string) => (await iso.prisma.item.findUniqueOrThrow({ where: { externalId } })).id;

describe("content", () => {
  it("is admin only, checks before writing, and imports twice without duplicates", async () => {
    await student.send("post", "/admin/content/aptitude/import", { questions, apply: true }).expect(403);
    const dry = await admin.send("post", "/admin/content/aptitude/import", { questions, papers, apply: false }).expect(200);
    expect(dry.body.data).toMatchObject({ applied: false, errors: [], summary: { newQuestions: 3, papers: 1 } });
    expect(await iso.prisma.item.count()).toBe(0);
    await admin.send("post", "/admin/content/aptitude/import", { questions, papers: papers + "\nmock-1,,,,Logical,,nope,1,0", apply: true }).expect(200).expect((r) => expect(r.body.data.applied).toBe(false));
    expect(await iso.prisma.item.count()).toBe(0);
    for (let i = 0; i < 2; i++) await admin.send("post", "/admin/content/aptitude/import", { questions, papers, apply: true }).expect(200).expect((r) => expect(r.body.data.applied).toBe(true));
    expect([await iso.prisma.item.count(), await iso.prisma.paper.count(), await iso.prisma.paperItem.count(), await iso.prisma.learningResource.count()]).toEqual([3, 1, 3, 1]);
  });

  it("stays hidden until published and opened", async () => {
    await student.get("/tracks/aptitude").expect(404);
    expect((await student.get("/tracks").expect(200)).body.data).toEqual([]);
    await admin.send("post", "/admin/content/aptitude/publish").expect(200).expect((r) => expect(r.body.data).toEqual({ questions: 3, papers: 1 }));
    await admin.send("put", "/admin/content/aptitude", { enabled: true }).expect(200);
    expect((await student.get("/tracks/aptitude").expect(200)).body.data.skills.map((s: any) => [s.slug, s.total])).toEqual([["series", 1], ["percentages", 2]]);
  });
});

describe("practice", () => {
  it("gives no answer until one is tried, and rates only the first try", async () => {
    const topic = await student.get("/tracks/aptitude/skills/percentages").expect(200);
    expect(topic.body.data.resources).toHaveLength(1);
    expect(JSON.stringify(topic.body)).not.toMatch(/"answer"|explanation|tenth/);
    const id = await item("q1"), key = randomUUID();
    const first = await student.send("post", `/items/${id}/attempts`, { response: [0], idempotencyKey: key }).expect(200);
    expect(first.body.data).toMatchObject({ correct: false, answer: [1] });
    expect(first.body.data.ratingDelta).toBeLessThan(0);
    await student.send("post", `/items/${id}/attempts`, { response: [0], idempotencyKey: key }).expect(200).expect((r) => expect(r.body.data.rating).toBe(first.body.data.rating));
    const again = await student.send("post", `/items/${id}/attempts`, { response: [1], idempotencyKey: randomUUID() }).expect(200);
    expect(again.body.data).toMatchObject({ correct: true, ratingDelta: null, rating: first.body.data.rating });
    expect(await iso.prisma.attempt.count()).toBe(2);
  });
});

describe("timed test", () => {
  let sessionId: string;
  const paper = async () => (await iso.prisma.paper.findUniqueOrThrow({ where: { slug: "mock-1" } })).id;

  it("shows one section without answers and allows one open test", async () => {
    const started = await student.send("post", `/papers/${await paper()}/sessions`, {}, timed).expect(201);
    sessionId = started.body.data.id;
    expect(started.body.data).toMatchObject({ section: 0, secondsLeft: 600 });
    expect(started.body.data.items).toHaveLength(2);
    expect(JSON.stringify(started.body)).not.toMatch(/"answer"|explanation/);
    await student.send("post", `/papers/${await paper()}/sessions`, {}, timed).expect(409);
    await student.send("post", `/items/${await item("q2")}/attempts`, { response: "20", idempotencyKey: randomUUID() }).expect(409);
    await admin.get(`/paper-sessions/${sessionId}`, timed).expect(404);
    await student.get(`/paper-sessions/${sessionId}/result`, timed).expect(409);
  });

  it("saves answers for the open section only and moves on when time runs out", async () => {
    await student.send("put", `/paper-sessions/${sessionId}/answers/${await item("q1")}`, { response: [1], marked: false }, timed).expect(200);
    await student.send("put", `/paper-sessions/${sessionId}/answers/${await item("q2")}`, { response: "21", marked: true }, timed).expect(200);
    await student.send("put", `/paper-sessions/${sessionId}/answers/${await item("q3")}`, { response: [1], marked: false }, timed).expect(409);
    clock = new Date("2031-01-01T10:11:00Z"); // one minute into section two
    await student.send("put", `/paper-sessions/${sessionId}/answers/${await item("q2")}`, { response: "20", marked: false }, timed).expect(409);
    const now = await student.get(`/paper-sessions/${sessionId}`, timed).expect(200);
    expect(now.body.data).toMatchObject({ section: 1, secondsLeft: 240 });
    await student.send("put", `/paper-sessions/${sessionId}/answers/${await item("q3")}`, { response: [1], marked: false }, timed).expect(200);
  });

  it("scores with negative marking, keeps the result if submitted twice, and records attempts", async () => {
    for (let i = 0; i < 2; i++) await student.send("post", `/paper-sessions/${sessionId}/submit`, {}, timed).expect(200).expect((r) => expect(r.body.data.status).toBe("COMPLETED"));
    const result = await student.get(`/paper-sessions/${sessionId}/result`, timed).expect(200);
    expect(result.body.data).toMatchObject({ score: 7, maxScore: 12, correct: 2, wrong: 1, skipped: 0 });
    expect(result.body.data.review[1]).toMatchObject({ correct: false, response: "21", answer: "20" });
    expect(await iso.prisma.attempt.count({ where: { paperSessionId: sessionId } })).toBe(3);
    expect((await student.get("/users/me/export").expect(200)).body.data.modes.tests).toHaveLength(1);
  });

  it("finishes an abandoned test by itself", async () => {
    clock = new Date("2031-01-02T10:00:00Z");
    const next = (await student.send("post", `/papers/${await paper()}/sessions`, {}, timed).expect(201)).body.data.id;
    clock = new Date("2031-01-03T10:00:00Z");
    const list = await student.get("/tracks/aptitude/papers", timed).expect(200);
    expect(list.body.data.openSessionId).toBeNull();
    expect((await iso.prisma.paperSession.findUniqueOrThrow({ where: { id: next } })).status).toBe("COMPLETED");
  });
});
