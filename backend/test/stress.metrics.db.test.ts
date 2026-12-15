// The five independent Stress scores and the Stress report (Phase 4) over HTTP, with real authentication and a real PostgreSQL.
// Only OnlineCompiler is replaced, by local python3 and node. Runs only against TEST_DATABASE_URL, which must be local.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { createPrismaClient } from "../src/config/database.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { bySlug, seedBank } from "./helpers/bank.js";

vi.mock("../src/modules/execution/onlinecompiler.provider.js", async (original) => {
  const { localProvider } = await import("./helpers/local-provider.js");
  return { ...(await original<object>()), OnlineCompilerProvider: class { run = localProvider.run; async verifySupportedLanguages() { return ["python"]; } } };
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
const VERSION = "monitoring-disclosure-v1.0";

async function signIn() {
  const user = await prisma.user.create({ data: { authSubject: `s4|${randomUUID()}` } });
  const session = await new AuthService(prisma, env).createSession(user, {});
  const csrf = (await request(createApp(prisma, env)).get("/api/v1/auth/csrf")).body.data.csrfToken;
  const cookie = `access_token=${session.accessToken}; csrf_token=${csrf}`;
  const get = (path: string) => request(createApp(prisma, env)).get(`/api/v1${path}`).set("cookie", cookie);
  const post = (path: string, body: object = {}) => request(createApp(prisma, env)).post(`/api/v1${path}`).set("cookie", cookie).set("x-csrf-token", csrf).send(body);
  return { user, get, post };
}
type Client = Awaited<ReturnType<typeof signIn>>;

const solve = (slug: string) => bySlug(slug).referenceSolution.python as string;
const wrong = (slug: string) => `def ${bySlug(slug).functionName}(*args):\n    return "wrong"`;
const submit = (who: Client, item: any, sourceCode: string) => who.post("/submissions", { interviewQuestionId: item.id, kind: "SUBMIT", language: "python", sourceCode, idempotencyKey: randomUUID() });
let seq = 0;
const ev = (eventType: string, extra: object = {}) => ({ sequenceNumber: ++seq, eventType, occurredAt: new Date().toISOString(), ...extra });
const events = (who: Client, id: string, list: object[]) => who.post(`/interviews/${id}/behavior-events`, { events: list });
const current = async (who: Client, id: string) => (await who.get(`/interviews/${id}/active-question`)).body.data.question;
const metrics = (who: Client, id: string) => who.get(`/interviews/${id}/stress/metrics`);
const report = (who: Client, id: string) => who.get(`/interviews/${id}/stress/report`);

async function running(who: Client, mode: "STRESS" | "ADAPTIVE" = "STRESS", durationSec = 1800) {
  const created = (await who.post("/interviews", { mode, durationSec })).body.data;
  if (mode === "STRESS") expect((await who.post(`/interviews/${created.id}/monitoring/acknowledge`, { disclosureVersion: VERSION, acknowledged: true })).status).toBe(200);
  const started = await who.post(`/interviews/${created.id}/start`);
  expect(started.status, JSON.stringify(started.body)).toBe(200);
  return started.body.data;
}

/** A finished Stress interview with a recoverable mistake, a late-ish accept and a few focus violations. */
async function finished(who: Client) {
  const interview = await running(who);
  const first = await current(who, interview.id);
  expect((await submit(who, first, wrong(first.question.slug))).body.data.verdict).toBe("WRONG_ANSWER");
  expect((await submit(who, first, solve(first.question.slug))).body.data.verdict).toBe("ACCEPTED");
  await events(who, interview.id, [ev("TAB_HIDDEN"), ev("TAB_VISIBLE"), ev("FULLSCREEN_EXIT")]);
  expect((await who.post(`/interviews/${interview.id}/complete`)).status).toBe(200);
  return interview.id as string;
}

beforeAll(async () => {
  const imported = spawnSync(process.execPath, ["--import", "tsx", "src/modules/questions/import.cli.ts", "--skip-existing"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)), env: { ...process.env, DATABASE_URL: url, NODE_ENV: "test" }, encoding: "utf8"
  });
  expect(imported.status, imported.stderr).toBe(0);
}, 120_000);
afterAll(() => prisma.$disconnect());

describe("availability", () => {
  it("is refused until the interview has finished, for other modes, for other people, and without a session", async () => {
    const c = await signIn();
    const other = await signIn();
    const interview = await running(c);
    for (const read of [metrics, report]) {
      const early = await read(c, interview.id);
      expect([early.status, early.body.error.code]).toEqual([409, "REPORT_NOT_AVAILABLE"]);
      expect((await read(other, interview.id)).status).toBe(404);
      expect((await read(c, randomUUID())).status).toBe(404);
      expect((await read(c, "not-a-uuid")).status).toBe(404);
    }
    expect((await request(createApp(prisma, env)).get(`/api/v1/interviews/${interview.id}/stress/metrics`)).status).toBe(401);
    expect((await request(createApp(prisma, env)).get(`/api/v1/interviews/${interview.id}/stress/report`)).status).toBe(401);
    await c.post(`/interviews/${interview.id}/complete`);
    expect((await metrics(c, interview.id)).status).toBe(200);
    expect((await metrics(other, interview.id)).status).toBe(404);

    const adaptive = await running(c, "ADAPTIVE", 600);
    await c.post(`/interviews/${adaptive.id}/complete`);
    const refused = await metrics(c, adaptive.id);
    expect([refused.status, refused.body.error.code]).toEqual([409, "NOT_A_STRESS_INTERVIEW"]);
    expect((await report(c, adaptive.id)).body.error.code).toBe("NOT_A_STRESS_INTERVIEW");
  }, 120_000);

  it("is also available after the timer ran out, once the final code has been judged", async () => {
    const c = await signIn();
    const interview = await running(c);
    await prisma.interview.update({ where: { id: interview.id }, data: { expiresAt: new Date(Date.now() - 5000) } });
    const response = await metrics(c, interview.id);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data).toMatchObject({ status: "EXPIRED", scoringVersion: "stress-v2.0" });
    expect((await report(c, interview.id)).body.data.summary).toMatchObject({ endReason: "TIMEOUT", timeoutOutcome: "NO_SNAPSHOT" });
  }, 60_000);
});

describe("the five scores", () => {
  it("returns five independent integers with their evidence and version, and no combined score", async () => {
    const c = await signIn();
    const id = await finished(c);
    const response = await metrics(c, id);
    expect(response.status).toBe(200);
    const data = response.body.data;
    expect(data).toMatchObject({ interviewId: id, mode: "STRESS", status: "COMPLETED", scoringVersion: "stress-v2.0", persisted: true });
    // Each is an integer from 0 to 100, or null where there was no evidence: this candidate finished early, so nothing happened in the
    // final third (pressure) or the final fifth (clutch) of the timer, and those two have nothing to measure.
    for (const key of ["pressureScore", "panicScore", "recoveryScore", "clutchScore", "focusScore"]) expect(data[key] === null || (Number.isInteger(data[key]) && data[key] >= 0 && data[key] <= 100), key).toBe(true);
    expect([data.pressureScore, data.clutchScore]).toEqual([null, null]);
    expect(data.evidence.metrics.pressure).toMatchObject({ score: null, denominator: 0 });
    expect([data.recoveryScore, data.panicScore, data.focusScore]).toEqual([100, 100, 89]);
    // No property anywhere is a combined or overall score (the limitations text may mention that none exists).
    const keys = (value: unknown): string[] => (value && typeof value === "object" ? Object.entries(value).flatMap(([key, inner]) => [key, ...keys(inner)]) : []);
    expect(keys(data).filter((key) => /index|overall|combined|total|composite/i.test(key))).toEqual([]);
    expect(data.evidence.metrics.panic.direction).toBe("LOWER_IS_BETTER");
    expect(data.evidence.metrics.recovery).toMatchObject({ numerator: 1, denominator: 1, score: 100 });
    expect(data.limitations.join(" ")).toMatch(/not proof of misconduct/i);
    expect(JSON.stringify(data)).not.toMatch(/sourceCode|referenceSolution|testCases|isHidden|expectedOutput/i);
  }, 120_000);

  it("takes Focus from the monitored events, and the other four exactly as the stress-v1.1 view computes them", async () => {
    const c = await signIn();
    const id = await finished(c);
    const data = (await metrics(c, id)).body.data;
    const summary = (await c.get(`/interviews/${id}/behavior-summary`)).body.data;
    expect(data.focusScore).toBe(summary.focus.score);
    expect(data.focusScore).toBe(89); // 100 - 6 (tab switch) - 5 (fullscreen exit)
    expect(data.evidence.metrics.focus).toMatchObject({ policy: "focus-v1.0", provisional: true, score: 89 });
    const timing = (await c.get(`/interviews/${id}/stress`)).body.data;
    expect([data.pressureScore, data.panicScore, data.recoveryScore, data.clutchScore]).toEqual([timing.pressureScore.score, timing.panicScore.score, timing.recoveryScore.score, timing.clutchScore.score]);
  }, 120_000);

  it("gives Focus null, not 100, for an interview that was never monitored, and still scores the other four", async () => {
    const c = await signIn();
    const interview = await running(c);
    const row = await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } });
    const { monitoring: _gone, ...rest } = row.configuration as any;
    await prisma.interview.update({ where: { id: interview.id }, data: { configuration: rest } });
    const first = await current(c, interview.id);
    await submit(c, first, solve(first.question.slug));
    await c.post(`/interviews/${interview.id}/complete`);
    const data = (await metrics(c, interview.id)).body.data;
    expect(data.focusScore).toBeNull();
    expect(data.evidence.metrics.focus.reason).toBe("This interview was not monitored");
    expect(data.pressureScore !== undefined && data.recoveryScore !== undefined).toBe(true);
  }, 120_000);

  it("does not change the coding rating, and reading it writes nothing but its own row", async () => {
    const c = await signIn();
    const id = await finished(c);
    const rows = () => prisma.userRatingHistory.count({ where: { userId: c.user.id } });
    const before = await rows();
    const snapshotCount = await prisma.codeSubmission.count({ where: { userId: c.user.id } });
    await metrics(c, id); await report(c, id);
    expect(await rows()).toBe(before);
    expect(await prisma.codeSubmission.count({ where: { userId: c.user.id } })).toBe(snapshotCount);
    expect(await prisma.stressMetric.count({ where: { interviewId: id } })).toBe(1);
  }, 120_000);
});

describe("stored once, never recalculated", () => {
  it("returns the same stored numbers on every read, even if the events or the clock change afterwards", async () => {
    const c = await signIn();
    const id = await finished(c);
    const first = (await metrics(c, id)).body.data;
    // Evidence that arrives or changes later cannot move a stored score.
    await prisma.behaviourEvent.createMany({ data: Array.from({ length: 6 }, (_, i) => ({ interviewId: id, userId: c.user.id, eventType: "TAB_HIDDEN" as const, sequenceNumber: 900_000 + i, occurredAt: new Date() })) });
    await prisma.codeSubmission.updateMany({ where: { userId: c.user.id }, data: { verdict: "WRONG_ANSWER" } });
    const later = (await metrics(c, id)).body.data;
    expect(later).toEqual(first);
    expect((await report(c, id)).body.data.focusScore).toBe(first.focusScore);
    expect((await c.get(`/interviews/${id}/behavior-summary`)).body.data.focus.score).toBeLessThan(first.focusScore); // the live view moved; the stored scores did not
  }, 120_000);

  it("stores one row when many first reads arrive at once, and every one of them gets it", async () => {
    const c = await signIn();
    const id = await finished(c);
    const reads = await Promise.all(Array.from({ length: 6 }, () => metrics(c, id)));
    expect(reads.every((r) => r.status === 200)).toBe(true);
    expect(new Set(reads.map((r) => JSON.stringify(r.body.data))).size).toBe(1);
    expect(await prisma.stressMetric.count({ where: { interviewId: id } })).toBe(1);
  }, 120_000);

  it("keeps a row calculated under another scoring version exactly as it was", async () => {
    const c = await signIn();
    const id = await finished(c);
    const old = await prisma.stressMetric.create({
      data: { interviewId: id, userId: c.user.id, scoringVersion: "stress-v1.9-historic", pressureScore: 11, panicScore: 22, recoveryScore: 33, clutchScore: 44, focusScore: 55, evidenceSummary: { note: "kept" } }
    });
    const current = (await metrics(c, id)).body.data;
    expect(current.scoringVersion).toBe("stress-v2.0");
    expect(current.pressureScore).not.toBe(11);
    expect(await prisma.stressMetric.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({ scoringVersion: "stress-v1.9-historic", pressureScore: 11, focusScore: 55, evidenceSummary: { note: "kept" } });
    expect(await prisma.stressMetric.count({ where: { interviewId: id } })).toBe(2);
  }, 120_000);

  it("still answers before the table exists, labelled as not stored, and stores nothing", async () => {
    const c = await signIn();
    const id = await finished(c);
    await prisma.$executeRawUnsafe('ALTER TABLE "StressMetric" RENAME TO "StressMetric_hidden"');
    try {
      const data = (await metrics(c, id)).body.data;
      expect(data).toMatchObject({ scoringVersion: "stress-v2.0", persisted: false });
      expect((await report(c, id)).status).toBe(200);
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE "StressMetric_hidden" RENAME TO "StressMetric"');
    }
    expect(await prisma.stressMetric.count({ where: { interviewId: id } })).toBe(0);
    expect((await metrics(c, id)).body.data.persisted).toBe(true); // calculated and stored on the next read
  }, 120_000);
});

describe("the report", () => {
  it("has the scores, a summary, the questions reached with verdict counts, and the behavioural summary, and exposes no code or tests", async () => {
    const c = await signIn();
    const id = await finished(c);
    const response = await report(c, id);
    expect(response.status).toBe(200);
    const data = response.body.data;
    expect(data).toMatchObject({ scoringVersion: "stress-v2.0", status: "COMPLETED" });
    expect(data.summary).toMatchObject({ endReason: "COMPLETED", questionsSolved: 1, officialAttempts: 2, timeoutOutcome: null, technicalExtensionSec: 0 });
    expect(data.summary.questionsReached).toBe(data.questions.length);
    expect(data.questions[0]).toMatchObject({ position: 1, stage: "WARM_UP", status: "SOLVED", attempts: 2, verdicts: { WRONG_ANSWER: 1, ACCEPTED: 1 } });
    expect(data.questions.every((q: any) => q.status !== "PENDING")).toBe(true);
    expect(data.behaviour).toMatchObject({ monitored: true, counts: { TAB_HIDDEN: 1, FULLSCREEN_EXIT: 1 } });
    expect(data.behaviour.note).toMatch(/not proof of misconduct/i);
    expect(JSON.stringify(data)).not.toMatch(/sourceCode|referenceSolution|testCases|isHidden|expectedOutput|"args"/i);
    // The same five numbers as /metrics.
    const flat = (await metrics(c, id)).body.data;
    for (const key of ["pressureScore", "panicScore", "recoveryScore", "clutchScore", "focusScore", "scoringVersion", "calculatedAt"]) expect(data[key]).toEqual(flat[key]);
  }, 120_000);

  it("lists only what the candidate reached, so assigned-but-unreached questions change nothing", async () => {
    const c = await signIn();
    const interview = await running(c);
    const first = await current(c, interview.id);
    await submit(c, first, solve(first.question.slug));
    const rows = await prisma.question.findMany({ select: { id: true, slug: true }, take: 30 });
    const used = new Set((await prisma.interviewQuestion.findMany({ where: { interviewId: interview.id }, select: { questionId: true } })).map((r) => r.questionId));
    let position = 50;
    for (const row of rows.filter((r) => !used.has(r.id)).slice(0, 5)) {
      await prisma.interviewQuestion.create({ data: { id: randomUUID(), interviewId: interview.id, questionId: row.id, position: position++, status: "PENDING", questionRatingAtSelection: 1200, selectionReason: {} } });
    }
    await c.post(`/interviews/${interview.id}/complete`);
    const data = (await report(c, interview.id)).body.data;
    expect(data.summary.questionsAssigned).toBeGreaterThan(data.summary.questionsReached);
    expect(data.questions.length).toBe(data.summary.questionsReached);
  }, 120_000);

  it("is part of the account export, for that user only", async () => {
    const c = await signIn();
    const other = await signIn();
    const id = await finished(c);
    await metrics(c, id);
    const mine = (await c.get("/users/me/export")).body.data;
    expect(mine.stressScores).toHaveLength(1);
    expect(mine.stressScores[0]).toMatchObject({ interviewId: id, scoringVersion: "stress-v2.0" });
    expect(mine.stressScores[0]).not.toHaveProperty("userId");
    expect((await other.get("/users/me/export")).body.data.stressScores).toEqual([]);
  }, 120_000);
});
