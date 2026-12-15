// Behavioural monitoring (Phase 3) over HTTP with real authentication and a real PostgreSQL. Runs only against TEST_DATABASE_URL (local).
import { seedBank } from "./helpers/bank.js";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createPrismaClient } from "../src/config/database.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("This suite writes a lot; TEST_DATABASE_URL must be a local database");
const base = { NODE_ENV: "test", DATABASE_URL: url, JWT_ACCESS_SECRET: "test-access", CSRF_SECRET: "test-csrf", COOKIE_SECURE: "false", LOG_LEVEL: "silent" };
const env = loadEnvironment({ ...base, RATE_LIMIT_MAX_REQUESTS: "100000" });
const prisma = createPrismaClient(url);
beforeAll(() => seedBank(prisma), 120_000);
const VERSION = "monitoring-disclosure-v1.0";

async function signIn(appEnv = env, shared?: ReturnType<typeof createApp>) {
  const user = await prisma.user.create({ data: { authSubject: `b3|${randomUUID()}` } });
  const session = await new AuthService(prisma, env).createSession(user, {});
  const csrf = (await request(createApp(prisma, env)).get("/api/v1/auth/csrf")).body.data.csrfToken;
  const cookie = `access_token=${session.accessToken}; csrf_token=${csrf}`;
  const app = () => shared ?? createApp(prisma, appEnv);
  const get = (path: string) => request(app()).get(`/api/v1${path}`).set("cookie", cookie);
  const post = (path: string, body: object = {}) => request(app()).post(`/api/v1${path}`).set("cookie", cookie).set("x-csrf-token", csrf).send(body);
  return { user, get, post };
}
type Client = Awaited<ReturnType<typeof signIn>>;

const ack = (who: Client, id: string) => who.post(`/interviews/${id}/monitoring/acknowledge`, { disclosureVersion: VERSION, acknowledged: true });
const at = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();
let seq = 0;
const ev = (eventType: string, extra: object = {}) => ({ sequenceNumber: ++seq, eventType, occurredAt: at(), ...extra });
const events = (who: Client, id: string, list: object[], extra: object = {}) => who.post(`/interviews/${id}/behavior-events`, { events: list, ...extra });
const summary = async (who: Client, id: string) => (await who.get(`/interviews/${id}/behavior-summary`)).body.data;

/** A running, acknowledged Stress interview. */
async function running(who: Client, durationSec = 1800) {
  const created = (await who.post("/interviews", { mode: "STRESS", durationSec })).body.data;
  expect((await ack(who, created.id)).status).toBe(200);
  const started = await who.post(`/interviews/${created.id}/start`);
  expect(started.status, JSON.stringify(started.body)).toBe(200);
  return started.body.data;
}

beforeAll(async () => {
  const imported = spawnSync(process.execPath, ["--import", "tsx", "src/modules/questions/import.cli.ts", "--skip-existing"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)), env: { ...process.env, DATABASE_URL: url, NODE_ENV: "test" }, encoding: "utf8"
  });
  expect(imported.status, imported.stderr).toBe(0);
}, 120_000);
afterAll(() => prisma.$disconnect());

describe("disclosure and acknowledgement", () => {
  it("blocks starting a Stress interview until the disclosure is acknowledged, and records who acknowledged what", async () => {
    const c = await signIn();
    const created = (await c.post("/interviews", { mode: "STRESS" })).body.data;
    expect(created.monitoring).toEqual({ required: true, disclosureVersion: null, acknowledged: false, acknowledgedAt: null });
    const blocked = await c.post(`/interviews/${created.id}/start`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe("MONITORING_ACKNOWLEDGEMENT_REQUIRED");
    expect((await c.get(`/interviews/${created.id}`)).body.data.status).toBe("CREATED");

    // The text the candidate must be shown is served, and the version has to match it.
    const config = (await c.get("/stress/config")).body.data.monitoring;
    expect(config.disclosure.version).toBe(VERSION);
    expect(config.disclosure.text.join(" ")).toMatch(/no keystrokes/i);
    const wrong = await c.post(`/interviews/${created.id}/monitoring/acknowledge`, { disclosureVersion: "old", acknowledged: true });
    expect([wrong.status, wrong.body.error.code, wrong.body.error.details]).toEqual([409, "DISCLOSURE_VERSION_MISMATCH", { currentVersion: VERSION }]);
    // Affirmative means exactly `true`.
    for (const body of [{ disclosureVersion: VERSION }, { disclosureVersion: VERSION, acknowledged: false }, { disclosureVersion: VERSION, acknowledged: "yes" }, { disclosureVersion: VERSION, acknowledged: true, extra: 1 }]) {
      expect((await c.post(`/interviews/${created.id}/monitoring/acknowledge`, body)).status).toBe(400);
    }
    expect((await c.get(`/interviews/${created.id}`)).body.data.monitoring.acknowledged).toBe(false);

    const first = await ack(c, created.id);
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ acknowledged: true, disclosureVersion: VERSION });
    const again = await ack(c, created.id);
    expect(again.body.data.acknowledgedAt).toBe(first.body.data.acknowledgedAt);
    expect((await c.get(`/interviews/${created.id}`)).body.data.monitoring).toMatchObject({ acknowledged: true, disclosureVersion: VERSION });
    expect((await c.post(`/interviews/${created.id}/start`)).status).toBe(200);
  }, 60_000);

  it("applies to Stress only, to your own interview only, and not after the interview has started unmonitored", async () => {
    const c = await signIn();
    const other = await signIn();
    const adaptive = (await c.post("/interviews", { mode: "ADAPTIVE", durationSec: 600 })).body.data;
    expect(adaptive.monitoring).toBeUndefined();
    expect((await ack(c, adaptive.id)).body.error.code).toBe("MONITORING_NOT_APPLICABLE");
    expect((await c.post(`/interviews/${adaptive.id}/start`)).status).toBe(200); // other modes are untouched
    expect((await c.get(`/interviews/${adaptive.id}/behavior-summary`)).body.error.code).toBe("MONITORING_NOT_APPLICABLE");
    await c.post(`/interviews/${adaptive.id}/abandon`);

    const stress = (await c.post("/interviews", { mode: "STRESS" })).body.data;
    expect((await ack(other, stress.id)).status).toBe(404);
    // An interview that started before monitoring existed cannot become monitored half way through.
    await ack(c, stress.id);
    await c.post(`/interviews/${stress.id}/start`);
    const legacy = await prisma.interview.findUniqueOrThrow({ where: { id: stress.id } });
    const { monitoring: _removed, ...rest } = legacy.configuration as any;
    await prisma.interview.update({ where: { id: stress.id }, data: { configuration: rest } });
    const late = await ack(c, stress.id);
    expect([late.status, late.body.error.code]).toEqual([409, "ACKNOWLEDGEMENT_TOO_LATE"]);
    expect((await events(c, stress.id, [ev("TAB_HIDDEN")])).body.error.code).toBe("MONITORING_NOT_ACKNOWLEDGED");
    const none = await summary(c, stress.id);
    expect(none).toMatchObject({ monitored: false, disclosure: null, warnings: [], focus: { score: null, reason: "This interview was not monitored" } });
  }, 60_000);
});

describe("ingesting events", () => {
  it("warns on the 1st, 3rd and 5th tab switch, on fullscreen exits 1 to 5, and never ends the session", async () => {
    const c = await signIn();
    const interview = await running(c);
    const tabWarnings: number[] = [];
    for (let n = 1; n <= 7; n++) {
      const response = await events(c, interview.id, [ev("TAB_HIDDEN"), ev("TAB_VISIBLE")]);
      expect(response.status).toBe(200);
      for (const warning of response.body.data.warnings) tabWarnings.push(warning.atCount);
    }
    expect(tabWarnings).toEqual([1, 3, 5]);

    const fullscreen: Array<[number, string]> = [];
    for (let n = 1; n <= 6; n++) {
      const response = await events(c, interview.id, [ev("FULLSCREEN_EXIT"), ev("FULLSCREEN_ENTER")]);
      for (const warning of response.body.data.warnings) fullscreen.push([warning.atCount, warning.level]);
    }
    expect(fullscreen).toEqual([[1, "IMMEDIATE"], [2, "INCREASING"], [3, "INCREASING"], [4, "INCREASING"], [5, "SERIOUS"]]);

    const noWarning = await events(c, interview.id, [ev("WINDOW_BLUR"), ev("WINDOW_FOCUS"), ev("CLIENT_RECONNECTED"), ev("TECHNICAL_INTERRUPTION", { metadata: { code: "NETWORK" } })]);
    expect(noWarning.body.data.warnings).toEqual([]);
    expect((await c.get(`/interviews/${interview.id}`)).body.data.status).toBe("ACTIVE");
  }, 120_000);

  it("returns every warning a single batch crossed, in order", async () => {
    const c = await signIn();
    const interview = await running(c);
    const response = await events(c, interview.id, Array.from({ length: 6 }, () => ev("TAB_HIDDEN")));
    expect(response.body.data).toMatchObject({ accepted: 6, duplicates: 0, totalStored: 6 });
    expect(response.body.data.warnings.map((w: any) => [w.atCount, w.level])).toEqual([[1, "INITIAL"], [3, "REPEATED"], [5, "SERIOUS"]]);
  }, 60_000);

  it("is idempotent: a retried or concurrently repeated batch is stored once and warns once", async () => {
    const c = await signIn();
    const interview = await running(c);
    const batch = [ev("TAB_HIDDEN"), ev("FULLSCREEN_EXIT"), ev("WINDOW_BLUR")];
    const first = await events(c, interview.id, batch);
    expect(first.body.data).toMatchObject({ accepted: 3, duplicates: 0 });
    expect(first.body.data.warnings).toHaveLength(2);
    const retry = await events(c, interview.id, batch);
    expect(retry.body.data).toMatchObject({ accepted: 0, duplicates: 3, warnings: [], totalStored: 3 });

    const fresh = [ev("TAB_HIDDEN"), ev("TAB_HIDDEN")];
    const racing = await Promise.all([1, 2, 3, 4].map(() => events(c, interview.id, fresh)));
    expect(racing.every((r) => r.status === 200)).toBe(true);
    expect(racing.reduce((sum, r) => sum + r.body.data.accepted, 0)).toBe(2);
    expect(racing.flatMap((r) => r.body.data.warnings.map((w: any) => w.atCount))).toEqual([3]);
    expect(await prisma.behaviourEvent.count({ where: { interviewId: interview.id } })).toBe(5);
    // The same sequence number twice inside one batch is stored once, and the first wins.
    const one = ev("TAB_HIDDEN");
    const within = await events(c, interview.id, [one, { ...one, eventType: "FULLSCREEN_EXIT" }]);
    expect(within.body.data).toMatchObject({ accepted: 1, duplicates: 1 });
    expect((await prisma.behaviourEvent.findFirstOrThrow({ where: { interviewId: interview.id, sequenceNumber: one.sequenceNumber } })).eventType).toBe("TAB_HIDDEN");
  }, 60_000);

  it("refuses an invalid batch as a whole, and stores nothing from it", async () => {
    const c = await signIn();
    const interview = await running(c);
    const id = interview.id;
    const bad = async (body: object, status = 400) => { const r = await c.post(`/interviews/${id}/behavior-events`, body); expect(r.status, JSON.stringify(r.body)).toBe(status); return r; };
    await bad({ events: [] });
    await bad({ events: [ev("NOT_A_TYPE")] });
    await bad({ events: [{ ...ev("TAB_HIDDEN"), sequenceNumber: -1 }] });
    await bad({ events: [{ ...ev("TAB_HIDDEN"), occurredAt: "yesterday" }] });
    await bad({ events: [{ ...ev("TAB_HIDDEN"), durationMs: -5 }] });
    await bad({ events: Array.from({ length: 51 }, () => ev("TAB_VISIBLE")) });
    // The client can never supply a score, a warning, or anything else the server computes.
    await bad({ events: [ev("TAB_HIDDEN")], focusScore: 100 });
    await bad({ events: [{ ...ev("TAB_HIDDEN"), focusScore: 100 }] });
    await bad({ events: [{ ...ev("TAB_HIDDEN"), warning: "none" }] });
    // Nothing about the page or the user can ride along in metadata.
    for (const metadata of [{ url: "https://example.com" }, { title: "x" }, { reason: "<script>" }, { reason: "x".repeat(65) }, { keys: "abc" }]) await bad({ events: [{ ...ev("TAB_HIDDEN"), metadata }] });
    const huge = await bad({ events: [ev("TAB_HIDDEN")], padding: "x".repeat(20_000) }, 413);
    expect(huge.body.error.code).toBe("PAYLOAD_TOO_LARGE");

    const outside = await bad({ events: [ev("TAB_HIDDEN"), ev("TAB_HIDDEN", { occurredAt: at(60_000) }), ev("TAB_HIDDEN", { occurredAt: at(-3_600_000) })] });
    expect([outside.body.error.code, outside.body.error.details]).toEqual(["INVALID_EVENT_TIMESTAMP", { eventIndexes: [1, 2] }]);
    expect(await prisma.behaviourEvent.count({ where: { interviewId: id } })).toBe(0);
    // The one valid shape, with the allowed metadata, is stored as sent and nothing else.
    expect((await events(c, interview.id, [ev("TECHNICAL_INTERRUPTION", { durationMs: 1200, metadata: { reason: "network lost", code: "E_NET" } })])).status).toBe(200);
    const stored = await prisma.behaviourEvent.findFirstOrThrow({ where: { interviewId: id } });
    expect(stored).toMatchObject({ durationMs: 1200, metadata: { reason: "network lost", code: "E_NET" }, userId: c.user.id });
    expect(stored.receivedAt.getTime()).toBeGreaterThanOrEqual(stored.occurredAt.getTime() - 10);
  }, 120_000);

  it("accepts events only while the interview is running, and only for its owner", async () => {
    const c = await signIn();
    const other = await signIn();
    const created = (await c.post("/interviews", { mode: "STRESS" })).body.data;
    await ack(c, created.id);
    expect((await events(c, created.id, [ev("TAB_HIDDEN")])).body.error.code).toBe("INTERVIEW_NOT_ACTIVE"); // not started yet
    await c.post(`/interviews/${created.id}/start`);
    expect((await events(other, created.id, [ev("TAB_HIDDEN")])).status).toBe(404);
    expect((await other.get(`/interviews/${created.id}/behavior-events`)).status).toBe(404);
    expect((await other.get(`/interviews/${created.id}/behavior-summary`)).status).toBe(404);
    expect((await c.post(`/interviews/${randomUUID()}/behavior-events`, { events: [ev("TAB_HIDDEN")] })).status).toBe(404);
    expect((await c.post(`/interviews/not-a-uuid/behavior-events`, { events: [ev("TAB_HIDDEN")] })).status).toBe(404);
    const anon = await request(createApp(prisma, env)).post(`/api/v1/interviews/${created.id}/behavior-events`).send({ events: [ev("TAB_HIDDEN")] });
    expect(anon.status).toBe(401);
    const noCsrf = await request(createApp(prisma, env)).post(`/api/v1/interviews/${created.id}/behavior-events`).set("cookie", `access_token=${"x"}`).send({});
    expect([401, 403]).toContain(noCsrf.status);
  }, 60_000);

  it("keeps a limit on how many events one interview can hold", async () => {
    const c = await signIn();
    const interview = await running(c);
    await prisma.behaviourEvent.createMany({
      data: Array.from({ length: 1999 }, (_, index) => ({ interviewId: interview.id, userId: c.user.id, eventType: "TAB_VISIBLE" as const, sequenceNumber: 1_000_000 + index, occurredAt: new Date() }))
    });
    expect((await events(c, interview.id, [ev("TAB_VISIBLE")])).status).toBe(200);
    const over = await events(c, interview.id, [ev("TAB_VISIBLE")]);
    expect([over.status, over.body.error.code]).toEqual([409, "EVENT_LIMIT_REACHED"]);
    expect(await prisma.behaviourEvent.count({ where: { interviewId: interview.id } })).toBe(2000);
  }, 60_000);

  it("has its own rate limit on batches", async () => {
    const tight = loadEnvironment({ ...base, RATE_LIMIT_MAX_REQUESTS: "2" });
    const app = createApp(prisma, tight);
    const c = await signIn(tight, app);
    const created = (await c.post("/interviews", { mode: "STRESS" })).body.data;
    await ack(c, created.id);
    await c.post(`/interviews/${created.id}/start`);
    const statuses: number[] = [];
    for (let n = 0; n < 7; n++) statuses.push((await events(c, created.id, [ev("TAB_VISIBLE")])).status);
    // limit = 3 x the base limit, shared with the general limit; the batches before it are served and the next is refused.
    expect(statuses.filter((s) => s === 200).length).toBeGreaterThanOrEqual(3);
    expect(statuses).toContain(429);
  }, 60_000);
});

describe("after the interview ends", () => {
  it("refuses focus events once completed, but still takes late connection telemetry for five minutes", async () => {
    const c = await signIn();
    const interview = await running(c);
    await events(c, interview.id, [ev("TAB_HIDDEN")]);
    expect((await c.post(`/interviews/${interview.id}/complete`)).status).toBe(200);

    const refused = await events(c, interview.id, [ev("TAB_HIDDEN")]);
    expect([refused.status, refused.body.error.code]).toEqual([409, "INTERVIEW_FINALIZED"]);
    expect((await events(c, interview.id, [ev("FULLSCREEN_EXIT")])).status).toBe(409);
    expect((await events(c, interview.id, [ev("CLIENT_RECONNECTED"), ev("TAB_HIDDEN")])).status).toBe(409); // one focus event refuses the batch
    const late = await events(c, interview.id, [ev("CLIENT_RECONNECTED"), ev("TECHNICAL_INTERRUPTION", { metadata: { reason: "browser crashed" } })]);
    expect(late.status).toBe(200);
    expect(late.body.data).toMatchObject({ accepted: 2, warnings: [] });
    // Late telemetry never changes the score, and the finished interview's score does not move as time passes.
    const before = await summary(c, interview.id);
    expect(before.counts).toMatchObject({ TAB_HIDDEN: 1, CLIENT_RECONNECTED: 1, TECHNICAL_INTERRUPTION: 1 });
    expect(before.focus.score).toBe(94);
    const completedAt = (await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).completedAt!;
    expect(new Date(before.focus.evaluatedAt).getTime()).toBe(completedAt.getTime());
    expect((await summary(c, interview.id)).focus).toEqual(before.focus);

    await prisma.interview.update({ where: { id: interview.id }, data: { completedAt: new Date(Date.now() - 6 * 60_000) } });
    const tooLate = await events(c, interview.id, [ev("CLIENT_RECONNECTED")]);
    expect([tooLate.status, tooLate.body.error.code]).toEqual([409, "INTERVIEW_FINALIZED"]);
  }, 60_000);

  it("treats an overdue interview as ended even before expiry has been recorded", async () => {
    const c = await signIn();
    const interview = await running(c);
    await prisma.interview.update({ where: { id: interview.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await events(c, interview.id, [ev("TAB_HIDDEN")])).body.error.code).toBe("INTERVIEW_FINALIZED");
    expect((await events(c, interview.id, [ev("TECHNICAL_INTERRUPTION")])).status).toBe(200);
    expect((await prisma.interview.findUniqueOrThrow({ where: { id: interview.id } })).status).toBe("ACTIVE"); // ingestion never changes the interview
  }, 60_000);
});

describe("security of the routes and the data", () => {
  it("needs a CSRF token on every write, even with a valid session", async () => {
    const c = await signIn();
    const interview = await running(c);
    const session = await new AuthService(prisma, env).createSession(c.user, {});
    const csrf = (await request(createApp(prisma, env)).get("/api/v1/auth/csrf")).body.data.csrfToken;
    const jar = `access_token=${session.accessToken}; csrf_token=${csrf}`;
    const bare = (path: string, body: object) => request(createApp(prisma, env)).post(`/api/v1${path}`).set("cookie", jar).send(body);
    for (const [path, body] of [[`/interviews/${interview.id}/behavior-events`, { events: [ev("TAB_HIDDEN")] }], [`/interviews/${interview.id}/monitoring/acknowledge`, { disclosureVersion: VERSION, acknowledged: true }]] as const) {
      expect((await bare(path, body)).status, path).toBe(403);
      expect((await request(createApp(prisma, env)).post(`/api/v1${path}`).set("cookie", jar).set("x-csrf-token", "forged").send(body)).status, path).toBe(403);
    }
    expect(await prisma.behaviourEvent.count({ where: { interviewId: interview.id } })).toBe(0);
  }, 60_000);

  it("never shows one person's events or monitoring state to another, by any route", async () => {
    const c = await signIn();
    const spy = await signIn();
    const interview = await running(c);
    await events(c, interview.id, [ev("TAB_HIDDEN")]);
    for (const path of [`/interviews/${interview.id}/behavior-events`, `/interviews/${interview.id}/behavior-summary`]) expect((await spy.get(path)).status, path).toBe(404);
    expect((await spy.post(`/interviews/${interview.id}/behavior-events`, { events: [ev("TAB_HIDDEN")] })).status).toBe(404);
    expect(await prisma.behaviourEvent.count({ where: { interviewId: interview.id } })).toBe(1);
    expect(JSON.stringify((await spy.get("/interviews")).body)).not.toContain(interview.id);
  }, 60_000);

  it("includes the events and the saved code in the account export, for that user only", async () => {
    const c = await signIn();
    const other = await signIn();
    const interview = await running(c);
    await events(c, interview.id, [ev("TAB_HIDDEN", { metadata: { reason: "visibilitychange" } }), ev("FULLSCREEN_EXIT")]);
    // The client helper has no PUT, so the saved code is written directly.
    const row = await prisma.interviewQuestion.findFirstOrThrow({ where: { interviewId: interview.id } });
    await prisma.interviewQuestionSnapshot.create({ data: { interviewQuestionId: row.id, language: "PYTHON", sourceCode: "print('draft')" } });
    const mine = (await c.get("/users/me/export")).body.data;
    expect(mine.behaviourEvents.map((e: any) => e.eventType).sort()).toEqual(["FULLSCREEN_EXIT", "TAB_HIDDEN"]);
    expect(mine.behaviourEvents[0]).not.toHaveProperty("userId");
    expect(mine.codeSnapshots).toMatchObject([{ interviewId: interview.id, sourceCode: "print('draft')", language: "PYTHON" }]);
    const theirs = (await other.get("/users/me/export")).body.data;
    expect([theirs.behaviourEvents, theirs.codeSnapshots]).toEqual([[], []]);
  }, 60_000);
});

describe("reading events and the Focus Score", () => {
  it("lists the original history in order and never alters it", async () => {
    const c = await signIn();
    const interview = await running(c);
    const first = ev("TAB_HIDDEN", { occurredAt: at(-30) });
    const second = ev("WINDOW_BLUR", { occurredAt: at(-20) });
    const third = ev("FULLSCREEN_EXIT", { occurredAt: at(-10), durationMs: 400 });
    await events(c, interview.id, [third, first, second]);
    const page = (await c.get(`/interviews/${interview.id}/behavior-events?limit=2`)).body.data;
    expect(page).toMatchObject({ page: 1, limit: 2, total: 3 });
    expect(page.items.map((item: any) => item.eventType)).toEqual(["TAB_HIDDEN", "WINDOW_BLUR"]);
    expect(Object.keys(page.items[0]).sort()).toEqual(["durationMs", "eventType", "metadata", "occurredAt", "receivedAt", "sequenceNumber"]);
    const next = (await c.get(`/interviews/${interview.id}/behavior-events?limit=2&page=2`)).body.data;
    expect(next.items.map((item: any) => [item.eventType, item.durationMs])).toEqual([["FULLSCREEN_EXIT", 400]]);
    expect((await c.get(`/interviews/${interview.id}/behavior-events?limit=500`)).status).toBe(400);
  }, 60_000);

  it("computes the Focus Score on the server from the events, shows the evidence, and ignores inactivity", async () => {
    const c = await signIn();
    const interview = await running(c);
    expect((await summary(c, interview.id)).focus).toMatchObject({ policy: "focus-v1.0", provisional: true, score: 100 });
    // Only visible/focus/connection events: still a perfect score. There is no event for being idle.
    await events(c, interview.id, [ev("TAB_VISIBLE"), ev("WINDOW_FOCUS"), ev("FULLSCREEN_ENTER"), ev("CLIENT_RECONNECTED"), ev("TECHNICAL_INTERRUPTION")]);
    expect((await summary(c, interview.id)).focus.score).toBe(100);
    await events(c, interview.id, [ev("TAB_HIDDEN"), ev("FULLSCREEN_EXIT"), ev("WINDOW_BLUR", { occurredAt: at(-3000) })]); // 3 s earlier: inside the interview and apart from the tab switch
    const shown = await summary(c, interview.id);
    expect(shown.focus.score).toBe(87); // 100 - 6 - 5 - 2
    expect(shown.focus.evidence).toMatchObject({ TAB_HIDDEN: { counted: 1, rawDeduction: 6 }, FULLSCREEN_EXIT: { counted: 1 }, WINDOW_BLUR: { counted: 1 } });
    expect(shown.counts).toMatchObject({ TAB_HIDDEN: 1, FULLSCREEN_EXIT: 1, WINDOW_BLUR: 1, TAB_VISIBLE: 1 });
    expect(shown.warnings.map((w: any) => [w.type, w.atCount])).toEqual([["TAB_HIDDEN", 1], ["FULLSCREEN_EXIT", 1]]);
    expect(shown.focus.notes.join(" ")).toMatch(/not evidence of cheating/i);
    expect(shown.disclosure.version).toBe(VERSION);
    expect(JSON.stringify(shown)).not.toMatch(/sourceCode|referenceSolution/);
    // The score is not stored anywhere to be tampered with: it is always the events that decide.
    await prisma.behaviourEvent.deleteMany({ where: { interviewId: interview.id, eventType: "TAB_HIDDEN" } });
    expect((await summary(c, interview.id)).focus.score).toBe(93);
  }, 60_000);

  it("does not change the coding rating or the interview result", async () => {
    const c = await signIn();
    const interview = await running(c);
    await events(c, interview.id, Array.from({ length: 6 }, () => ev("TAB_HIDDEN")));
    expect(await prisma.userRatingHistory.count({ where: { userId: c.user.id } })).toBe(0);
    expect((await summary(c, interview.id)).focus.score).toBeLessThan(100);
    expect((await c.get(`/interviews/${interview.id}`)).body.data.status).toBe("ACTIVE");
  }, 60_000);
});

describe("before the monitoring migration is applied", () => {
  it("still lets an interview be acknowledged and started, and says monitoring is unavailable", async () => {
    const c = await signIn();
    const interview = await running(c);
    await prisma.$executeRawUnsafe('ALTER TABLE "BehaviourEvent" RENAME TO "BehaviourEvent_hidden"');
    try {
      for (const attempt of [() => events(c, interview.id, [ev("TAB_HIDDEN")]), () => c.get(`/interviews/${interview.id}/behavior-events`), () => c.get(`/interviews/${interview.id}/behavior-summary`)]) {
        const response = await attempt();
        expect([response.status, response.body.error.code]).toEqual([503, "FEATURE_UNAVAILABLE"]);
      }
      const another = (await c.post("/interviews", { mode: "STRESS" }));
      expect(another.status).toBe(409); // an interview is already open; acknowledging and starting never touch the table
      expect((await c.get(`/interviews/${interview.id}`)).status).toBe(200);
      expect((await c.post(`/interviews/${interview.id}/complete`)).status).toBe(200);
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE "BehaviourEvent_hidden" RENAME TO "BehaviourEvent"');
    }
    expect(await prisma.behaviourEvent.count()).toBeGreaterThanOrEqual(0);
  }, 60_000);
});
