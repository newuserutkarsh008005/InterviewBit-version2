// rating-v1.0 end to end over HTTP against a real local PostgreSQL: when a question is rated, exactly once, from which source.
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { createPrismaClient } from "../src/config/database.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { RatingAndMasteryService } from "../src/modules/intelligence/rating.service.js";
import { bySlug, seedBank } from "./helpers/bank.js";
import { expectDocumented } from "./helpers/schema.js";

vi.mock("../src/modules/execution/onlinecompiler.provider.js", async (original) => {
  const { localProvider } = await import("./helpers/local-provider.js");
  return { ...(await original<object>()), OnlineCompilerProvider: class { run = localProvider.run; async verifySupportedLanguages() { return ["python"]; } } };
});

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("TEST_DATABASE_URL must be a local database");
const env = loadEnvironment({
  NODE_ENV: "test", DATABASE_URL: url, JWT_ACCESS_SECRET: "test-access", CSRF_SECRET: "test-csrf", COOKIE_SECURE: "false",
  EXECUTION_PROVIDER: "onlinecompiler", ONLINECOMPILER_API_KEY: "unused", RATE_LIMIT_MAX_REQUESTS: "100000"
});
const prisma = createPrismaClient(url);
beforeAll(() => seedBank(prisma), 120_000);
afterAll(() => prisma.$disconnect());

async function signIn() {
  const user = await prisma.user.create({ data: { authSubject: `rate|${randomUUID()}`, name: "Rater" } });
  const session = await new AuthService(prisma, env).createSession(user, {});
  const csrf = (await request(createApp(prisma, env)).get("/api/v1/auth/csrf")).body.data.csrfToken;
  const cookie = `access_token=${session.accessToken}; csrf_token=${csrf}`;
  const raw = (method: "get" | "post" | "patch" | "delete", path: string, body?: object) => {
    const test = request(createApp(prisma, env))[method](path).set("cookie", cookie).set("x-csrf-token", csrf);
    return body ? test.send(body) : test;
  };
  const call = async (method: "get" | "post" | "patch" | "delete", template: string, options: { path?: string; body?: object; status?: number } = {}) => {
    const response = await raw(method, `/api/v1${options.path ?? template}`, options.body);
    expect(response.status, `${method} ${options.path ?? template}: ${JSON.stringify(response.body)}`).toBe(options.status ?? 200);
    expectDocumented(method, template, response.status, response.body);
    return response.body.data;
  };
  return { user, call, raw, id: user.id };
}
type Client = Awaited<ReturnType<typeof signIn>>;

const solve = (slug: string) => bySlug(slug).referenceSolution.python as string;
const wrong = (slug: string) => `def ${bySlug(slug).functionName}(*args):\n    return "wrong"`;
const ratingOf = async (c: Client) => (await prisma.user.findUniqueOrThrow({ where: { id: c.id } })).rating;
const rows = (c: Client) => prisma.userRatingHistory.findMany({ where: { userId: c.id }, orderBy: { createdAt: "asc" } });
const practice = (c: Client, questionSlug: string, sourceCode: string, extra: object = {}) =>
  c.call("post", "/practice/submissions", { body: { questionSlug, kind: "SUBMIT", language: "python", sourceCode, ...extra } });

/** Starts an interview and submits to the active question, returning helpers. */
async function interview(c: Client, mode = "ADAPTIVE", durationSec = 1800) {
  const created = await c.call("post", "/interviews", { body: { mode, durationSec }, status: 201 });
  const at = (suffix: string) => ({ path: `/interviews/${created.id}${suffix}` });
  if (mode === "STRESS") await c.call("post", "/interviews/{id}/monitoring/acknowledge", { ...at("/monitoring/acknowledge"), body: { disclosureVersion: "monitoring-disclosure-v1.0", acknowledged: true } });
  await c.call("post", "/interviews/{id}/start", at("/start"));
  const active = async () => (await c.call("get", "/interviews/{id}/active-question", at("/active-question"))).question;
  const submit = async (item: any, sourceCode: string) =>
    c.call("post", "/submissions", { body: { interviewQuestionId: item.id, kind: "SUBMIT", language: "python", sourceCode } });
  return { id: created.id, at, active, submit };
}

describe("an interview question is rated when it is finished, from its best result", () => {
  it("rates once, at acceptance, using the whole attempt history", async () => {
    const c = await signIn();
    const session = await interview(c);
    const item = await session.active();
    const slug = item.question.slug;

    await session.submit(item, wrong(slug));
    expect(await rows(c)).toHaveLength(0);          // a failure alone finishes nothing
    expect(await ratingOf(c)).toBe(1200);

    await session.submit(item, solve(slug));
    const [row] = await rows(c);
    expect(await rows(c)).toHaveLength(1);
    expect(row).toMatchObject({ sourceType: "INTERVIEW_QUESTION", sourceKey: item.id, questionSlug: slug, policyVersion: "rating-v1.0" });
    expect(await ratingOf(c)).toBe(row!.ratingAfter);
    expect(row!.delta).toBe(row!.ratingAfter - row!.ratingBefore);

    const breakdown = await c.call("get", "/ratings/breakdown");
    expect(breakdown).toMatchObject({ historyId: row!.id, formulaVersion: "rating-v1.0", transitionVersion: "elo-v1.0", gradedSubmissions: 2, bestAttempt: { verdict: "ACCEPTED" } });
    expect(breakdown.factors.submissionEfficiency).toMatchObject({ status: "scored", value: 85 });
    expect(breakdown.factors.debugging).toMatchObject({ status: "scored", value: 100 });
    expect(Object.keys(breakdown.factors)).toEqual(["correctness", "difficulty", "timeEfficiency", "submissionEfficiency", "runtimeEfficiency", "memoryEfficiency", "debugging"]);
    expect(breakdown.unavailableFactors).toEqual(["timeEfficiency", "runtimeEfficiency", "memoryEfficiency"]);
    expect(breakdown.benchmarkVersion).toBe("benchmarks-none-v1");
    expect(breakdown.performanceScore).toBe(row!.performanceScore);
    // Weights of the factors that counted add up to one.
    expect(Object.values(breakdown.factors).reduce((sum: number, factor: any) => sum + factor.effectiveWeight, 0)).toBeCloseTo(1, 2);

    // The accepted question is closed, so the server refuses further submissions to it and nothing changes.
    for (const code of [solve(slug), wrong(slug)]) {
      await c.call("post", "/submissions", { body: { interviewQuestionId: item.id, kind: "SUBMIT", language: "python", sourceCode: code }, status: 409 });
    }
    expect(await rows(c)).toHaveLength(1);
    expect(await ratingOf(c)).toBe(row!.ratingAfter);
  }, 30_000);

  it("rates an unsolved question when the interview moves on, from its best attempt, and never twice", async () => {
    const c = await signIn();
    const session = await interview(c);
    const first = await session.active();
    await session.submit(first, wrong(first.question.slug));
    await c.call("post", "/interviews/{id}/next", session.at("/next"));
    const [row] = await rows(c);
    expect(row).toMatchObject({ sourceKey: first.id, questionSlug: first.question.slug });
    expect(row!.delta).toBeLessThan(0);
    const score = (row!.reasons as any).score;
    expect(score).toMatchObject({ accepted: false, gradedSubmissions: 1 });
    expect(score.factors.correctness.value).toBe(0);

    // The next question had no graded submission, so completing rates nothing more for it.
    await c.call("post", "/interviews/{id}/complete", session.at("/complete"));
    expect(await rows(c)).toHaveLength(1);
    // Processing the interview again is a no-op.
    const again = await new RatingAndMasteryService(prisma).finalizeInterview(session.id);
    expect(again.every((outcome) => !outcome.ratingUpdated)).toBe(true);
    expect(await rows(c)).toHaveLength(1);
  }, 30_000);

  it("rates an unsolved question when the interview is abandoned or times out", async () => {
    const abandoned = await signIn();
    const one = await interview(abandoned);
    const item = await one.active();
    await one.submit(item, wrong(item.question.slug));
    await abandoned.call("post", "/interviews/{id}/abandon", one.at("/abandon"));
    expect(await rows(abandoned)).toHaveLength(1);

    const timedOut = await signIn();
    const two = await interview(timedOut, "STRESS", 600);
    const active = await two.active();
    await two.submit(active, wrong(active.question.slug));
    await prisma.interview.update({ where: { id: two.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await timedOut.call("get", "/interviews/{id}", two.at(""))).status).toBe("EXPIRED");
    expect(await rows(timedOut)).toHaveLength(1);
  }, 30_000);

  it("does not rate a question that was never submitted, and never rates a RUN", async () => {
    const c = await signIn();
    const session = await interview(c);
    const item = await session.active();
    await c.call("post", "/submissions", { body: { interviewQuestionId: item.id, kind: "RUN", language: "python", sourceCode: solve(item.question.slug) } });
    await c.call("post", "/interviews/{id}/complete", session.at("/complete"));
    expect(await rows(c)).toHaveLength(0);
    expect(await ratingOf(c)).toBe(1200);
  }, 30_000);

  it("applies the transition exactly once when the same question is finalised concurrently", async () => {
    const c = await signIn();
    const session = await interview(c);
    const item = await session.active();
    await session.submit(item, solve(item.question.slug));
    const service = new RatingAndMasteryService(prisma);
    const outcomes = await Promise.all(Array.from({ length: 6 }, () => service.finalizeInterviewQuestion(item.id)));
    expect(outcomes.filter((outcome) => outcome.ratingUpdated)).toHaveLength(0);
    expect(await rows(c)).toHaveLength(1);

    // Two different questions finishing at once must not both start from the same rating.
    const d = await signIn();
    const other = await interview(d);
    const first = await other.active();
    await other.submit(first, wrong(first.question.slug));
    await d.call("post", "/interviews/{id}/next", other.at("/next"));
    const second = await other.active();
    await other.submit(second, wrong(second.question.slug));
    await d.call("post", "/interviews/{id}/next", other.at("/next"));
    const history = await rows(d);
    expect(history).toHaveLength(2);
    expect(history[1]!.ratingBefore).toBe(history[0]!.ratingAfter);
  }, 40_000);

  it("keeps the mastery tables moving once per finished question", async () => {
    const c = await signIn();
    const session = await interview(c);
    const item = await session.active();
    await session.submit(item, wrong(item.question.slug));
    await session.submit(item, solve(item.question.slug));
    const topic = await prisma.userTopicMastery.findMany({ where: { userId: c.id } });
    expect(topic).toHaveLength(1);
    expect(topic[0]).toMatchObject({ attempts: 1, solved: 1 });
  }, 30_000);
});

describe("a practice question is rated when it is finished", () => {
  it("rates on acceptance from the best result, in the session it was attempted in, once", async () => {
    const c = await signIn();
    const slug = "reverse-linked-list";
    const session = await c.call("post", "/practice/sessions", { body: {}, status: 201 });
    await practice(c, slug, wrong(slug), { sessionId: session.id });
    expect(await rows(c)).toHaveLength(0);
    await c.call("post", "/practice/submissions", { body: { questionSlug: slug, kind: "RUN", language: "python", sourceCode: solve(slug), sessionId: session.id } });
    expect(await rows(c)).toHaveLength(0);          // a RUN rates nothing
    await practice(c, slug, solve(slug), { sessionId: session.id });
    const [row] = await rows(c);
    expect(row).toMatchObject({ sourceType: "PRACTICE_QUESTION", interviewQuestionId: null, questionSlug: slug, sourceKey: `${slug}:${session.id}` });
    expect((row!.reasons as any).score.factors.timeEfficiency).toMatchObject({ status: "unavailable" });
    expect((row!.reasons as any).score.gradedSubmissions).toBe(2);

    await practice(c, slug, solve(slug), { sessionId: session.id });
    await c.call("post", "/practice/sessions/{id}/end", { path: `/practice/sessions/${session.id}/end` });
    expect(await rows(c)).toHaveLength(1);
    // Practice leaves the interview-built mastery tables alone.
    expect(await prisma.userTopicMastery.count({ where: { userId: c.id } })).toBe(0);

    // Repeating the question in a new session does not rate it again unless the score improves enough.
    const second = await c.call("post", "/practice/sessions", { body: {}, status: 201 });
    await practice(c, slug, solve(slug), { sessionId: second.id });
    expect(await rows(c)).toHaveLength(1);
    expect((row!.reasons as any).practice).toEqual({ kind: "BASELINE" });
  }, 40_000);

  it("rates an unsolved question when its session ends or is abandoned, and a sessionless one only once", async () => {
    const c = await signIn();
    const slug = "reverse-linked-list";
    const session = await c.call("post", "/practice/sessions", { body: {}, status: 201 });
    await practice(c, slug, wrong(slug), { sessionId: session.id });
    expect(await rows(c)).toHaveLength(0);
    await c.call("post", "/practice/sessions/{id}/abandon", { path: `/practice/sessions/${session.id}/abandon` });
    const history = await rows(c);
    expect(history).toHaveLength(1);
    expect(history[0]!.delta).toBeLessThan(0);
    await c.call("post", "/practice/sessions/{id}/abandon", { path: `/practice/sessions/${session.id}/abandon` });
    expect(await rows(c)).toHaveLength(1);

    // The failed session set the baseline, so solving it outside any session is an improvement, credited once.
    await practice(c, slug, solve(slug));
    await practice(c, slug, solve(slug));
    expect((await rows(c)).filter((row) => row.sourceKey === `${slug}:none`)).toHaveLength(1);
  }, 40_000);
});

describe("repeating a practice question: improvement-based updates", () => {
  const slug = "reverse-linked-list";
  const finishedSession = async (c: Client, sourceCode: string, settle: "end" | "abandon" = "end") => {
    const session = await c.call("post", "/practice/sessions", { body: {}, status: 201 });
    await practice(c, slug, sourceCode, { sessionId: session.id });
    if (settle) await c.call("post", `/practice/sessions/{id}/${settle}`, { path: `/practice/sessions/${session.id}/${settle}` });
    return session.id as string;
  };

  it("sets a baseline, ignores a repeat that does not improve, and credits a real improvement once", async () => {
    const c = await signIn();
    // Baseline: attempted and failed (a low Performance Score), then the session ended.
    const first = await finishedSession(c, wrong(slug));
    let history = await rows(c);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ sourceKey: `${slug}:${first}` });
    expect((history[0]!.reasons as any).practice).toEqual({ kind: "BASELINE" });
    const baseline = history[0]!.performanceScore!;

    // A second failed session does not improve on the baseline: no new rating event, and no change.
    const ratingBefore = await ratingOf(c);
    await finishedSession(c, wrong(slug));
    expect(await rows(c)).toHaveLength(1);
    expect(await ratingOf(c)).toBe(ratingBefore);

    // Solving it is a large improvement: one event that credits only the improvement.
    const third = await finishedSession(c, solve(slug));
    history = await rows(c);
    expect(history).toHaveLength(2);
    const improved = history[1]!;
    const gained = improved.performanceScore! - baseline;
    expect(gained).toBeGreaterThanOrEqual(10);
    expect(improved).toMatchObject({ sourceKey: `${slug}:${third}`, sourceType: "PRACTICE_QUESTION", ratingBefore });
    expect(improved.delta).toBe(Math.round((32 * gained) / 100));
    expect((improved.reasons as any).practice).toEqual({ kind: "IMPROVEMENT", baselineHistoryId: history[0]!.id });
    expect((improved.reasons as any).transition).toMatchObject({ kind: "PRACTICE_IMPROVEMENT", version: "practice-improvement-v1.1", referencePerformanceScore: baseline, baselinePerformanceScore: baseline, previouslyCredited: 0, minImprovement: 10 });
    expect(await ratingOf(c)).toBe(improved.ratingAfter);
    // The session that earned the improvement cannot earn it twice.
    expect(await new RatingAndMasteryService(prisma).finalizePractice(c.id, slug, third)).toEqual({ ratingUpdated: false, reason: "already_rated" });
    expect(await rows(c)).toHaveLength(2);

    // Solving it again at the same score is not an improvement.
    await finishedSession(c, solve(slug));
    expect(await rows(c)).toHaveLength(2);
    expect(await ratingOf(c)).toBe(improved.ratingAfter);

    // The breakdown says which kind of event each was.
    expect((await c.call("get", "/ratings/breakdown")).practice).toMatchObject({ kind: "IMPROVEMENT" });
    const baselineView = await c.call("get", "/ratings/breakdown", { path: `/ratings/breakdown?historyId=${history[0]!.id}` });
    expect(baselineView.practice).toEqual({ kind: "BASELINE" });
  }, 60_000);

  it("does not reward a repeat that is better by less than the threshold", async () => {
    const c = await signIn();
    // Fail once then solve: 1 failed submission before acceptance. The baseline is about 84.
    const s1 = await c.call("post", "/practice/sessions", { body: {}, status: 201 });
    await practice(c, slug, wrong(slug), { sessionId: s1.id });
    await practice(c, slug, solve(slug), { sessionId: s1.id });
    const [baseline] = await rows(c);
    // Solving first try scores a little higher (no failure to penalise), but not by 10 points.
    const s2 = await c.call("post", "/practice/sessions", { body: {}, status: 201 });
    await practice(c, slug, solve(slug), { sessionId: s2.id });
    await c.call("post", "/practice/sessions/{id}/end", { path: `/practice/sessions/${s2.id}/end` });
    const history = await rows(c);
    expect(history).toHaveLength(1);
    expect(history[0]!.id).toBe(baseline!.id);
    // Both sessions' attempts are still stored.
    expect(await prisma.practiceSubmission.count({ where: { userId: c.id, questionSlug: slug, kind: "SUBMIT" } })).toBe(3);
  }, 60_000);

  it("keeps every attempt and every history row after improvements", async () => {
    const c = await signIn();
    await finishedSession(c, wrong(slug));
    await finishedSession(c, solve(slug));
    const submissions = await prisma.practiceSubmission.findMany({ where: { userId: c.id }, select: { id: true } });
    const history = await rows(c);
    expect(submissions).toHaveLength(2);
    expect(history).toHaveLength(2);
    // The first event is untouched by the second.
    expect(history[0]!.ratingAfter).toBe(history[1]!.ratingBefore);
    expect((await c.call("get", "/ratings/history")).total).toBe(2);
  }, 60_000);

  it("credits a chain of improvements the same total as one jump to the final score", async () => {
    const c = await signIn();
    const service = new RatingAndMasteryService(prisma);
    // Each session holds one graded SUBMIT with a given number of the question's 8 tests passed; written directly so the
    // sessions finish in a known order. Scores rise: 0 -> ~40 -> ~63 -> 85 (accepted).
    const session = async (passed: number) => {
      const created = await prisma.practiceSession.create({ data: { id: randomUUID(), userId: c.id, filters: {} } });
      await prisma.practiceSubmission.create({
        data: { id: randomUUID(), userId: c.id, sessionId: created.id, questionSlug: slug, kind: "SUBMIT", language: "PYTHON", sourceCode: "x", idempotencyKey: randomUUID(),
          status: "COMPLETED", verdict: passed === 8 ? "ACCEPTED" : "WRONG_ANSWER", passedTests: passed, totalTests: 8, evaluatedAt: new Date() }
      });
      return created.id;
    };
    for (const passed of [0, 5, 7, 8]) {
      const outcome = await service.finalizePractice(c.id, slug, await session(passed));
      expect(outcome.ratingUpdated, `passed ${passed}`).toBe(true);
    }
    const history = await rows(c);
    expect(history).toHaveLength(4);
    const [baseline, ...improvements] = history;
    expect(baseline!.performanceScore).toBe(0);
    expect(improvements.every((row) => (row.reasons as any).practice.kind === "IMPROVEMENT" && row.delta > 0)).toBe(true);

    const credited = improvements.reduce((sum, row) => sum + row.delta, 0);
    const finalScore = history.at(-1)!.performanceScore!;
    expect(credited).toBe(Math.round((32 * (finalScore - 0)) / 100));
    // Each step's recorded numbers explain it: cumulative credit minus what was credited before.
    let before = 0;
    for (const row of improvements) {
      const t = (row.reasons as any).transition;
      expect(t.previouslyCredited).toBe(before);
      expect(row.delta).toBe(t.cumulativeCredit - before);
      before += row.delta;
    }
    expect(await ratingOf(c)).toBe(baseline!.ratingAfter + credited);
  }, 60_000);

  it("is idempotent per session and safe when sessions finish at the same time", async () => {
    const c = await signIn();
    // Two sessions each hold a completed, accepted SUBMIT, written directly so neither triggers rating on its own.
    const mk = async () => {
      const session = await prisma.practiceSession.create({ data: { id: randomUUID(), userId: c.id, filters: {} } });
      await prisma.practiceSubmission.create({
        data: { id: randomUUID(), userId: c.id, sessionId: session.id, questionSlug: slug, kind: "SUBMIT", language: "PYTHON", sourceCode: solve(slug), idempotencyKey: randomUUID(),
          status: "COMPLETED", verdict: "ACCEPTED", passedTests: 8, totalTests: 8, evaluatedAt: new Date() }
      });
      return session.id;
    };
    const [one, two] = [await mk(), await mk()];
    const service = new RatingAndMasteryService(prisma);
    const outcomes = await Promise.all([service.finalizePractice(c.id, slug, one), service.finalizePractice(c.id, slug, two), service.finalizePractice(c.id, slug, one)]);
    // Exactly one baseline. The other session has the same score: no improvement. The repeat of a session is already rated or unchanged.
    expect(outcomes.filter((outcome) => outcome.ratingUpdated)).toHaveLength(1);
    expect(await rows(c)).toHaveLength(1);

    // Whichever session won the race holds the baseline; processing either again changes nothing, and says why.
    const winner = (await rows(c))[0]!.sourceKey!.endsWith(one) ? one : two;
    const loser = winner === one ? two : one;
    expect(await service.finalizePractice(c.id, slug, winner)).toEqual({ ratingUpdated: false, reason: "already_rated" });
    expect(await service.finalizePractice(c.id, slug, loser)).toEqual({ ratingUpdated: false, reason: "no_improvement" });
    expect(await rows(c)).toHaveLength(1);
  }, 60_000);
});

describe("rating endpoints", () => {
  it("reports the profile rating, its tier and the factor breakdown, privately", async () => {
    const c = await signIn(), other = await signIn();
    const fresh = await c.call("get", "/ratings/me");
    expect(fresh).toMatchObject({ rating: 1200, tier: { name: "Intermediate", min: 1000, max: 1399, next: { name: "Advanced", at: 1400, pointsToNext: 200 } }, ratedQuestions: 0, recent: [], formulaVersion: "rating-v1.0", benchmarkVersion: "benchmarks-none-v1" });
    expect(await c.call("get", "/ratings/breakdown")).toBeNull();

    await practice(c, "reverse-linked-list", solve("reverse-linked-list"));
    const me = await c.call("get", "/ratings/me");
    expect(me).toMatchObject({ ratedQuestions: 1, recent: [{ source: "PRACTICE_QUESTION", question: { slug: "reverse-linked-list" } }] });
    expect(me.rating).toBe(await ratingOf(c));

    const [row] = await rows(c);
    await c.call("get", "/ratings/breakdown", { path: `/ratings/breakdown?historyId=${row!.id}` });
    await other.call("get", "/ratings/breakdown", { path: `/ratings/breakdown?historyId=${row!.id}`, status: 404 });
    await c.call("get", "/ratings/breakdown", { path: "/ratings/breakdown?historyId=nope", status: 400 });
    expect((await other.call("get", "/ratings/me")).ratedQuestions).toBe(0);
    expect((await request(createApp(prisma, env)).get("/api/v1/ratings/me")).status).toBe(401);
    expect(JSON.stringify(me)).not.toMatch(/referenceSolution|isHidden|testCase|stdin/);
  }, 30_000);

  it("labels history written before the approved formula as legacy instead of claiming it", async () => {
    const c = await signIn();
    const session = await interview(c);
    const item = await session.active();
    await prisma.userRatingHistory.create({ data: { id: randomUUID(), userId: c.id, interviewQuestionId: item.id, ratingBefore: 1200, ratingAfter: 1212, delta: 12, policyVersion: "rating-v1.0", reasons: { correctness: 1, weights: { correctness: 0.4 } } } });
    const breakdown = await c.call("get", "/ratings/breakdown");
    expect(breakdown).toMatchObject({ formulaVersion: "legacy-pre-v1.0", performanceScore: null, factors: null });
    expect(breakdown.note).toMatch(/before the approved/);
    expect((await c.call("get", "/ratings/history")).items[0]).toMatchObject({ policyVersion: "legacy-pre-v1.0", source: "INTERVIEW_QUESTION", delta: 12 });
  }, 30_000);
});

describe("a database that has not had the 20261218000000 migration", () => {
  it("keeps rating interviews and reading history, and reports practice rating as pending", async () => {
    const columns = ["sourceType", "sourceKey", "questionSlug", "performanceScore"];
    const c = await signIn();
    for (const column of columns) await prisma.$executeRawUnsafe(`ALTER TABLE "UserRatingHistory" RENAME COLUMN "${column}" TO "${column}_away"`);
    try {
      // A fresh service has not cached the column check; the running app's service re-checks every minute.
      const session = await interview(c);
      const item = await session.active();
      await session.submit(item, solve(item.question.slug));
      expect(await ratingOf(c)).toBeGreaterThan(1200);
      const history = await c.call("get", "/ratings/history");
      expect(history.total).toBe(1);
      expect(history.items[0]).toMatchObject({ source: "INTERVIEW_QUESTION" });
      expect((await c.call("get", "/interviews/{id}", session.at(""))).questions[0]).toBeDefined();

      const outcome = await new RatingAndMasteryService(prisma).finalizePractice(c.id, "reverse-linked-list", null);
      expect(outcome).toEqual({ ratingUpdated: false, reason: "migration_pending" });
    } finally {
      for (const column of columns) await prisma.$executeRawUnsafe(`ALTER TABLE "UserRatingHistory" RENAME COLUMN "${column}_away" TO "${column}"`);
    }
  }, 40_000);
});
