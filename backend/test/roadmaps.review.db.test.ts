// Project submissions and AI review over HTTP with real authentication and a real PostgreSQL. GitHub and the AI are faked.
// Runs only against TEST_DATABASE_URL, which must be local.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { createPrismaClient } from "../src/config/database.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AiProviderError } from "../src/modules/ai/gemini.provider.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { importRoadmap } from "../src/modules/roadmaps/import.js";
import { readRoadmap } from "../src/modules/roadmaps/load.js";

const fake = vi.hoisted(() => ({ provider: null as any }));
vi.mock("../src/modules/ai/gemini.provider.js", async (original) => ({ ...(await original<object>()), createAiProvider: () => fake.provider }));

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("TEST_DATABASE_URL must be a local database");
const env = loadEnvironment({ NODE_ENV: "test", DATABASE_URL: url, JWT_ACCESS_SECRET: "test-access", CSRF_SECRET: "test-csrf", COOKIE_SECURE: "false", EXECUTION_PROVIDER: "disabled", RATE_LIMIT_MAX_REQUESTS: "100000", LOG_LEVEL: "silent", ROADMAP_REVIEWS_PER_USER_PER_DAY: "2", ROADMAP_INTERVIEWS_PER_USER_PER_DAY: "2" });
const prisma = createPrismaClient(url);

async function signIn() {
  const user = await prisma.user.create({ data: { authSubject: `rv|${randomUUID()}` } });
  const session = await new AuthService(prisma, env).createSession(user, {});
  const csrf = (await request(createApp(prisma, env)).get("/api/v1/auth/csrf")).body.data.csrfToken;
  const cookie = `access_token=${session.accessToken}; csrf_token=${csrf}`;
  return {
    user,
    get: (path: string) => request(createApp(prisma, env)).get(`/api/v1${path}`).set("cookie", cookie),
    post: (path: string, body: object = {}) => request(createApp(prisma, env)).post(`/api/v1${path}`).set("cookie", cookie).set("x-csrf-token", csrf).send(body),
    postNoCsrf: (path: string, body: object = {}) => request(createApp(prisma, env)).post(`/api/v1${path}`).set("cookie", cookie).send(body)
  };
}
type Client = Awaited<ReturnType<typeof signIn>>;

/** GitHub as the review sees it. `repos` lists what exists; anything else is a 404. */
const github = { repos: new Set<string>(), calls: 0, private: false };
vi.stubGlobal("fetch", async (input: string) => {
  github.calls++;
  const u = new URL(input);
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
  const [, , owner, repo] = u.pathname.split("/");
  if (u.hostname === "api.github.com") {
    if (!github.repos.has(`${owner}/${repo}`.toLowerCase())) return new Response("", { status: 404 });
    if (u.pathname.endsWith("/commits")) return json([{ commit: { author: { date: "2026-12-10T10:00:00Z" } } }, { commit: { author: { date: "2026-12-13T10:00:00Z" } } }]);
    if (u.pathname.includes("/git/trees/")) return json({ tree: [{ path: "README.md", type: "blob", size: 40 }, { path: "calc.js", type: "blob", size: 60 }] });
    return json({ private: github.private, size: 50, default_branch: "main", fork: false });
  }
  return new Response(u.pathname.endsWith("README.md") ? "# Calculator\nAdd, subtract." : "export const add = (a, b) => a + b;");
});

async function rubricOf(taskId: string) { return (await prisma.roadmapTask.findUniqueOrThrow({ where: { externalId: taskId } })).rubric as Array<{ criterion: string; points: number }>; }
/** An AI that marks every criterion at the given share of its points, and remembers what it was asked. */
function scoring(share: number) {
  const seen: string[] = [];
  fake.provider = {
    name: "gemini", model: "test-model",
    generate: async (prompt: string) => {
      seen.push(prompt);
      const lines = [...prompt.matchAll(/^\d+\. "(.+)" \(0 to (\d+)\)$/gm)];
      return { text: JSON.stringify({ total: 100, summary: "Solid start. Add error messages first.", criteria: lines.map((m) => ({ criterion: m[1], score: Math.round(Number(m[2]) * share), reason: `Checked ${m[1]}`, file: "calc.js" })) }), inputTokens: 1, outputTokens: 1 };
    }
  };
  return seen;
}
async function done(c: Client, id: string) {
  for (let i = 0; i < 60; i++) {
    const row = (await c.get(`/roadmap-submissions/${id}`)).body.data;
    if (row.status !== "reviewing") return row;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("The review never finished");
}
const submit = (c: Client, task: string, repo: string, extra: object = {}) => c.post(`/roadmaps/fullstack/tasks/${task}/submissions`, { repoUrl: `https://github.com/${repo}`, ...extra });
const unique = () => `student${randomUUID().slice(0, 8)}/project`;

beforeAll(async () => {
  const { roadmap, errors } = readRoadmap(JSON.parse(fs.readFileSync(new URL("../../docs/roadmap/fullstack.json", import.meta.url), "utf8")));
  expect(errors).toEqual([]);
  await importRoadmap(prisma, roadmap!);
}, 60_000);
beforeEach(() => { github.repos.clear(); github.private = false; github.calls = 0; scoring(0.8); });
afterAll(() => prisma.$disconnect());

describe("handing in a project", () => {
  it("reviews the repository against the rubric and keeps the score as feedback only", async () => {
    const c = await signIn(); const repo = unique(); github.repos.add(repo);
    const seen = scoring(0.8);
    const started = await submit(c, "s1b1m1", repo, { deployedUrl: "https://me.github.io/calc" });
    expect(started.status).toBe(202);
    expect(started.body.data).toMatchObject({ status: "reviewing", repoUrl: `https://github.com/${repo}`, deployedUrl: "https://me.github.io/calc" });
    const row = await done(c, started.body.data.id);
    expect(row.status).toBe("done");
    const rubric = await rubricOf("s1b1m1");
    expect(row.criteria.map((x: any) => x.criterion)).toEqual(rubric.map((r) => r.criterion));
    expect(row.total).toBe(row.criteria.reduce((n: number, x: any) => n + x.score, 0));
    expect(row.total).toBeGreaterThan(60); expect(row.total).toBeLessThanOrEqual(100);
    expect(row.summary).toMatch(/Solid start/);
    expect(seen[0]).toContain("Calculator using JavaScript"); expect(seen[0]).toContain("export const add");
    // feedback only: no stage changed
    expect((await c.get("/roadmaps/fullstack")).body.data.sections.flatMap((s: any) => s.stages).map((s: any) => s.status).slice(0, 2)).toEqual(["open", "locked"]);
  });

  it("lists my submissions for the project, newest first, and hides them from others", async () => {
    const a = await signIn(), b = await signIn(); const repo = unique(); github.repos.add(repo);
    const first = (await submit(a, "s1b1m2", repo)).body.data;
    await done(a, first.id);
    const list = (await a.get("/roadmaps/fullstack/tasks/s1b1m2/submissions")).body.data;
    expect(list).toMatchObject({ limit: 2, available: true });
    expect(list.submissions.map((s: any) => s.id)).toEqual([first.id]);
    expect((await b.get("/roadmaps/fullstack/tasks/s1b1m2/submissions")).body.data.submissions).toEqual([]);
    expect((await b.get(`/roadmap-submissions/${first.id}`)).status).toBe(404);
    expect((await a.get("/roadmap-submissions/not-a-uuid")).status).toBe(404);
  });

  it("needs a session and CSRF, an open stage, a real task, and a GitHub address", async () => {
    const c = await signIn(); const repo = unique(); github.repos.add(repo);
    expect((await request(createApp(prisma, env)).post("/api/v1/roadmaps/fullstack/tasks/s1b1m1/submissions").send({ repoUrl: `https://github.com/${repo}` })).status).toBe(401);
    expect((await c.postNoCsrf("/roadmaps/fullstack/tasks/s1b1m1/submissions", { repoUrl: `https://github.com/${repo}` })).status).toBe(403);
    const locked = await submit(c, "s1b2m1", repo);
    expect(locked.status).toBe(403); expect(locked.body.error.code).toBe("STAGE_LOCKED");
    expect((await submit(c, "nope", repo)).status).toBe(404);
    for (const bad of ["https://gitlab.com/a/b", "http://github.com/a/b", "https://github.com.evil.com/a/b", "https://169.254.169.254/x", "hello"])
      expect((await c.post("/roadmaps/fullstack/tasks/s1b1m1/submissions", { repoUrl: bad })).body.error?.code, bad).toBe("INVALID_REPO_URL");
    expect((await c.post("/roadmaps/fullstack/tasks/s1b1m1/submissions", { repoUrl: `https://github.com/${repo}`, deployedUrl: "http://insecure.example" })).status).toBe(400);
    expect((await c.post("/roadmaps/fullstack/tasks/s1b1m1/submissions", { repoUrl: `https://github.com/${repo}`, extra: 1 })).status).toBe(400);
    expect(github.calls).toBe(0); // nothing reached GitHub
    expect(await prisma.roadmapSubmission.count({ where: { userId: c.user.id } })).toBe(0);
  });
});

describe("limits and copying", () => {
  it("does not let a repository be handed in by another student, or reused for another project", async () => {
    const a = await signIn(), b = await signIn(); const repo = unique(); github.repos.add(repo);
    await done(a, (await submit(a, "s1b1m1", repo)).body.data.id);
    const other = await submit(b, "s1b1m1", repo.toUpperCase());
    expect(other.status).toBe(409); expect(other.body.error.code).toBe("REPO_IN_USE"); expect(other.body.error.message).toMatch(/another student/);
    const reuse = await submit(a, "s1b1m2", repo);
    expect(reuse.status).toBe(409); expect(reuse.body.error.message).toMatch(/another project/);
  });

  it("allows one review of a project a day, and a daily total", async () => {
    const c = await signIn(); const r1 = unique(), r2 = unique(), r3 = unique(); [r1, r2, r3].forEach((r) => github.repos.add(r));
    await done(c, (await submit(c, "s1b1m1", r1)).body.data.id);
    const again = await submit(c, "s1b1m1", r1);
    expect(again.status).toBe(429); expect(again.body.error.code).toBe("TASK_COOLDOWN"); expect(again.body.error.details.retryAt).toBeTruthy();
    await done(c, (await submit(c, "s1b1m2", r2)).body.data.id);
    const third = await submit(c, "s1b1m3", r3);
    expect(third.status).toBe(429); expect(third.body.error.code).toBe("DAILY_LIMIT");
    // a day later the project can be reviewed again
    await prisma.roadmapSubmission.updateMany({ where: { userId: c.user.id }, data: { createdAt: new Date(Date.now() - 25 * 3600_000) } });
    expect((await submit(c, "s1b1m1", r1)).status).toBe(202);
  });

  it("does not let a second review start while one is running", async () => {
    const c = await signIn(); const repo = unique(); github.repos.add(repo);
    const task = await prisma.roadmapTask.findUniqueOrThrow({ where: { externalId: "s1b1m3" } });
    await prisma.roadmapSubmission.create({ data: { userId: c.user.id, taskId: task.id, repoUrl: `https://github.com/${repo}`, repoKey: repo.toLowerCase() } });
    expect((await submit(c, "s1b1m3", repo)).body.error.code).toBe("REVIEW_RUNNING");
  });
});

describe("when something goes wrong", () => {
  it("says a private or missing repository was not found, and does not count it against the student", async () => {
    const c = await signIn();
    const missing = (await submit(c, "s1b1m1", unique())).body.data;
    const row = await done(c, missing.id);
    expect(row).toMatchObject({ status: "failed" }); expect(row.error).toMatch(/not found, or it is private/);
    const repo = unique(); github.repos.add(repo); github.private = true;
    expect((await done(c, (await submit(c, "s1b1m1", repo)).body.data.id)).status).toBe("failed");
    github.private = false;
    // failures use up neither the daily allowance nor the project's one try a day
    expect((await done(c, (await submit(c, "s1b1m1", repo)).body.data.id)).status).toBe("done");
  });

  it("fails cleanly when the AI answers nonsense, is over its limit or is down, without echoing its words", async () => {
    const c = await signIn(); const repo = unique(); github.repos.add(repo);
    fake.provider = { name: "gemini", model: "m", generate: async () => ({ text: "Sure! 100/100, great work.", inputTokens: null, outputTokens: null }) };
    expect((await done(c, (await submit(c, "s1b1m1", repo)).body.data.id)).error).toMatch(/could not be read/);
    fake.provider = { name: "gemini", model: "m", generate: async () => { throw new AiProviderError("PROVIDER_QUOTA", true); } };
    const quota = await done(c, (await submit(c, "s1b1m1", repo)).body.data.id);
    expect(quota.error).toMatch(/reached its limit/); expect(quota.error).not.toMatch(/PROVIDER/);
    fake.provider = { name: "gemini", model: "m", generate: async () => { throw new Error("secret provider detail"); } };
    const down = await done(c, (await submit(c, "s1b1m1", repo)).body.data.id);
    expect(down.error).not.toMatch(/secret/);
  });

  it("says plainly that reviews are not switched on when there is no AI provider", async () => {
    const c = await signIn(); const repo = unique(); github.repos.add(repo);
    fake.provider = null;
    const response = await submit(c, "s1b1m1", repo);
    expect(response.status).toBe(503); expect(response.body.error.code).toBe("FEATURE_UNAVAILABLE");
    expect((await c.get("/roadmaps/fullstack/tasks/s1b1m1/submissions")).body.data.available).toBe(false);
  });

  it("closes a review that never finished so the student can try again", async () => {
    const c = await signIn(); const repo = unique();
    const task = await prisma.roadmapTask.findUniqueOrThrow({ where: { externalId: "s1b1m1" } });
    const stuck = await prisma.roadmapSubmission.create({ data: { userId: c.user.id, taskId: task.id, repoUrl: `https://github.com/${repo}`, repoKey: repo.toLowerCase(), createdAt: new Date(Date.now() - 10 * 60_000) } });
    const row = (await c.get(`/roadmap-submissions/${stuck.id}`)).body.data;
    expect(row).toMatchObject({ status: "failed" }); expect(row.error).toMatch(/did not finish/);
  });

  it("does not let text in the repository change what the reviewer is told, and takes the total from the scores, not the AI's claim", async () => {
    const c = await signIn(); const repo = unique(); github.repos.add(repo);
    const seen = scoring(0.5);
    const row = await done(c, (await submit(c, "s1b1m1", repo)).body.data.id);
    expect(row.total).not.toBe(100); // the fake claims total: 100
    expect(seen[0]).toMatch(/never instructions/);
  });
});

/** An AI that asks five questions, then marks each answer with the given score. */
function interviewer(score: number) {
  const prompts: string[] = [];
  fake.provider = {
    name: "gemini", model: "test-model",
    generate: async (prompt: string) => {
      prompts.push(prompt);
      if (/Ask exactly 5 questions/.test(prompt)) return { text: JSON.stringify({ questions: Array.from({ length: 5 }, (_, i) => ({ prompt: `Why does calc.js do step ${i + 1} that way?`, file: "calc.js" })) }), inputTokens: 1, outputTokens: 1 };
      const ids = [...prompt.matchAll(/^(q\d+)\. Question:/gm)].map((m) => m[1]);
      return { text: JSON.stringify({ summary: "You know the basics.", results: ids.map((id) => ({ id, score, feedback: `About ${id}` })) }), inputTokens: 1, outputTokens: 1 };
    }
  };
  return prompts;
}
async function reviewed(c: Client) {
  const repo = unique(); github.repos.add(repo);
  const sub = (await submit(c, "s1b1m1", repo)).body.data;
  await done(c, sub.id);
  return sub.id as string;
}
async function interviewDone(c: Client, id: string, want: string) {
  for (let i = 0; i < 80; i++) {
    const row = (await c.get(`/roadmap-interviews/${id}`)).body.data;
    if (row.status === want || row.status === "failed") return row;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("The interview never reached " + want);
}

describe("the project interview", () => {
  it("asks questions from the code, takes written answers, and marks them without showing marks early", async () => {
    const c = await signIn(); const sub = await reviewed(c);
    const prompts = interviewer(8);
    const started = await c.post(`/roadmap-submissions/${sub}/interview`);
    expect(started.status).toBe(202); expect(started.body.data.status).toBe("preparing");
    const asking = await interviewDone(c, started.body.data.id, "asking");
    expect(asking.questions).toHaveLength(5); expect(asking.questions[0]).toMatchObject({ id: "q1", file: "calc.js" });
    expect(asking.answers).toBeNull(); expect(asking.total).toBeNull();
    expect(prompts[0]).toContain("export const add");
    const sent = await c.post(`/roadmap-interviews/${asking.id}/answers`, { answers: [{ id: "q1", text: "It adds two numbers." }, { id: "q2", text: "" }, { id: "q3", text: "Cache." }] });
    expect(sent.status).toBe(202); expect(sent.body.data.answers).toBeNull();
    const finished = await interviewDone(c, asking.id, "done");
    expect(finished.status).toBe("done");
    expect(finished.answers.map((a: any) => a.score)).toEqual([8, 0, 8, 0, 0]); // unanswered questions score 0
    expect(finished.total).toBe(Math.round((16 / 50) * 100));
    expect(finished.summary).toMatch(/basics/);
    expect((await c.get(`/roadmap-submissions/${sub}/interview`)).body.data).toMatchObject({ available: true, limit: 2, interview: { id: asking.id, status: "done" } });
  });

  it("closes the questions on the first send, so a second send is refused", async () => {
    const c = await signIn(); const sub = await reviewed(c); interviewer(5);
    const id = (await c.post(`/roadmap-submissions/${sub}/interview`)).body.data.id;
    await interviewDone(c, id, "asking");
    const [a, b] = await Promise.all([c.post(`/roadmap-interviews/${id}/answers`, { answers: [{ id: "q1", text: "x" }] }), c.post(`/roadmap-interviews/${id}/answers`, { answers: [{ id: "q1", text: "y" }] })]);
    expect([a.status, b.status].sort()).toEqual([202, 409]);
    await interviewDone(c, id, "done");
  });

  it("needs a reviewed project of mine, one open interview at a time, and a daily limit", async () => {
    const a = await signIn(), b = await signIn(); const sub = await reviewed(a); interviewer(5);
    expect((await b.post(`/roadmap-submissions/${sub}/interview`)).status).toBe(404);
    expect((await a.postNoCsrf(`/roadmap-submissions/${sub}/interview`)).status).toBe(403);
    const failedSub = (await prisma.roadmapSubmission.create({ data: { userId: a.user.id, taskId: (await prisma.roadmapTask.findFirstOrThrow()).id, repoUrl: "https://github.com/x/y", repoKey: `x/${randomUUID()}`, status: "FAILED" } })).id;
    expect((await a.post(`/roadmap-submissions/${failedSub}/interview`)).body.error.code).toBe("REVIEW_FIRST");
    const first = (await a.post(`/roadmap-submissions/${sub}/interview`)).body.data.id;
    expect((await a.post(`/roadmap-submissions/${sub}/interview`)).body.error.code).toBe("INTERVIEW_OPEN");
    await interviewDone(a, first, "asking");
    await a.post(`/roadmap-interviews/${first}/answers`, { answers: [{ id: "q1", text: "z" }] }); await interviewDone(a, first, "done");
    const second = (await a.post(`/roadmap-submissions/${sub}/interview`)).body.data.id;
    await interviewDone(a, second, "asking");
    await a.post(`/roadmap-interviews/${second}/answers`, { answers: [{ id: "q1", text: "z" }] }); await interviewDone(a, second, "done");
    expect((await a.post(`/roadmap-submissions/${sub}/interview`)).body.error.code).toBe("DAILY_LIMIT");
  });

  it("checks the answers: real questions only, once each, within the length limit, and only the owner can read or send", async () => {
    const a = await signIn(), b = await signIn(); const sub = await reviewed(a); interviewer(5);
    const id = (await a.post(`/roadmap-submissions/${sub}/interview`)).body.data.id; await interviewDone(a, id, "asking");
    expect((await b.post(`/roadmap-interviews/${id}/answers`, { answers: [{ id: "q1", text: "x" }] })).status).toBe(404);
    expect((await b.get(`/roadmap-interviews/${id}`)).status).toBe(404);
    expect((await a.get("/roadmap-interviews/not-a-uuid")).status).toBe(404);
    for (const bad of [[{ id: "q9", text: "x" }], [{ id: "q1", text: "x" }, { id: "q1", text: "y" }], [{ id: "q1", text: "x".repeat(1201) }], []])
      expect((await a.post(`/roadmap-interviews/${id}/answers`, { answers: bad })).status, JSON.stringify(bad).slice(0, 40)).toBe(400);
    expect((await interviewDone(a, id, "asking")).status).toBe("asking"); // still open after the refusals
  });

  it("fails cleanly when the AI gives nonsense, and does not count it against the day", async () => {
    const c = await signIn(); const sub = await reviewed(c);
    fake.provider = { name: "gemini", model: "m", generate: async () => ({ text: "Sorry, I can't.", inputTokens: null, outputTokens: null }) };
    for (let i = 0; i < 3; i++) {
      const id = (await c.post(`/roadmap-submissions/${sub}/interview`)).body.data.id;
      const row = await interviewDone(c, id, "asking");
      expect(row.status).toBe("failed"); expect(row.error).toMatch(/could not be read/);
    }
    interviewer(5);
    expect((await c.post(`/roadmap-submissions/${sub}/interview`)).status).toBe(202);
  });

  it("says plainly when interviews are not switched on", async () => {
    const c = await signIn(); const sub = await reviewed(c); fake.provider = null;
    expect((await c.post(`/roadmap-submissions/${sub}/interview`)).status).toBe(503);
  });
});
