// Interview lifecycle and Stress mode (Phase 2) over HTTP with real authentication and a real PostgreSQL.
// Only OnlineCompiler is replaced, by local python3 and node, and it can be made to fail on demand.
// Runs only against TEST_DATABASE_URL, which must be a local database.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { createPrismaClient } from "../src/config/database.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { expireIfOverdue } from "../src/modules/interviews/interview.service.js";
import { InterviewService } from "../src/modules/interviews/interview.service.js";
import { classifyPlatformFailure, grantInterruption } from "../src/modules/interviews/timeout.js";
import { activeQuestions } from "../src/modules/questions/bank.js";
import { bySlug, seedBank } from "./helpers/bank.js";

const control = vi.hoisted(() => ({ failure: null as null | { code: string; status: number }, crash: false, reachable: true }));
vi.mock("../src/modules/execution/onlinecompiler.provider.js", async (original) => {
  const actual = await original<any>();
  const { localProvider } = await import("./helpers/local-provider.js");
  return {
    ...actual,
    OnlineCompilerProvider: class {
      // The independent probe of the provider (the public compiler list) that corroborates an "unreachable" failure.
      verifySupportedLanguages = async () => {
        if (!control.reachable) throw new actual.OnlineCompilerProviderError("ONLINECOMPILER_UNAVAILABLE", "probe failed", 502);
        return ["python"];
      };
      run = async (args: any) => {
        if (control.crash) throw new Error("unexpected failure while judging");
        if (control.failure) throw new actual.OnlineCompilerProviderError(control.failure.code, "injected failure", control.failure.status);
        return localProvider.run(args);
      };
    }
  };
});

// No stored question carries company tags, so this run adds a fixture company to two of them.
const TAGGED = ["reverse-linked-list", "middle-of-the-linked-list"];
vi.mock("../src/modules/questions/bank.js", async (original) => {
  const bank = await original<typeof import("../src/modules/questions/bank.js")>();
  const tag = (records: any[]) => records.map((record) => TAGGED.includes(record.slug) ? { ...record, companies: ["fixture-co"] } : record);
  // The real function filters company before tagging, so the fixture tags are applied first and the company filter after.
  const activeQuestions = async (db: any, filter: any = {}) => {
    const { company, ...rest } = filter;
    const tagged = tag(await bank.activeQuestions(db, rest));
    return company ? tagged.filter((record: any) => record.companies?.includes(company)) : tagged;
  };
  return { ...bank, activeQuestions, findActive: async (db: any, slug: string) => (await activeQuestions(db)).find((record: any) => record.slug === slug) ?? null };
});

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("This suite writes a lot; TEST_DATABASE_URL must be a local database");

const env = loadEnvironment({
  NODE_ENV: "test", DATABASE_URL: url, JWT_ACCESS_SECRET: "test-access", CSRF_SECRET: "test-csrf", COOKIE_SECURE: "false",
  EXECUTION_PROVIDER: "onlinecompiler", ONLINECOMPILER_API_KEY: "unused", RATE_LIMIT_MAX_REQUESTS: "100000", LOG_LEVEL: "silent"
});
const prisma = createPrismaClient(url);
beforeAll(() => seedBank(prisma), 120_000);

async function signIn() {
  const user = await prisma.user.create({ data: { authSubject: `p2|${randomUUID()}` } });
  const session = await new AuthService(prisma, env).createSession(user, {});
  const csrf = (await request(createApp(prisma, env)).get("/api/v1/auth/csrf")).body.data.csrfToken;
  const cookie = `access_token=${session.accessToken}; csrf_token=${csrf}`;
  // A new app per request keeps the per-window execution limiter out of the way.
  const get = (path: string) => request(createApp(prisma, env)).get(`/api/v1${path}`).set("cookie", cookie);
  const post = (path: string, body: object = {}) => request(createApp(prisma, env)).post(`/api/v1${path}`).set("cookie", cookie).set("x-csrf-token", csrf).send(body);
  const put = (path: string, body: object = {}) => request(createApp(prisma, env)).put(`/api/v1${path}`).set("cookie", cookie).set("x-csrf-token", csrf).send(body);
  return { user, get, post, put };
}
type Client = Awaited<ReturnType<typeof signIn>>;

const solve = (slug: string) => bySlug(slug).referenceSolution.python as string;
const wrong = (slug: string) => `def ${bySlug(slug).functionName}(*args):\n    return "wrong"`;
const submit = (who: Client, item: any, sourceCode: string, extra: object = {}) =>
  who.post("/submissions", { interviewQuestionId: item.id, kind: "SUBMIT", language: "python", sourceCode, ...extra });
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000);
const inFuture = (seconds: number) => new Date(Date.now() + seconds * 1000);

async function begin(who: Client, mode: "ADAPTIVE" | "STRESS" = "ADAPTIVE", durationSec = 1800) {
  const created = await who.post("/interviews", { mode, durationSec });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  if (mode === "STRESS") expect((await acknowledge(who, created.body.data.id)).status).toBe(200);
  const started = await who.post(`/interviews/${created.body.data.id}/start`);
  expect(started.status, JSON.stringify(started.body)).toBe(200);
  return started.body.data;
}
/** The disclosure must be acknowledged before a Stress interview can start. */
const acknowledge = (who: Client, id: string) => who.post(`/interviews/${id}/monitoring/acknowledge`, { disclosureVersion: "monitoring-disclosure-v1.0", acknowledged: true });
const reload = async (who: Client, id: string) => (await who.get(`/interviews/${id}`)).body.data;
const statuses = (interview: any) => interview.questions.map((q: any) => q.status);
const patchConfiguration = async (id: string, patch: Record<string, unknown>) => {
  const row = await prisma.interview.findUniqueOrThrow({ where: { id } });
  await prisma.interview.update({ where: { id }, data: { configuration: { ...(row.configuration as object), ...patch } as never } });
};
/** Moves the clock so that `fraction` of a running interview's duration has been used. */
const setFractionUsed = (id: string, durationSec: number, fraction: number) =>
  prisma.interview.update({ where: { id }, data: { expiresAt: inFuture(durationSec * (1 - fraction)) } });

beforeAll(async () => {
  const imported = spawnSync(process.execPath, ["--import", "tsx", "src/modules/questions/import.cli.ts", "--skip-existing"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)), env: { ...process.env, DATABASE_URL: url, NODE_ENV: "test" }, encoding: "utf8"
  });
  expect(imported.status, imported.stderr).toBe(0);
}, 120_000);
afterAll(() => prisma.$disconnect());

describe("auto-advance after an accepted submission", () => {
  it("closes the accepted question and starts the next, through to the last", async () => {
    const c = await signIn();
    let interview = await begin(c);
    const [q1, q2, q3] = interview.questions;

    const first = await submit(c, q1, solve(q1.question.slug));
    expect(first.body.data.advance).toEqual({ closed: true, advanced: true, nextInterviewQuestionId: q2.id, allQuestionsClosed: false, completed: false, skippedInterviewQuestionIds: [] });
    interview = await reload(c, interview.id);
    expect(statuses(interview)).toEqual(["SOLVED", "IN_PROGRESS", "PENDING"]);
    expect(interview.questions[0].finishedAt).not.toBeNull();
    expect(interview.questions[1].startedAt).not.toBeNull();

    // A wrong answer is an attempt and nothing more. (A question's content is only visible once it has been reached.)
    const reached2 = (await reload(c, interview.id)).questions[1];
    const second = await submit(c, q2, wrong(reached2.question.slug));
    expect(second.body.data.advance).toMatchObject({ closed: false, advanced: false, nextInterviewQuestionId: null });
    expect((await reload(c, interview.id)).questions[1]).toMatchObject({ status: "IN_PROGRESS", attempts: 1 });

    const third = await submit(c, q2, solve(reached2.question.slug));
    expect(third.body.data.advance).toMatchObject({ closed: true, advanced: true, nextInterviewQuestionId: q3.id });

    // The last question: nothing follows and the interview completes itself (decision: final question accepted + all closed).
    const reached3 = (await reload(c, interview.id)).questions[2];
    const last = await submit(c, q3, solve(reached3.question.slug));
    expect(last.body.data.advance).toEqual({ closed: true, advanced: false, nextInterviewQuestionId: null, allQuestionsClosed: true, completed: true, skippedInterviewQuestionIds: [] });
    interview = await reload(c, interview.id);
    expect(interview.status).toBe("COMPLETED");
    expect(statuses(interview)).toEqual(["SOLVED", "SOLVED", "SOLVED"]);
    expect((await c.post(`/interviews/${interview.id}/next`)).status).toBe(409);
    expect((await submit(c, q3, solve(reached3.question.slug))).body.error.code).toBe("INTERVIEW_NOT_ACTIVE");
    expect((await c.get(`/interviews/${interview.id}/report`)).body.data.summary.totals).toMatchObject({ questions: 3, solved: 3 });
    // Each accepted question was rated once, when it closed.
    expect(await prisma.userRatingHistory.count({ where: { userId: c.user.id } })).toBe(3);
  }, 60_000);

  it("credits the time to the closed question and starts the next one's clock", async () => {
    const c = await signIn();
    const interview = await begin(c);
    await patchConfiguration(interview.id, { segmentStartedAt: ago(40).toISOString() });
    await submit(c, interview.questions[0], solve(interview.questions[0].question.slug));
    const after = await reload(c, interview.id);
    expect(after.questions[0].timeSpentSec).toBeGreaterThanOrEqual(40);
    expect(after.questions[1].timeSpentSec).toBe(0);
    const row = await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } });
    expect(Date.now() - Date.parse((row.configuration as any).segmentStartedAt)).toBeLessThan(10_000);
  }, 30_000);

  it("advances once for a repeated key and once for concurrent accepted submissions", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const [q1] = interview.questions;
    const one = await submit(c, q1, solve(q1.question.slug), { idempotencyKey: "same" });
    const replay = await submit(c, q1, solve(q1.question.slug), { idempotencyKey: "same" });
    expect(replay.body.data.id).toBe(one.body.data.id);
    expect(statuses(await reload(c, interview.id))).toEqual(["SOLVED", "IN_PROGRESS", "PENDING"]);

    const d = await signIn();
    const racing = await begin(d);
    const both = await Promise.all([1, 2].map((n) => submit(d, racing.questions[0], solve(racing.questions[0].question.slug), { idempotencyKey: `race-${n}` })));
    const advanced = both.filter((response) => response.body.data?.advance?.advanced === true);
    expect(advanced).toHaveLength(1);
    // However the two interleaved, the question closed once and only the next one was started.
    expect(statuses(await reload(d, racing.id))).toEqual(["SOLVED", "IN_PROGRESS", "PENDING"]);
    for (const response of both) expect([200, 409]).toContain(response.status);
  }, 60_000);

  it("counts nothing for a submission that is refused", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const q1 = interview.questions[0];
    await prisma.interview.update({ where: { id: interview.id }, data: { status: "PAUSED" } });
    expect((await submit(c, q1, solve(q1.question.slug))).body.error.code).toBe("INTERVIEW_NOT_ACTIVE");
    const row = await prisma.interviewQuestion.findUniqueOrThrow({ where: { id: q1.id } });
    expect(row).toMatchObject({ attempts: 0, status: "IN_PROGRESS", finishedAt: null });
    expect(await prisma.codeSubmission.count({ where: { interviewQuestionId: q1.id } })).toBe(0);
  }, 30_000);
});

describe("skipping and returning", () => {
  const act = (who: Client, interviewId: string, item: { id: string }, what: "skip" | "return") => who.post(`/interviews/${interviewId}/questions/${item.id}/${what}`);

  it("sets a question aside, keeps its history, and brings it back", async () => {
    const c = await signIn();
    let interview = await begin(c);
    const [q1, q2, q3] = interview.questions;
    await submit(c, q1, wrong(q1.question.slug));
    await patchConfiguration(interview.id, { segmentStartedAt: ago(30).toISOString() });

    interview = (await act(c, interview.id, q1, "skip")).body.data;
    expect(statuses(interview)).toEqual(["SKIPPED", "IN_PROGRESS", "PENDING"]);
    expect(interview.questions[0]).toMatchObject({ finishedAt: null, attempts: 1 });
    expect(interview.questions[0].timeSpentSec).toBeGreaterThanOrEqual(30);
    // A skipped question takes no submissions until it is returned to, and it is not the current one.
    expect((await submit(c, q1, solve(q1.question.slug))).body.error.code).toBe("QUESTION_NOT_ACTIVE");
    expect((await c.get(`/interviews/${interview.id}/active-question`)).body.data.question.id).toBe(q2.id);

    // Only the current question can be skipped; only an open skipped one can be returned to.
    expect((await act(c, interview.id, q1, "skip")).body.error.code).toBe("NOT_CURRENT_QUESTION");
    expect((await act(c, interview.id, q3, "skip")).body.error.code).toBe("NOT_CURRENT_QUESTION");
    expect((await act(c, interview.id, q3, "return")).body.error.code).toBe("QUESTION_NOT_RETURNABLE");
    expect((await act(c, interview.id, { id: randomUUID() }, "skip")).body.error.code).toBe("QUESTION_NOT_FOUND");
    expect((await c.post(`/interviews/${interview.id}/questions/not-a-uuid/skip`)).status).toBe(404);

    // Returning sets the current unsolved question aside in turn.
    interview = (await act(c, interview.id, q1, "return")).body.data;
    expect(statuses(interview)).toEqual(["IN_PROGRESS", "SKIPPED", "PENDING"]);
    expect(interview.questions[0].startedAt).toBe(q1.startedAt);

    // Solving the returned question closes it and starts the next pending one; the skipped question stays open and is listed.
    const solved = await submit(c, q1, solve(q1.question.slug));
    expect(solved.body.data.advance).toMatchObject({ closed: true, advanced: true, nextInterviewQuestionId: q3.id, skippedInterviewQuestionIds: [q2.id], allQuestionsClosed: false });
    interview = await reload(c, interview.id);
    expect(statuses(interview)).toEqual(["SOLVED", "SKIPPED", "IN_PROGRESS"]);
    // Every submission is still there.
    expect(await prisma.codeSubmission.count({ where: { interviewQuestionId: q1.id, kind: "SUBMIT" } })).toBe(2);

    expect((await c.post(`/interviews/${interview.id}/complete`)).body.data.questions.map((q: any) => q.status)).toEqual(["SOLVED", "SKIPPED", "SKIPPED"]);
  }, 60_000);

  it("closes a skipped question that was attempted as FAILED, and an untouched one as SKIPPED, when the interview ends", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const [q1, q2] = interview.questions;
    await submit(c, q1, wrong(q1.question.slug));
    await act(c, interview.id, q1, "skip");
    await act(c, interview.id, q2, "skip");
    const done = (await c.post(`/interviews/${interview.id}/complete`)).body.data;
    expect(done.questions.map((q: any) => [q.status, q.finishedAt !== null])).toEqual([["FAILED", true], ["SKIPPED", true], ["SKIPPED", true]]);
  }, 30_000);

  it("refuses to navigate a paused or finished interview, and another user's", async () => {
    const c = await signIn();
    const other = await signIn();
    const interview = await begin(c);
    const [q1] = interview.questions;
    expect((await act(other, interview.id, q1, "skip")).status).toBe(404);
    await c.post(`/interviews/${interview.id}/pause`);
    expect((await act(c, interview.id, q1, "skip")).body.error.code).toBe("INVALID_INTERVIEW_TRANSITION");
    await c.post(`/interviews/${interview.id}/resume`);
    await c.post(`/interviews/${interview.id}/complete`);
    expect((await act(c, interview.id, q1, "skip")).body.error.code).toBe("INVALID_INTERVIEW_TRANSITION");
  }, 30_000);

  it("leaves a consistent interview when a skip and an accepted submission race", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const [q1] = interview.questions;
    await Promise.all([act(c, interview.id, q1, "skip"), submit(c, q1, solve(q1.question.slug))]);
    const after = await reload(c, interview.id);
    // Whichever came first, there is at most one question being worked on, and nothing is both open and solved.
    expect(after.questions.filter((q: any) => q.status === "IN_PROGRESS").length).toBeLessThanOrEqual(1);
    for (const q of after.questions) if (q.status === "SOLVED") expect(q.finishedAt).not.toBeNull();
    expect(after.status).toBe("ACTIVE");
  }, 30_000);
});

describe("code snapshots", () => {
  const snapshot = (who: Client, interviewId: string, item: { id: string }, body: object) => who.put(`/interviews/${interviewId}/questions/${item.id}/snapshot`, body);
  const code = (text: string, language = "python") => ({ language, sourceCode: text });

  it("keeps the latest write per question and nothing else", async () => {
    const c = await signIn();
    const created = (await c.post("/interviews", { mode: "ADAPTIVE", durationSec: 600 })).body.data;
    expect((await snapshot(c, created.id, created.questions[0], code("x"))).body.error.code).toBe("INTERVIEW_NOT_ACTIVE");

    const interview = (await c.post(`/interviews/${created.id}/start`)).body.data;
    const [q1, q2] = interview.questions;
    const first = await snapshot(c, interview.id, q1, code("one"));
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ interviewQuestionId: q1.id, language: "PYTHON", revision: 1, bytes: 3 });
    const second = await snapshot(c, interview.id, q1, code("two!", "javascript"));
    expect(second.body.data).toMatchObject({ revision: 2, language: "JAVASCRIPT", bytes: 4 });
    const row = await prisma.interviewQuestionSnapshot.findUniqueOrThrow({ where: { interviewQuestionId: q1.id } });
    expect(row).toMatchObject({ sourceCode: "two!", language: "JAVASCRIPT", revision: 2 });
    expect(await prisma.interviewQuestionSnapshot.count({ where: { interviewQuestion: { interviewId: interview.id } } })).toBe(1);
    // A snapshot is not a submission: nothing was judged or counted.
    expect(await prisma.codeSubmission.count({ where: { interviewQuestionId: q1.id } })).toBe(0);
    expect((await reload(c, interview.id)).questions[0]).toMatchObject({ attempts: 0 });

    // Not reached yet, unknown, malformed, oversized, or someone else's.
    expect((await snapshot(c, interview.id, q2, code("x"))).body.error.code).toBe("QUESTION_NOT_ACTIVE");
    expect((await snapshot(c, interview.id, { id: randomUUID() }, code("x"))).body.error.code).toBe("QUESTION_NOT_FOUND");
    expect((await c.put(`/interviews/${interview.id}/questions/nope/snapshot`, code("x"))).status).toBe(404);
    expect((await snapshot(c, interview.id, q1, { language: "cobol", sourceCode: "x" })).status).toBe(400);
    expect((await snapshot(c, interview.id, q1, { language: "python" })).status).toBe(400);
    expect((await snapshot(c, interview.id, q1, code("x".repeat(env.ONLINECOMPILER_MAX_SOURCE_BYTES + 1)))).status).toBe(400);
    expect((await snapshot(await signIn(), interview.id, q1, code("x"))).status).toBe(404);
    expect((await request(createApp(prisma, env)).put(`/api/v1/interviews/${interview.id}/questions/${q1.id}/snapshot`).send(code("x"))).status).toBe(401);
    expect((await request(createApp(prisma, env)).put(`/api/v1/interviews/${interview.id}/questions/${q1.id}/snapshot`).set("cookie", "x=1").send(code("x"))).status).toBe(401);
  }, 60_000);

  it("is accepted while paused and while the question is set aside, and refused once a question is finished", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const [q1, q2] = interview.questions;
    await c.post(`/interviews/${interview.id}/pause`);
    expect((await snapshot(c, interview.id, q1, code("paused"))).status).toBe(200);
    await c.post(`/interviews/${interview.id}/resume`);
    await c.post(`/interviews/${interview.id}/questions/${q1.id}/skip`);
    expect((await snapshot(c, interview.id, q1, code("set aside"))).status).toBe(200);
    // Solving q2 (current after the skip) finishes it, so its editor state is no longer wanted.
    const reached = (await reload(c, interview.id)).questions[1];
    await submit(c, q2, solve(reached.question.slug));
    expect((await snapshot(c, interview.id, q2, code("late"))).body.error.code).toBe("QUESTION_NOT_ACTIVE");
  }, 60_000);

  it("is refused after the interview is completed, abandoned or timed out, and keeps what it held", async () => {
    for (const how of ["complete", "abandon", "expire"] as const) {
      const c = await signIn();
      const interview = await begin(c);
      const q1 = interview.questions[0];
      expect((await snapshot(c, interview.id, q1, code("before"))).status).toBe(200);
      if (how === "expire") await prisma.interview.update({ where: { id: interview.id }, data: { expiresAt: ago(5) } });
      else await c.post(`/interviews/${interview.id}/${how}`);
      const late = await snapshot(c, interview.id, q1, code("after"));
      expect([how, late.status, late.body.error.code]).toEqual([how, 409, "INTERVIEW_FINALIZED"]);
      const stored = await prisma.interviewQuestionSnapshot.findUniqueOrThrow({ where: { interviewQuestionId: q1.id } });
      expect(stored.sourceCode).toBe("before");
    }
  }, 60_000);
});

describe("timeout", () => {
  const expire = (id: string) => prisma.interview.update({ where: { id }, data: { expiresAt: ago(5) } });
  const timeoutSubmissions = (itemId: string) => prisma.codeSubmission.findMany({ where: { interviewQuestionId: itemId, idempotencyKey: { startsWith: "timeout:" } } });

  it("submits the latest snapshot once, through the normal judge, and then rates and reports", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const q1 = interview.questions[0];
    const slug = q1.question.slug;
    const save = (sourceCode: string) => c.put(`/interviews/${interview.id}/questions/${q1.id}/snapshot`, { language: "python", sourceCode });
    await save(wrong(slug));
    await save(solve(slug)); // the latest one wins
    await expire(interview.id);
    const deadline = (await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).expiresAt!;

    // Several readers arrive at once: the work is done once.
    const reads = await Promise.all([1, 2, 3, 4].map(() => c.get(`/interviews/${interview.id}`)));
    for (const read of reads) expect(read.body.data.status).toBe("EXPIRED");
    const settled = await reload(c, interview.id);
    expect(settled.timeout).toMatchObject({ state: "SETTLED", outcome: "SUBMITTED" });

    const rows = await timeoutSubmissions(q1.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "SUBMIT", status: "COMPLETED", verdict: "ACCEPTED", passedTests: 8, totalTests: 8, idempotencyKey: `timeout:${q1.id}`, userId: c.user.id });
    expect(rows[0]!.createdAt.getTime()).toBe(deadline.getTime());
    expect((rows[0]!.diagnostics as any).source).toBe("TIMEOUT_SNAPSHOT");
    expect(rows[0]!.sourceCode).toBe(solve(slug));
    expect(settled.timeout.submissionId).toBe(rows[0]!.id);
    expect(settled.questions[0]).toMatchObject({ status: "SOLVED", attempts: 1, finalVerdict: "ACCEPTED" });
    // It is part of the normal history.
    expect((await c.get(`/submissions?interviewId=${interview.id}`)).body.data.total).toBe(1);

    // Settled means settled: later reads and a provider outage change nothing.
    control.failure = { code: "ONLINECOMPILER_UNAVAILABLE", status: 503 };
    try { await reload(c, interview.id); await reload(c, interview.id); } finally { control.failure = null; }
    expect(await timeoutSubmissions(q1.id)).toHaveLength(1);

    const report = (await c.get(`/interviews/${interview.id}/report`)).body.data;
    expect(report.summary).toMatchObject({ status: "EXPIRED", totals: { solved: 1 }, timeout: { outcome: "SUBMITTED" } });
    expect(await prisma.userRatingHistory.count({ where: { userId: c.user.id } })).toBe(1);
  }, 60_000);

  it("judges a wrong snapshot as a failed attempt", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const q1 = interview.questions[0];
    await c.put(`/interviews/${interview.id}/questions/${q1.id}/snapshot`, { language: "python", sourceCode: wrong(q1.question.slug) });
    await expire(interview.id);
    const settled = await reload(c, interview.id);
    expect(settled.questions[0]).toMatchObject({ status: "FAILED", attempts: 1, finalVerdict: "WRONG_ANSWER" });
    expect((await c.get(`/interviews/${interview.id}/report`)).body.data.summary.verdicts).toEqual({ WRONG_ANSWER: 1 });
  }, 60_000);

  it("finishes without a submission when there is nothing to judge", async () => {
    const none = await signIn();
    const a = await begin(none);
    await expire(a.id);
    expect((await reload(none, a.id)).timeout).toMatchObject({ state: "SETTLED", outcome: "NO_SNAPSHOT" });
    expect(await prisma.codeSubmission.count({ where: { interviewQuestion: { interviewId: a.id } } })).toBe(0);
    expect((await none.get(`/interviews/${a.id}/report`)).status).toBe(200);


    // Only the question being worked on is submitted: a set-aside one with a snapshot is not.
    const aside = await signIn();
    const d = await begin(aside);
    await aside.put(`/interviews/${d.id}/questions/${d.questions[0].id}/snapshot`, { language: "python", sourceCode: solve(d.questions[0].question.slug) });
    await aside.post(`/interviews/${d.id}/questions/${d.questions[0].id}/skip`);
    await expire(d.id);
    expect((await reload(aside, d.id)).timeout).toMatchObject({ state: "SETTLED", outcome: "NO_SNAPSHOT" });
    expect(await prisma.codeSubmission.count({ where: { interviewQuestion: { interviewId: d.id } } })).toBe(0);
  }, 60_000);

  it("records a provider failure at timeout as a failed attempt and never retries it", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const q1 = interview.questions[0];
    await c.put(`/interviews/${interview.id}/questions/${q1.id}/snapshot`, { language: "python", sourceCode: solve(q1.question.slug) });
    await expire(interview.id);
    control.failure = { code: "ONLINECOMPILER_UNAVAILABLE", status: 503 };
    try { expect((await reload(c, interview.id)).timeout).toMatchObject({ state: "SETTLED", outcome: "PROVIDER_FAILURE" }); } finally { control.failure = null; }
    await reload(c, interview.id);
    const rows = await timeoutSubmissions(q1.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "FAILED", verdict: "INTERNAL_ERROR" });
    // An internal error is not an attempt.
    expect((await reload(c, interview.id)).questions[0]).toMatchObject({ attempts: 0, status: "SKIPPED" });
  }, 60_000);

  it("holds the report back while a claim is in progress, and recovers a claim that was abandoned", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const q1 = interview.questions[0];
    await c.put(`/interviews/${interview.id}/questions/${q1.id}/snapshot`, { language: "python", sourceCode: solve(q1.question.slug) });
    // Another process claimed the timeout submission a moment ago and has not finished.
    const claim = await prisma.codeSubmission.create({
      data: { id: randomUUID(), interviewQuestionId: q1.id, kind: "SUBMIT", idempotencyKey: `timeout:${q1.id}`, language: "PYTHON", sourceCode: "x", status: "RUNNING", userId: c.user.id, passedTests: 0, totalTests: 0, diagnostics: { claimedAt: new Date().toISOString() } }
    });
    await expire(interview.id);
    expect((await reload(c, interview.id)).timeout.state).toBe("PENDING");
    expect((await c.get(`/interviews/${interview.id}/report`)).body.error.code).toBe("REPORT_NOT_AVAILABLE");
    expect(await timeoutSubmissions(q1.id)).toHaveLength(1);
    expect((await c.post(`/interviews/${interview.id}/resume`)).status).toBe(409);

    // It has been running far too long: the claim is closed as failed and the interview is finished.
    await prisma.codeSubmission.update({ where: { id: claim.id }, data: { diagnostics: { claimedAt: ago(600).toISOString() } } });
    expect((await reload(c, interview.id)).timeout).toMatchObject({ state: "SETTLED", outcome: "PROVIDER_FAILURE", submissionId: claim.id });
    expect((await prisma.codeSubmission.findUniqueOrThrow({ where: { id: claim.id } })).status).toBe("FAILED");
    expect((await c.get(`/interviews/${interview.id}/report`)).status).toBe(200);
  }, 60_000);

  it("expires the interview itself under the lock: a deadline moved meanwhile is respected", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const row = await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } });
    // The caller holds a stale copy whose deadline has passed, but the stored deadline has since moved on.
    const stale = { ...row, expiresAt: ago(5) };
    const result = await expireIfOverdue(prisma, stale);
    expect(result.status).toBe("ACTIVE");
    expect((await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).status).toBe("ACTIVE");
  }, 30_000);
});

describe("technical interruptions", () => {
  const failing = async (who: Client, interview: any, code: string, status: number) => {
    control.failure = { code, status };
    try { return await submit(who, interview.questions[0], solve(interview.questions[0].question.slug), { idempotencyKey: randomUUID() }); }
    finally { control.failure = null; }
  };

  it("gives back the time a verified platform failure cost, in a Stress interview, and reports it", async () => {
    const c = await signIn();
    const interview = await begin(c, "STRESS", 1800);
    const before = (await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).expiresAt!;
    const response = await failing(c, interview, "ONLINECOMPILER_UNAVAILABLE", 503);
    expect(response.status).toBe(503);
    const granted = response.body.error.details.interruption;
    expect(granted).toMatchObject({ policy: "interruption-v1.1", totalGrantedSec: granted.grantedSec, remainingBudgetSec: 120 - granted.grantedSec });
    expect(granted.grantedSec).toBeGreaterThanOrEqual(1);
    expect(granted.grantedSec).toBeLessThanOrEqual(60);
    const after = (await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).expiresAt!;
    expect(after.getTime() - before.getTime()).toBe(granted.grantedSec * 1000);
    // The failed attempt stays on record and is not an attempt at the question.
    const failed = await prisma.codeSubmission.findMany({ where: { interviewQuestionId: interview.questions[0].id } });
    expect(failed).toMatchObject([{ status: "FAILED", verdict: "INTERNAL_ERROR" }]);
    const shown = await reload(c, interview.id);
    expect(shown.questions[0]).toMatchObject({ attempts: 0, status: "IN_PROGRESS" });
    expect(shown.extensions).toMatchObject({ policy: "interruption-v1.1", perInterruptionMaxSec: 60, perSessionMaxSec: 120, grantedSec: granted.grantedSec, events: [{ kind: "EXECUTION_PROVIDER_FAILURE", grantedSec: granted.grantedSec }] });
    expect(shown.remainingSec).toBeGreaterThan(1800 - 20);
    expect(JSON.stringify(shown.extensions)).not.toMatch(/submissionId|ONLINECOMPILER/);
  }, 60_000);

  it("never extends for an ordinary client problem, a request timeout, or any mode but Stress", async () => {
    const stress = await signIn();
    const interview = await begin(stress, "STRESS");
    const expiry = async () => (await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).expiresAt!.getTime();
    const before = await expiry();
    const timedOut = await failing(stress, interview, "ONLINECOMPILER_TIMEOUT", 504);
    expect(timedOut.status).toBe(504);
    expect(timedOut.body.error.details).toBeUndefined();
    // An invalid submission is the candidate's own doing and has nothing to do with the platform.
    expect((await stress.post("/submissions", { interviewQuestionId: interview.questions[0].id, kind: "SUBMIT", language: "python", sourceCode: "" })).status).toBe(400);
    // Java is judged like Python now, so a Java submission is no longer refused for its language.
    expect((await submit(stress, interview.questions[0], "x", { language: "java" })).body.error?.code).not.toBe("UNSUPPORTED_LANGUAGE");
    expect(await expiry()).toBe(before);

    const adaptive = await signIn();
    const other = await begin(adaptive, "ADAPTIVE");
    const beforeOther = (await prisma.interview.findUniqueOrThrow({ where: { id: other.id } })).expiresAt!.getTime();
    const outage = await failing(adaptive, other, "ONLINECOMPILER_UNAVAILABLE", 503);
    expect(outage.body.error.details).toBeUndefined();
    expect((await prisma.interview.findUniqueOrThrow({ where: { id: other.id } })).expiresAt!.getTime()).toBe(beforeOther);
  }, 60_000);

  it("caps each interruption at 60 seconds and a session at 120, counts a submission once, and only while running", async () => {
    const c = await signIn();
    const interview = await begin(c, "STRESS", 1800);
    const base = (await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).expiresAt!.getTime();
    const grant = (submissionId: string, observedMs: number) => grantInterruption(prisma, { interviewId: interview.id, submissionId, kind: "EXECUTION_PROVIDER_FAILURE", code: "ONLINECOMPILER_UNAVAILABLE", observedMs });
    const idOne = randomUUID();

    expect(await grant(idOne, 20_000)).toMatchObject({ grantedSec: 20, totalSec: 20, remainingBudgetSec: 100 });
    expect(await grant(idOne, 20_000)).toBeNull(); // the same failure is never counted twice
    expect(await grant(randomUUID(), 90_000)).toMatchObject({ grantedSec: 60, totalSec: 80, remainingBudgetSec: 40 });
    expect(await grant(randomUUID(), 90_000)).toMatchObject({ grantedSec: 40, totalSec: 120, remainingBudgetSec: 0 });
    expect(await grant(randomUUID(), 90_000)).toMatchObject({ grantedSec: 0, totalSec: 120, remainingBudgetSec: 0 });
    expect((await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).expiresAt!.getTime()).toBe(base + 120_000);
    const events = ((await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).configuration as any).interruptions;
    expect(events.map((event: any) => event.grantedSec)).toEqual([20, 60, 40, 0]);
    // Concurrent grants cannot exceed the budget together.
    const racer = await signIn();
    const racing = await begin(racer, "STRESS", 1800);
    const total = (await Promise.all([1, 2, 3, 4].map(() => grantInterruption(prisma, { interviewId: racing.id, submissionId: randomUUID(), kind: "QUESTION_NOT_JUDGEABLE", code: "x", observedMs: 90_000 }))))
      .reduce((sum, result) => sum + (result?.grantedSec ?? 0), 0);
    expect(total).toBe(120);

    // Not while paused, and not after the deadline.
    await prisma.interview.update({ where: { id: interview.id }, data: { status: "PAUSED" } });
    expect(await grant(randomUUID(), 10_000)).toBeNull();
    await prisma.interview.update({ where: { id: interview.id }, data: { status: "ACTIVE" } });
    await prisma.interview.update({ where: { id: interview.id }, data: { expiresAt: ago(1) } });
    expect(await grant(randomUUID(), 10_000)).toBeNull();
  }, 60_000);
});

describe("Stress selection by stage", () => {
  const current = async (who: Client, id: string) => (await who.get(`/interviews/${id}/active-question`)).body.data.question;
  const summaryOf = async (who: Client, id: string) => (await who.get(`/interviews/${id}/summary`)).body.data.questions;

  it("serves one question at a time by stage, with the Medium fallback labelled, independent of the candidate", async () => {
    const c = await signIn();
    const created = (await c.post("/interviews", { mode: "STRESS", durationSec: 3000 })).body.data;
    await acknowledge(c, created.id);
    expect(created.questions).toHaveLength(1);
    const interview = (await c.post(`/interviews/${created.id}/start`)).body.data;
    let questions = await summaryOf(c, interview.id);
    expect(questions[0].selection).toMatchObject({ policy: "stress-selection-v1.1", stage: { number: 1, name: "WARM_UP", targetDifficulty: "EASY" }, difficulty: "EASY", fallback: null, candidateRating: null });

    // Stage 1 (first 20%): the next question is another Easy one.
    let item = await current(c, interview.id);
    expect(item.question.difficulty).toBe("EASY");
    await submit(c, item, solve(item.question.slug));
    item = await current(c, interview.id);
    expect(item.question.difficulty).toBe("EASY");

    // Stage 2 (20-60%): Medium.
    await setFractionUsed(interview.id, 3000, 0.3);
    await submit(c, item, solve(item.question.slug));
    item = await current(c, interview.id);
    expect(item.question.difficulty).toBe("MEDIUM");

    // Stage 3 (60-100%): no Hard question is active, so a Medium one stands in, and says so.
    await setFractionUsed(interview.id, 3000, 0.7);
    await submit(c, item, solve(item.question.slug));
    item = await current(c, interview.id);
    expect(item.question.difficulty).toBe("MEDIUM");

    questions = await summaryOf(c, interview.id);
    expect(questions.map((q: any) => q.selection.stage.number)).toEqual([1, 1, 2, 3]);
    expect(questions[3].selection).toMatchObject({ difficulty: "MEDIUM", fallback: { requested: "HARD", used: "MEDIUM", reason: "No unused active HARD question is available" } });
    expect(questions[3].selection.fallback.label).toMatch(/Medium fallback/);
    expect(questions.slice(0, 3).every((q: any) => q.selection.fallback === null)).toBe(true);
    // No question is served twice.
    const slugs = (await c.get(`/interviews/${interview.id}`)).body.data.questions.map((q: any) => q.question?.slug);
    expect(new Set(slugs).size).toBe(slugs.length);

    // The report says which question was a fallback.
    await c.post(`/interviews/${interview.id}/complete`);
    const report = (await c.get(`/interviews/${interview.id}/report`)).body.data.summary.questions;
    expect(report[3].selection).toMatchObject({ servedDifficulty: "MEDIUM", fallback: { used: "MEDIUM", requested: "HARD" } });
    expect(report[0].selection.fallback).toBeNull();
  }, 120_000);

  it("serves the Hard stage from the clock, not navigation, as a labelled Medium fallback that was not already used", async () => {
    const c = await signIn();
    const created = (await c.post("/interviews", { mode: "STRESS", durationSec: 3000 })).body.data;
    await acknowledge(c, created.id);
    const interview = (await c.post(`/interviews/${created.id}/start`)).body.data;
    await setFractionUsed(interview.id, 3000, 0.8);
    const first = await current(c, interview.id);
    const second = (await c.post(`/interviews/${interview.id}/questions/${first.id}/skip`)).body.data;
    const served = second.questions.find((q: any) => q.status === "IN_PROGRESS");
    expect(served.question.difficulty).toBe("MEDIUM");
    expect(served.question.slug).not.toBe(first.question.slug);
    // Stage 3 comes from the clock: skipping did not push it back.
    const questions = await summaryOf(c, interview.id);
    expect(questions[1].selection).toMatchObject({ stage: { number: 3 }, difficulty: "MEDIUM", fallback: { requested: "HARD", used: "MEDIUM" } });
  }, 60_000);

  it("gives each interview its own order and prefers questions from outside the candidate's earlier Stress sessions", async () => {
    const c = await signIn();
    const firstSlugs: string[] = [];
    const seen = new Set<string>();
    for (let round = 0; round < 3; round++) {
      const created = (await c.post("/interviews", { mode: "STRESS", durationSec: 3000 })).body.data;
    await acknowledge(c, created.id);
      const item = (await c.post(`/interviews/${created.id}/start`)).body.data.questions[0];
      const slug = (await reload(c, created.id)).questions[0].question.slug as string;
      expect(item.id).toBeTruthy();
      // The three Easy questions this session could draw are used up one at a time before any is served again.
      expect(seen.has(slug)).toBe(false);
      seen.add(slug); firstSlugs.push(slug);
      await c.post(`/interviews/${created.id}/abandon`);
    }
    expect(new Set(firstSlugs).size).toBe(3);
    const reasons = await prisma.interviewQuestion.findMany({ where: { interview: { userId: c.user.id } }, orderBy: { interview: { createdAt: "asc" } }, select: { selectionReason: true } });
    expect(reasons.map((row: any) => row.selectionReason.servedInEarlierStressSession)).toEqual([false, false, false]);
  }, 60_000);

  it("keeps the other modes as they were", async () => {
    const c = await signIn();
    const created = (await c.post("/interviews", { mode: "ADAPTIVE", durationSec: 600 })).body.data;
    expect(created.questions).toHaveLength(3);
    const summary = (await c.get(`/interviews/${created.id}/summary`)).body.data.questions;
    expect(summary[0].selection.policy).toBe("selection-v2");
    expect(summary[0].selection.stage).toBeUndefined();
    expect(created.extensions).toBeUndefined();
  }, 30_000);
});

describe("before the snapshot migration is applied", () => {
  it("still expires and finishes an interview, and says snapshots are unavailable", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const q1 = interview.questions[0];
    await prisma.$executeRawUnsafe(`ALTER TABLE "InterviewQuestionSnapshot" RENAME TO "InterviewQuestionSnapshot_hidden"`);
    try {
      const saved = await c.put(`/interviews/${interview.id}/questions/${q1.id}/snapshot`, { language: "python", sourceCode: "x" });
      expect([saved.status, saved.body.error.code]).toEqual([503, "FEATURE_UNAVAILABLE"]);
      await prisma.interview.update({ where: { id: interview.id }, data: { expiresAt: ago(5) } });
      const expired = await c.get(`/interviews/${interview.id}`);
      expect(expired.status).toBe(200);
      expect(expired.body.data).toMatchObject({ status: "EXPIRED", timeout: { state: "SETTLED", outcome: "NO_SNAPSHOT" } });
      expect((await c.get(`/interviews/${interview.id}/report`)).status).toBe(200);
    } finally {
      await prisma.$executeRawUnsafe(`ALTER TABLE "InterviewQuestionSnapshot_hidden" RENAME TO "InterviewQuestionSnapshot"`);
    }
  }, 30_000);
});

describe("the interview completes itself when its final question is accepted", () => {
  const act = (who: Client, interviewId: string, item: { id: string }, what: "skip" | "return") => who.post(`/interviews/${interviewId}/questions/${item.id}/${what}`);
  const reached = async (who: Client, id: string, index: number) => (await reload(who, id)).questions[index];

  it("completes an Adaptive interview, rates it and says so, once every question is closed", async () => {
    const c = await signIn();
    const interview = await begin(c);
    let last: any;
    for (let index = 0; index < 3; index++) {
      const item = await reached(c, interview.id, index);
      last = await submit(c, item, solve(item.question.slug));
      expect(last.status).toBe(200);
      expect(last.body.data.advance.completed).toBe(index === 2);
    }
    expect(last.body.data.advance).toEqual({ closed: true, advanced: false, nextInterviewQuestionId: null, allQuestionsClosed: true, completed: true, skippedInterviewQuestionIds: [] });
    const done = await reload(c, interview.id);
    expect(done.status).toBe("COMPLETED");
    expect(statuses(done)).toEqual(["SOLVED", "SOLVED", "SOLVED"]);
    expect((await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).completedAt).not.toBeNull();
    // It was rated like any completed interview: one rating row per question, and the report is available.
    expect(await prisma.userRatingHistory.count({ where: { userId: c.user.id, interviewQuestionId: { not: null } } })).toBe(3);
    expect((await c.get(`/interviews/${interview.id}/report`)).status).toBe(200);
    expect((await c.get("/notifications")).body.data?.items?.some?.((n: any) => n.type === "INTERVIEW_COMPLETED") ?? true).toBe(true);
    // Nothing more can be submitted, and a manual complete is refused as the interview is already over.
    expect((await submit(c, done.questions[2], solve(done.questions[2].question.slug))).body.error.code).toBe("INTERVIEW_NOT_ACTIVE");
    expect((await c.post(`/interviews/${interview.id}/complete`)).status).toBe(409);
  }, 120_000);

  it("stays active while a skipped question is still open, and completes once that one is accepted too", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const q1 = interview.questions[0];
    await act(c, interview.id, q1, "skip");
    const q2 = await reached(c, interview.id, 1);
    expect((await submit(c, q2, solve(q2.question.slug))).body.data.advance.completed).toBe(false);
    const q3 = await reached(c, interview.id, 2);
    const third = await submit(c, q3, solve(q3.question.slug));
    expect(third.body.data.advance).toMatchObject({ closed: true, advanced: false, allQuestionsClosed: false, completed: false, skippedInterviewQuestionIds: [q1.id] });
    expect((await reload(c, interview.id)).status).toBe("ACTIVE");

    await act(c, interview.id, q1, "return");
    const back = await reached(c, interview.id, 0);
    const final = await submit(c, back, solve(back.question.slug));
    expect(final.body.data.advance).toMatchObject({ completed: true, allQuestionsClosed: true, skippedInterviewQuestionIds: [] });
    expect((await reload(c, interview.id)).status).toBe("COMPLETED");
  }, 120_000);

  it("does not complete when the last accepted answer is not the final question or is wrong", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const item = await reached(c, interview.id, 0);
    expect((await submit(c, item, wrong(item.question.slug))).body.data.advance).toMatchObject({ completed: false });
    expect((await reload(c, interview.id)).status).toBe("ACTIVE");
  }, 60_000);

  it("completes a Stress interview only when nothing further can be assigned", async () => {
    const c = await signIn();
    const created = (await c.post("/interviews", { mode: "STRESS", durationSec: 3000 })).body.data;
    await acknowledge(c, created.id);
    const started = (await c.post(`/interviews/${created.id}/start`)).body.data;
    const item = (await c.get(`/interviews/${started.id}/active-question`)).body.data.question;
    // While the bank still has unused questions, an accepted answer brings the next one and the interview goes on.
    const first = await submit(c, item, solve(item.question.slug));
    expect(first.body.data.advance).toMatchObject({ advanced: true, completed: false });
    expect((await reload(c, started.id)).status).toBe("ACTIVE");

    // Use the rest of the bank up: every other question is already part of this interview, so the current one is the last that can exist.
    const current = (await c.get(`/interviews/${started.id}/active-question`)).body.data.question;
    const used = new Set((await prisma.interviewQuestion.findMany({ where: { interviewId: started.id }, select: { question: { select: { slug: true } } } })).map((row) => row.question.slug));
    const rows = await prisma.question.findMany({ where: { slug: { in: (await activeQuestions(prisma)).map((record: any) => record.slug) } }, select: { id: true, slug: true } });
    let position = 10;
    for (const row of rows.filter((row) => !used.has(row.slug))) {
      await prisma.interviewQuestion.create({ data: { id: randomUUID(), interviewId: started.id, questionId: row.id, position: position++, status: "SOLVED", finishedAt: new Date(), startedAt: new Date(), attempts: 1, questionRatingAtSelection: 1200, selectionReason: {} } });
    }
    const final = await submit(c, current, solve(current.question.slug));
    expect(final.body.data.advance).toMatchObject({ closed: true, advanced: false, allQuestionsClosed: true, completed: true });
    expect((await reload(c, started.id)).status).toBe("COMPLETED");
  }, 120_000);
});

describe("pausing", () => {
  it("is refused in a Stress interview and leaves it running; a Stress interview that was already paused can resume", async () => {
    const c = await signIn();
    const interview = await begin(c, "STRESS");
    const before = (await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).expiresAt!.getTime();
    const refused = await c.post(`/interviews/${interview.id}/pause`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("PAUSE_NOT_ALLOWED");
    const after = await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } });
    expect(after.status).toBe("ACTIVE");
    expect(after.expiresAt!.getTime()).toBe(before);
    expect((await reload(c, interview.id)).status).toBe("ACTIVE");
    // A snapshot and a submission still work: nothing about the interview changed.
    const item = (await reload(c, interview.id)).questions[0];
    expect((await submit(c, item, wrong(item.question.slug))).status).toBe(200);

    // Paused before the rule existed: it can be resumed, and the paused time is still given back.
    await prisma.interview.update({ where: { id: interview.id }, data: { status: "PAUSED" } });
    await patchConfiguration(interview.id, { pausedAt: ago(30).toISOString() });
    const resumed = await c.post(`/interviews/${interview.id}/resume`);
    expect(resumed.status).toBe(200);
    expect(resumed.body.data.status).toBe("ACTIVE");
  }, 60_000);

  it("still works for Adaptive and Company interviews", async () => {
    const c = await signIn();
    const adaptive = await begin(c, "ADAPTIVE");
    expect((await c.post(`/interviews/${adaptive.id}/pause`)).body.data.status).toBe("PAUSED");
    expect((await c.post(`/interviews/${adaptive.id}/resume`)).body.data.status).toBe("ACTIVE");
    await c.post(`/interviews/${adaptive.id}/abandon`);

    const created = await c.post("/interviews", { mode: "COMPANY", companySlug: "fixture-co", durationSec: 600 });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    await c.post(`/interviews/${created.body.data.id}/start`);
    expect((await c.post(`/interviews/${created.body.data.id}/pause`)).body.data.status).toBe("PAUSED");
    expect((await c.post(`/interviews/${created.body.data.id}/resume`)).body.data.status).toBe("ACTIVE");
  }, 60_000);
});

describe("Company mode navigation", () => {
  it("skips, returns, keeps history, and completes itself when both company questions are accepted", async () => {
    const c = await signIn();
    const created = await c.post("/interviews", { mode: "COMPANY", companySlug: "fixture-co", durationSec: 900 });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const started = (await c.post(`/interviews/${created.body.data.id}/start`)).body.data;
    const [q1, q2] = started.questions;
    expect(started.questions).toHaveLength(2);

    const skipped = await c.post(`/interviews/${started.id}/questions/${q1.id}/skip`);
    expect(skipped.status).toBe(200);
    expect(statuses(skipped.body.data)).toEqual(["SKIPPED", "IN_PROGRESS"]);
    const second = (await reload(c, started.id)).questions[1];
    expect(TAGGED).toContain(second.question.slug);
    const wrongTry = await submit(c, q2, wrong(second.question.slug));
    expect(wrongTry.body.data.verdict).toBe("WRONG_ANSWER");

    const returned = await c.post(`/interviews/${started.id}/questions/${q1.id}/return`);
    expect(statuses(returned.body.data)).toEqual(["IN_PROGRESS", "SKIPPED"]);
    expect(returned.body.data.questions[1]).toMatchObject({ attempts: 1 });
    const first = (await reload(c, started.id)).questions[0];
    const accepted = await submit(c, q1, solve(first.question.slug));
    expect(accepted.body.data.advance).toMatchObject({ closed: true, advanced: false, completed: false, allQuestionsClosed: false, skippedInterviewQuestionIds: [q2.id] });
    await c.post(`/interviews/${started.id}/questions/${q2.id}/return`);
    const done = await submit(c, q2, solve(second.question.slug));
    expect(done.body.data.advance).toMatchObject({ completed: true, allQuestionsClosed: true });
    expect((await reload(c, started.id)).status).toBe("COMPLETED");
  }, 120_000);
});

describe("skipping in a Stress interview", () => {
  it("allows at most three questions to be set aside at once, and frees a place when one is returned to", async () => {
    const c = await signIn();
    const interview = await begin(c, "STRESS");
    const current = async () => (await c.get(`/interviews/${interview.id}/active-question`)).body.data.question;
    const skippedIds: string[] = [];
    for (let n = 0; n < 3; n++) {
      const item = await current();
      expect((await c.post(`/interviews/${interview.id}/questions/${item.id}/skip`)).status).toBe(200);
      skippedIds.push(item.id);
    }
    const fourth = await current();
    const refused = await c.post(`/interviews/${interview.id}/questions/${fourth.id}/skip`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("SKIP_LIMIT_REACHED");
    // Nothing changed: it is still the question being worked on, and no new question was drawn from the pool.
    expect((await current()).id).toBe(fourth.id);
    expect(await prisma.interviewQuestion.count({ where: { interviewId: interview.id } })).toBe(4);
    // Returning to one sets the current question aside in its place (the count stays three), so skipping is still refused until one is finished.
    expect((await c.post(`/interviews/${interview.id}/questions/${skippedIds[0]}/return`)).status).toBe(200);
    const back = await current();
    expect(back.id).toBe(skippedIds[0]);
    const accepted = await submit(c, back, solve(back.question.slug));
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.advance.skippedInterviewQuestionIds).toHaveLength(3);
  }, 120_000);
});

describe("interruption classification", () => {
  const attempt = async (who: Client, interview: any) => {
    const item = interview.questions[0];
    return submit(who, item, solve(item.question.slug), { idempotencyKey: randomUUID() });
  };
  const withControl = async <T>(setup: () => void, run: () => Promise<T>): Promise<T> => {
    setup();
    try { return await run(); } finally { control.failure = null; control.crash = false; control.reachable = true; }
  };
  const granted = (response: any) => response.body.error?.details?.interruption?.grantedSec ?? 0;

  it("grants time for failures the platform is verified to have caused", async () => {
    const c = await signIn();
    const interview = await begin(c, "STRESS", 1800);
    const cases: Array<[string, number, boolean]> = [
      ["ONLINECOMPILER_QUOTA_EXCEEDED", 429, true], ["ONLINECOMPILER_INVALID_KEY", 502, true], ["ONLINECOMPILER_KEY_MISSING", 503, true],
      ["ONLINECOMPILER_UNAVAILABLE", 503, true], // the provider itself said it is unavailable
      ["ONLINECOMPILER_UNAVAILABLE", 502, false] // could not be reached, and the independent check agrees
    ];
    for (const [code, status, reachable] of cases) {
      const response = await withControl(() => { control.failure = { code, status }; control.reachable = reachable; }, () => attempt(c, interview));
      expect(response.status).toBe(status);
      expect(granted(response), `${code} ${status}`).toBeGreaterThanOrEqual(1);
    }
    const events = ((await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).configuration as any).interruptions;
    expect(events).toHaveLength(5);
  }, 120_000);

  it("never grants time for anything that is not verified, or that the candidate's code could cause", async () => {
    const c = await signIn();
    const interview = await begin(c, "STRESS", 1800);
    const expiry = async () => (await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).expiresAt!.getTime();
    const before = await expiry();
    const cases: Array<[string, () => void, number]> = [
      ["unreachable but the independent check says the provider is up", () => { control.failure = { code: "ONLINECOMPILER_UNAVAILABLE", status: 502 }; control.reachable = true; }, 502],
      ["a provider request timeout", () => { control.failure = { code: "ONLINECOMPILER_TIMEOUT", status: 504 }; }, 504],
      ["an unreadable provider response", () => { control.failure = { code: "ONLINECOMPILER_INVALID_RESPONSE", status: 502 }; }, 502],
      ["an unspecified provider request failure", () => { control.failure = { code: "ONLINECOMPILER_REQUEST_FAILED", status: 502 }; }, 502],
      ["an unexpected exception while judging", () => { control.crash = true; }, 502]
    ];
    for (const [label, setup, status] of cases) {
      const response = await withControl(setup, () => attempt(c, interview));
      expect(response.status, label).toBe(status);
      expect(response.body.error.details, label).toBeUndefined();
    }
    expect(await expiry()).toBe(before);
    expect(((await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).configuration as any).interruptions ?? []).toEqual([]);
    // Each failed attempt was still recorded and none counted as an attempt at the question.
    expect(await prisma.codeSubmission.count({ where: { interviewQuestionId: interview.questions[0].id, status: "FAILED" } })).toBe(cases.length);
    expect((await reload(c, interview.id)).questions[0].attempts).toBe(0);
  }, 120_000);

  it("classifies by the same rules directly", async () => {
    const { OnlineCompilerProviderError } = await import("../src/modules/execution/onlinecompiler.provider.js");
    const { UnjudgeableQuestionError } = await import("../src/modules/execution/judge.js");
    const up = async () => true, down = async () => false, broken = async () => { throw new Error("probe failed"); };
    const E = (code: string, status: number) => new OnlineCompilerProviderError(code, "x", status);
    expect(await classifyPlatformFailure(new UnjudgeableQuestionError("no tests"), up)).toMatchObject({ kind: "QUESTION_NOT_JUDGEABLE" });
    expect(await classifyPlatformFailure(E("ONLINECOMPILER_INVALID_KEY", 502), up)).toMatchObject({ kind: "EXECUTION_PROVIDER_FAILURE" });
    expect(await classifyPlatformFailure(E("ONLINECOMPILER_UNAVAILABLE", 503), up)).not.toBeNull();
    expect(await classifyPlatformFailure(E("ONLINECOMPILER_UNAVAILABLE", 502), down)).not.toBeNull();
    expect(await classifyPlatformFailure(E("ONLINECOMPILER_UNAVAILABLE", 502), up)).toBeNull();
    // A probe that cannot decide corroborates nothing.
    expect(await classifyPlatformFailure(E("ONLINECOMPILER_UNAVAILABLE", 502), broken)).toBeNull();
    for (const code of ["ONLINECOMPILER_TIMEOUT", "ONLINECOMPILER_INVALID_RESPONSE", "ONLINECOMPILER_REQUEST_FAILED", "UNSUPPORTED_LANGUAGE"]) {
      expect(await classifyPlatformFailure(E(code, 502), down), code).toBeNull();
    }
    expect(await classifyPlatformFailure(new Error("boom"), down)).toBeNull();
    expect(await classifyPlatformFailure(undefined, down)).toBeNull();
  });

  it("does not grant to a disconnected client: nothing the server can observe", async () => {
    // A request that the client abandons produces no server-side failure, so there is no failed submission and nothing to grant.
    const c = await signIn();
    const interview = await begin(c, "STRESS", 1800);
    const before = (await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).expiresAt!.getTime();
    await c.get(`/interviews/${interview.id}`).timeout(1).catch(() => {});
    expect((await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).expiresAt!.getTime()).toBe(before);
  });
});

describe("what races and legacy data must not break", () => {
  it("rates a question once when two accepted submissions race", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const q1 = interview.questions[0];
    await Promise.all([1, 2, 3].map((n) => submit(c, q1, solve(q1.question.slug), { idempotencyKey: `rate-race-${n}` })));
    expect(await prisma.userRatingHistory.count({ where: { userId: c.user.id, interviewQuestionId: q1.id } })).toBe(1);
    expect(await prisma.userRatingHistory.count({ where: { userId: c.user.id } })).toBe(1);
  }, 60_000);

  it("accepts a JavaScript submission and advances", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const q1 = interview.questions[0];
    const response = await submit(c, q1, bySlug(q1.question.slug).referenceSolution.javascript, { language: "javascript" });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data).toMatchObject({ verdict: "ACCEPTED", advance: { closed: true, advanced: true } });
  }, 60_000);

  it("keeps working for an interview left in the old state: solved, but still the current question", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const q1 = interview.questions[0];
    await prisma.interviewQuestion.update({ where: { id: q1.id }, data: { status: "SOLVED", finishedAt: null, attempts: 1 } });
    const shown = await reload(c, interview.id);
    expect(shown.status).toBe("ACTIVE");
    const response = await submit(c, q1, solve(q1.question.slug));
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data.advance).toMatchObject({ closed: true, advanced: true });
    expect(await prisma.interviewQuestion.findUniqueOrThrow({ where: { id: q1.id } })).toMatchObject({ status: "SOLVED", attempts: 2 });
    expect(statuses(await reload(c, interview.id))).toEqual(["SOLVED", "IN_PROGRESS", "PENDING"]);
  }, 60_000);

  it("refuses every snapshot written while the deadline passes, however the requests interleave", async () => {
    const c = await signIn();
    const interview = await begin(c);
    const q1 = interview.questions[0];
    const save = (n: number) => c.put(`/interviews/${interview.id}/questions/${q1.id}/snapshot`, { language: "python", sourceCode: `# ${n}` });
    expect((await save(0)).status).toBe(200);
    await prisma.interview.update({ where: { id: interview.id }, data: { expiresAt: ago(2) } });
    const results = await Promise.all([save(1), save(2), reload(c, interview.id), save(3), save(4)]);
    for (const response of [results[0], results[1], results[3], results[4]] as any[]) expect([409]).toContain(response.status);
    expect((await prisma.interviewQuestionSnapshot.findUniqueOrThrow({ where: { interviewQuestionId: q1.id } })).sourceCode).toBe("# 0");
  }, 60_000);
});


describe("Stress timeManagement (stress-v1.1) over the API", () => {
  /** Solves the first question, leaves the second unanswered, and completes. `padding` extra questions are assigned but never reached. */
  async function session(who: Client, padding: number) {
    const interview = await begin(who, "STRESS", 1800);
    const first = interview.questions[0];
    expect((await submit(who, first, solve(first.question.slug))).body.data.advance.advanced).toBe(true);
    if (padding) {
      const used = new Set((await prisma.interviewQuestion.findMany({ where: { interviewId: interview.id }, select: { question: { select: { slug: true } } } })).map((row) => row.question.slug));
      const rows = (await prisma.question.findMany({ where: { slug: { in: (await activeQuestions(prisma)).map((record: any) => record.slug) } }, select: { id: true, slug: true } })).filter((row) => !used.has(row.slug));
      for (const [index, row] of rows.slice(0, padding).entries()) {
        await prisma.interviewQuestion.create({ data: { id: randomUUID(), interviewId: interview.id, questionId: row.id, position: 20 + index, status: "PENDING", questionRatingAtSelection: 1200, selectionReason: {} } });
      }
    }
    expect((await who.post(`/interviews/${interview.id}/complete`)).status).toBe(200);
    return interview.id as string;
  }
  const stressOf = async (who: Client, id: string) => (await who.get(`/interviews/${id}/stress`)).body.data;

  it("labels new interviews stress-v1.1 and scores only reached questions, the same however many more were assigned", async () => {
    const a = await signIn();
    const b = await signIn();
    const plain = await session(a, 0);
    const padded = await session(b, 7);
    expect(((await prisma.interview.findUniqueOrThrow({ where: { id: plain } })).configuration as any).stress.metrics).toBe("stress-v1.1");
    const one = await stressOf(a, plain);
    const two = await stressOf(b, padded);
    expect(one.policyVersion).toBe("stress-v1.1");
    // Solved one, reached a second and did not answer it: 1 of 2, with or without seven more that were never reached.
    expect(one.timeManagement).toMatchObject({ score: 50, numerator: 1, denominator: 2, questionsAssigned: 2, questionsReached: 2, questionsWithSubmission: 1, questionsUnanswered: 1 });
    expect(two.timeManagement).toMatchObject({ score: 50, numerator: 1, denominator: 2, questionsAssigned: 9, questionsReached: 2 });
    expect(two.timeManagement.perQuestion).toHaveLength(2);
  }, 120_000);

  it("keeps an interview from before v1.1 on stress-v1.0 and its original number", async () => {
    const c = await signIn();
    const id = await session(c, 7);
    const config = (await prisma.interview.findUniqueOrThrow({ where: { id } })).configuration as any;
    // Exactly what an interview created before this version holds: no metrics marker.
    await prisma.interview.update({ where: { id }, data: { configuration: { ...config, stress: { policy: config.stress.policy, stages: config.stress.stages } } as never } });
    const legacy = await stressOf(c, id);
    expect(legacy.policyVersion).toBe("stress-v1.0");
    expect(legacy.timeManagement).toMatchObject({ score: 11, numerator: 1, denominator: 9, definition: "Percent of questions that received an official submission" });
    expect(legacy.timeManagement.questionsReached).toBeUndefined();
    // Reading it again changes nothing, and the stored report keeps its own version.
    expect((await stressOf(c, id)).timeManagement).toEqual(legacy.timeManagement);
    expect((await c.get(`/interviews/${id}/report`)).body.data.policyVersion).toBe("report-v1.0");
  }, 120_000);

  it("never averages the two definitions: the average is v1.1 only, and each version is shown on its own", async () => {
    const c = await signIn();
    const oldOne = await session(c, 0);
    const config = (await prisma.interview.findUniqueOrThrow({ where: { id: oldOne } })).configuration as any;
    await prisma.interview.update({ where: { id: oldOne }, data: { configuration: { ...config, stress: { policy: config.stress.policy } } as never } });
    const newOne = await session(c, 3);
    const analytics = (await c.get("/stress/analytics")).body.data;
    expect(analytics.policyVersion).toBe("stress-v1.1");
    expect(analytics.sessions).toBe(2);
    expect(analytics.averages.timeManagement).toEqual({ mean: 50, sessions: 1, policyVersion: "stress-v1.1" });
    expect(analytics.timeManagementByPolicy).toEqual({ "stress-v1.1": { mean: 50, sessions: 1 }, "stress-v1.0": { mean: 50, sessions: 1 } });
    expect(Object.fromEntries(analytics.history.map((item: any) => [item.interviewId, item.policyVersion]))).toEqual({ [oldOne]: "stress-v1.0", [newOne]: "stress-v1.1" });
    const config2 = (await c.get("/stress/config")).body.data;
    expect(config2.policyVersion).toBe("stress-v1.1");
    expect(config2.previousPolicies[0]).toMatchObject({ policyVersion: "stress-v1.0" });
  }, 120_000);
});
