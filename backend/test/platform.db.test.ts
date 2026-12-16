// Every endpoint added for the platform features, over HTTP against a real local PostgreSQL.
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { createPrismaClient } from "../src/config/database.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { bySlug, seedBank } from "./helpers/bank.js";
import { expectDocumented } from "./helpers/schema.js";

vi.mock("../src/modules/execution/onlinecompiler.provider.js", async (original) => {
  const { localProvider } = await import("./helpers/local-provider.js");
  return { ...(await original<object>()), OnlineCompilerProvider: class { run = localProvider.run; async verifySupportedLanguages() { return ["python"]; } } };
});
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
  EXECUTION_PROVIDER: "onlinecompiler", ONLINECOMPILER_API_KEY: "unused", RATE_LIMIT_MAX_REQUESTS: "100000"
});
const prisma = createPrismaClient(url);
beforeAll(() => seedBank(prisma), 120_000);
afterAll(() => prisma.$disconnect());

async function signIn(role: "CANDIDATE" | "ADMIN" = "CANDIDATE") {
  const user = await prisma.user.create({ data: { authSubject: `plat|${randomUUID()}`, name: "Tester", role } });
  const session = await new AuthService(prisma, env).createSession(user, {});
  const csrf = (await request(createApp(prisma, env)).get("/api/v1/auth/csrf")).body.data.csrfToken;
  const cookie = `access_token=${session.accessToken}; csrf_token=${csrf}`;
  const raw = (method: "get" | "post" | "patch" | "put" | "delete", path: string, body?: object) => {
    const test = request(createApp(prisma, env))[method](path).set("cookie", cookie).set("x-csrf-token", csrf);
    return body ? test.send(body) : test;
  };
  /** `template` is the documented path; the response is checked against its schema. */
  const call = async (method: "get" | "post" | "patch" | "put" | "delete", template: string, options: { path?: string; body?: object; status?: number } = {}) => {
    const response = await raw(method, `/api/v1${options.path ?? template}`, options.body);
    expect(response.status, `${method} ${options.path ?? template}: ${JSON.stringify(response.body)}`).toBe(options.status ?? 200);
    expectDocumented(method, template, response.status, response.body);
    return response.body.data;
  };
  return { user, call, raw };
}
type Client = Awaited<ReturnType<typeof signIn>>;
let a: Client, b: Client, admin: Client;
beforeAll(async () => { [a, b, admin] = [await signIn(), await signIn(), await signIn("ADMIN")]; });

const solve = (slug: string) => bySlug(slug).referenceSolution.python as string;
const wrong = (slug: string) => `def ${bySlug(slug).functionName}(*args):\n    return "wrong"`;
const practise = (who: Client, questionSlug: string, sourceCode: string, kind = "SUBMIT") =>
  who.call("post", "/practice/submissions", { body: { questionSlug, kind, language: "python", sourceCode } });
const hours = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString();

describe("health", () => {
  it("answers readiness in the shape the frontend reads", async () => {
    const ready = await request(createApp(prisma, env)).get("/health/ready");
    expect(ready.status).toBe(200);
    expect(ready.body).toMatchObject({ status: "ok", api: { status: "up" }, database: { status: "up" }, execution: { status: "reachable_unverified", provider: "onlinecompiler", verifiedAt: null } });
    expect(typeof ready.body.database.latencyMs).toBe("number");
    expect(ready.text).not.toMatch(/unused|postgres/);
  });
});

describe("account", () => {
  it("edits the profile and preferences without disturbing practice settings", async () => {
    expect((await a.call("patch", "/users/me", { body: { bio: "Backend developer" } })).bio).toBe("Backend developer");
    await a.call("put", "/practice/settings", { body: { difficulty: "EASY", sessionSize: 3 } });
    await a.call("patch", "/users/me/preferences", { body: { language: "javascript", weeklyGoal: 9 } });
    expect(await a.call("put", "/users/me/preferences", { body: { theme: "dark" } })).toEqual({ language: "python", theme: "dark", editorFontSize: 14, defaultDurationSec: 3600, weeklyGoal: 5, emailContestReminders: true, emailStreakReminders: true, emailAnnouncements: true });
    expect(await a.call("get", "/practice/settings")).toEqual({ difficulty: "EASY", sessionSize: 3 });
    await a.call("put", "/practice/settings", { body: { sessionSize: 99 }, status: 400 });
    expect((await a.call("delete", "/users/me/avatar")).avatarUrl).toBeNull();
  });

  it("keeps bookmarks and target companies", async () => {
    await a.call("post", "/questions/{slug}/bookmark", { path: "/questions/reverse-linked-list/bookmark", status: 201 });
    await a.call("post", "/questions/{slug}/bookmark", { path: "/questions/reverse-linked-list/bookmark", status: 201 });
    await a.call("post", "/questions/{slug}/bookmark", { path: "/questions/3sum/bookmark", status: 404 });
    expect((await a.call("get", "/users/me/bookmarks")).items.map((item: any) => item.slug)).toEqual(["reverse-linked-list"]);
    expect((await b.call("get", "/users/me/bookmarks")).total).toBe(0);
    await a.call("delete", "/questions/{slug}/bookmark", { path: "/questions/reverse-linked-list/bookmark" });
    expect((await a.call("get", "/users/me/bookmarks")).total).toBe(0);

    await a.call("put", "/users/me/companies", { body: { companies: ["nobody"] }, status: 422 });
    await a.call("put", "/users/me/companies", { body: { companies: ["fixture-co", "fixture-co"] } });
    expect(await a.call("get", "/users/me/companies")).toMatchObject([{ slug: "fixture-co", questionCount: 2 }]);
    expect(await b.call("get", "/users/me/companies")).toEqual([]);
  });

  it("exports your data without credentials and records a deletion request without deleting", async () => {
    const exported = await a.raw("get", "/api/v1/users/me/export");
    expect(exported.headers["content-disposition"]).toContain("attachment");
    expectDocumented("get", "/users/me/export", 200, exported.body);
    expect(exported.body.data.profile.id).toBe(a.user.id);
    expect(JSON.stringify(exported.body)).not.toMatch(/authSubject|tokenHash|plat\|/);
    const first = await a.call("delete", "/users/me/data", { status: 202 });
    expect((await a.call("delete", "/users/me/data", { status: 202 })).requestedAt).toBe(first.requestedAt);
    expect(await prisma.user.count({ where: { id: a.user.id } })).toBe(1);
  });
});

describe("catalog and knowledge graph", () => {
  it("serves topics, patterns and a graph made only of stored relations", async () => {
    const [topic] = await a.call("get", "/topics");
    expect(topic.count).toBe(20);
    await a.call("get", "/topics/{slug}", { path: `/topics/${topic.slug}` });
    expect(await a.call("get", "/topics/{slug}/subtopics", { path: `/topics/${topic.slug}/subtopics` })).toHaveLength(topic.subtopics.length);
    expect((await a.call("get", "/topics/{slug}/questions", { path: `/topics/${topic.slug}/questions?limit=5` })).items).toHaveLength(5);
    await a.call("get", "/topics/{slug}", { path: "/topics/none", status: 404 });
    const [pattern] = await a.call("get", "/patterns");
    expect((await a.call("get", "/patterns/{slug}", { path: `/patterns/${pattern.slug}` })).count).toBe(pattern.count);
    expect((await a.call("get", "/patterns/{slug}/questions", { path: `/patterns/${pattern.slug}/questions` })).total).toBe(pattern.count);
    await a.call("get", "/patterns/{slug}", { path: "/patterns/none", status: 404 });

    const graph = await a.call("get", "/knowledge-graph");
    expect(new Set(graph.edges.map((edge: any) => edge.type))).toEqual(new Set(["CONTAINS", "USES_PATTERN"]));
    expect(graph.nodes.filter((node: any) => node.type === "question")).toHaveLength(20);
    expect((await a.call("get", "/knowledge-graph", { path: "/knowledge-graph?questions=false" })).nodes.some((node: any) => node.type === "question")).toBe(false);
    const node = await a.call("get", "/knowledge-graph/nodes/{id}", { path: `/knowledge-graph/nodes/pattern:${pattern.slug}` });
    expect(node.type).toBe("pattern");
    const near = await a.call("get", "/knowledge-graph/nodes/{id}/neighbors", { path: `/knowledge-graph/nodes/pattern:${pattern.slug}/neighbors` });
    expect(near.neighbors.length).toBeGreaterThan(0);
    await a.call("get", "/knowledge-graph/nodes/{id}", { path: "/knowledge-graph/nodes/pattern:none", status: 404 });
  });

  it("overlays your progress and plans a path from it", async () => {
    const c = await signIn();
    const fresh = await c.call("get", "/knowledge-graph/path");
    expect(fresh.steps.every((step: any) => step.status === "new")).toBe(true);
    const slug = fresh.steps[0].nextQuestions[0].slug;
    await practise(c, slug, wrong(slug));
    const user = await c.call("get", "/knowledge-graph/user");
    expect(user.nodes.find((node: any) => node.id === `question:${slug}`)).toMatchObject({ practised: true, solved: false });
    expect(user.edges.some((edge: any) => edge.type === "PRACTICED_BY" && edge.from === `question:${slug}`)).toBe(true);
    const path = await c.call("get", "/knowledge-graph/path");
    expect(path.steps[0]).toMatchObject({ status: "weak", evidence: "0 of 1 attempted questions solved" });
    await c.call("get", "/questions/{slug}/similar", { path: `/questions/${slug}/similar` });
  });
});

describe("question filters", () => {
  it("filters by your own progress, and only for signed-in users", async () => {
    const c = await signIn();
    expect((await request(createApp(prisma, env)).get("/api/v1/questions?status=solved")).status).toBe(401);
    expect(await c.call("get", "/questions", { path: "/questions?status=solved" })).toHaveLength(0);
    await practise(c, "reverse-linked-list", solve("reverse-linked-list"));
    await practise(c, "middle-of-the-linked-list", wrong("middle-of-the-linked-list"));
    expect((await c.call("get", "/questions", { path: "/questions?status=solved" })).map((q: any) => q.slug)).toEqual(["reverse-linked-list"]);
    expect((await c.call("get", "/questions", { path: "/questions?status=attempted" })).map((q: any) => q.slug)).toEqual(["middle-of-the-linked-list"]);
    expect(await c.call("get", "/questions", { path: "/questions?status=unsolved&limit=100" })).toHaveLength(18);
    const filters = await c.call("get", "/questions/metadata");
    expect(filters.statuses).toEqual(["solved", "attempted", "unsolved"]);
    expect(filters.patterns.length).toBeGreaterThan(0);
  });
});

describe("practice extras, intelligence and analytics", () => {
  let c: Client;
  beforeAll(async () => {
    c = await signIn();
    for (const slug of ["reverse-linked-list", "middle-of-the-linked-list"]) await practise(c, slug, solve(slug));
    await practise(c, "reverse-linked-list", wrong("reverse-linked-list"));
  });

  it("summarises, abandons and revises", async () => {
    const session = await c.call("post", "/practice/sessions", { body: { difficulty: "EASY" }, status: 201 });
    await c.call("post", "/practice/submissions", { body: { questionSlug: "reverse-linked-list", sessionId: session.id, kind: "SUBMIT", language: "python", sourceCode: solve("reverse-linked-list") } });
    await c.call("post", "/practice/submissions", { body: { questionSlug: "reverse-linked-list", sessionId: session.id, kind: "RUN", language: "python", sourceCode: wrong("reverse-linked-list") } });
    expect(await c.call("get", "/practice/sessions/{id}/summary", { path: `/practice/sessions/${session.id}/summary` })).toMatchObject({ runs: 1, officialSubmissions: 1, accepted: 1, questions: [{ questionSlug: "reverse-linked-list", solved: true }] });
    expect((await c.call("post", "/practice/sessions/{id}/abandon", { path: `/practice/sessions/${session.id}/abandon` })).status).toBe("ABANDONED");
    await b.call("get", "/practice/sessions/{id}/summary", { path: `/practice/sessions/${session.id}/summary`, status: 404 });

    const queue = await c.call("get", "/practice/revision");
    expect(queue.due).toEqual([]);
    expect(queue.upcoming).toHaveLength(2);
    await prisma.practiceSubmission.updateMany({ where: { userId: c.user.id, questionSlug: "middle-of-the-linked-list" }, data: { createdAt: new Date(Date.now() - 10 * 86_400_000) } });
    const due = (await c.call("get", "/practice/revision")).due;
    expect(due.map((item: any) => item.slug)).toEqual(["middle-of-the-linked-list"]);
    expect(due[0].overdueDays).toBe(7);
    await c.call("post", "/practice/revision/{questionId}", { path: "/practice/revision/middle-of-the-linked-list", status: 201 });
    expect((await c.call("get", "/practice/revision")).due).toEqual([]);
    await c.call("post", "/practice/revision/{questionId}", { path: "/practice/revision/palindrome-linked-list", status: 409 });
  });

  it("reports skill signals with their evidence and confidence", async () => {
    const dna = await c.call("get", "/intelligence/skill-dna");
    const signal = (key: string) => dna.signals.find((item: any) => item.key === key);
    expect(signal("correctness")).toMatchObject({ status: "measured", n: 4, value: 0.75 });
    expect(signal("correctness").confidence).toBeCloseTo(4 / 7, 2);
    expect(signal("attemptsToSolve")).toMatchObject({ n: 2, value: 1 });
    expect(signal("retention")).toMatchObject({ n: 2, value: 0.5 });
    expect(signal("pressure")).toMatchObject({ status: "insufficient", value: null });
    expect(signal("hintDependency")).toMatchObject({ status: "not_measured" });
    expect((await c.call("get", "/intelligence/profile")).questionsSolved).toBe(2);
    for (const level of ["topics", "patterns"]) expect((await c.call("get", `/intelligence/${level}` as never)).items.length).toBeGreaterThan(0);
    await c.call("get", "/intelligence/strengths");
    expect((await c.call("get", "/intelligence/weaknesses")).items).toEqual([]);
    // One submission was backdated ten days by the revision test, so it falls in an earlier week.
    const weeks = (await c.call("get", "/intelligence/trends")).weeks;
    expect(weeks.at(-1)).toMatchObject({ submissions: 3, accepted: 2 });
    expect(weeks.reduce((sum: number, week: any) => sum + week.submissions, 0)).toBe(4);
    await c.call("get", "/intelligence/insights");
    expect((await a.call("get", "/intelligence/skill-dna")).signals.find((item: any) => item.key === "correctness").status).toBe("insufficient");
  });

  it("measures consistency and time", async () => {
    const consistency = await c.call("get", "/analytics/consistency");
    expect(consistency).toMatchObject({ activeDays: 2, possibleDays: 56 });
    const time = await c.call("get", "/analytics/time");
    expect(time).toMatchObject({ questions: 0, averageTimeSec: null });
  });
});

describe("interview extras, notifications, stress, reports, focus", () => {
  it("hides unreached questions and runs a timed stress interview to a report", async () => {
    const c = await signIn();
    const created = await c.call("post", "/interviews", { body: { mode: "STRESS", durationSec: 600 }, status: 201 });
    const base = (suffix: string) => ({ path: `/interviews/${created.id}${suffix}` });
    expect(created.questions.every((q: any) => !("question" in q))).toBe(true);
    const listed = await c.call("get", "/interviews/{id}/questions", base("/questions"));
    await c.call("get", "/interviews/{id}/questions/{questionId}", { path: `/interviews/${created.id}/questions/${listed[0].id}`, status: 403 });
    await c.call("get", "/interviews/{id}/questions/{questionId}", { path: `/interviews/${created.id}/questions/${randomUUID()}`, status: 404 });
    expect((await c.call("get", "/interviews/{id}/timer", base("/timer"))).remainingSec).toBeNull();

    await c.call("post", "/interviews/{id}/monitoring/acknowledge", { ...base("/monitoring/acknowledge"), body: { disclosureVersion: "monitoring-disclosure-v1.0", acknowledged: true } });
    await c.call("post", "/interviews/{id}/start", base("/start"));
    const shown = await c.call("get", "/interviews/{id}/questions", base("/questions"));
    // A stress interview serves one question at a time: only the one being worked on exists until it is finished.
    expect(shown.map((q: any) => "question" in q)).toEqual([true]);
    // `expected` appears only on visible samples (inside visibleTests); the solution and the stored test records never do.
    expect(JSON.stringify(shown)).not.toMatch(/referenceSolution|expectedOutput|isHidden|testCases/);
    await c.call("get", "/interviews/{id}/questions/{questionId}", { path: `/interviews/${created.id}/questions/${shown[0].id}` });
    const timer = await c.call("get", "/interviews/{id}/timer", base("/timer"));
    expect(timer.remainingSec).toBeGreaterThan(590);
    expect(timer.elapsedSec + timer.remainingSec).toBe(600);

    const slug = shown[0].question.slug;
    const body = (sourceCode: string) => ({ interviewQuestionId: shown[0].id, kind: "SUBMIT", language: "python", sourceCode });
    await c.call("post", "/submissions", { body: body(wrong(slug)) });
    await c.call("post", "/submissions", { body: body(solve(slug)) });
    await c.call("post", "/interviews/{id}/complete", base("/complete"));

    expect((await c.call("get", "/notifications")).items.map((n: any) => n.type).sort()).toEqual(["INTERVIEW_COMPLETED", "RATING_CHANGED"]);
    expect((await c.call("get", "/notifications/unread-count")).unread).toBe(2);
    const [first] = (await c.call("get", "/notifications", { path: "/notifications?unread=true&limit=1" })).items;
    expect((await c.call("patch", "/notifications/{id}/read", { path: `/notifications/${first.id}/read` })).read).toBe(true);
    await b.call("patch", "/notifications/{id}/read", { path: `/notifications/${first.id}/read`, status: 404 });
    await b.call("delete", "/notifications/{id}", { path: `/notifications/${first.id}`, status: 404 });
    expect((await c.call("post", "/notifications/read-all")).updated).toBe(1);
    await c.call("delete", "/notifications/{id}", { path: `/notifications/${first.id}` });
    expect((await c.call("get", "/notifications")).total).toBe(1);
    expect((await c.call("get", "/activity")).items.map((item: any) => item.type)).toContain("INTERVIEW_COMPLETED");
    await c.call("get", "/users/me/activity");

    const stress = await c.call("get", "/stress/analytics");
    expect(stress.sessions).toBe(1);
    expect(stress.averages.recoveryScore).toEqual({ mean: 100, sessions: 1 });
    expect(await c.call("get", "/analytics/pressure")).toEqual(stress);
    expect((await c.call("get", "/stress/config")).metrics.map((m: any) => m.key)).toContain("clutchScore");
    expect((await b.call("get", "/stress/analytics")).sessions).toBe(0);

    const csv = await c.raw("post", `/api/v1/reports/${created.id}/export`, { format: "csv" });
    expect(csv.status).toBe(200);
    expect(csv.text.split("\n")[0]).toBe('"position","slug","title","difficulty","status","attempts","timeSpentSec","finalVerdict"');
    // The header, the solved question, the question started after it, and the closing newline.
    expect(csv.text.split("\n").length).toBe(4);
    expect((await c.call("post", "/reports/{interviewId}/export", { path: `/reports/${created.id}/export`, body: {} })).interviewId).toBe(created.id);
    await b.call("post", "/reports/{interviewId}/export", { path: `/reports/${created.id}/export`, body: {}, status: 404 });
    expect((await c.call("get", "/analytics/time")).questions).toBe(2); // the solved question and the one started after it; no pending ones
  }, 30_000);

  it("runs one focus session at a time and totals the completed ones", async () => {
    const c = await signIn();
    const session = await c.call("post", "/focus/sessions", { body: { plannedSec: 1500, label: "Arrays", questionSlug: "reverse-linked-list" }, status: 201 });
    await c.call("post", "/focus/sessions", { body: { plannedSec: 600 }, status: 409 });
    await c.call("post", "/focus/sessions", { body: { plannedSec: 5 }, status: 400 });
    await prisma.focusSession.update({ where: { id: session.id }, data: { startedAt: new Date(Date.now() - 600_000) } });
    const done = await c.call("post", "/focus/sessions/{id}/complete", { path: `/focus/sessions/${session.id}/complete` });
    expect(done).toMatchObject({ status: "COMPLETED", elapsedSec: 600 });
    await c.call("post", "/focus/sessions/{id}/abandon", { path: `/focus/sessions/${session.id}/abandon`, status: 409 });
    const second = await c.call("post", "/focus/sessions", { body: { plannedSec: 600 }, status: 201 });
    await c.call("post", "/focus/sessions/{id}/abandon", { path: `/focus/sessions/${second.id}/abandon` });
    await c.call("get", "/focus/sessions/{id}", { path: `/focus/sessions/${session.id}` });
    await b.call("get", "/focus/sessions/{id}", { path: `/focus/sessions/${session.id}`, status: 404 });
    expect((await c.call("get", "/focus/sessions", { path: "/focus/sessions?status=COMPLETED" })).total).toBe(1);
    expect(await c.call("get", "/focus/analytics")).toMatchObject({ completed: 1, abandoned: 1, completionRate: 0.5, focusedSec: 600, averageSessionSec: 600 });
  });
});

describe("contests", () => {
  let contest: any, upcoming: any;
  const problems = [{ questionSlug: "reverse-linked-list", points: 100 }, { questionSlug: "middle-of-the-linked-list", points: 200 }];
  const draft = (slug: string, startsAt: string, endsAt: string) => ({ slug, title: slug, description: "Fixture", companySlug: "fixture-co", startsAt, endsAt, durationSec: 1800, problems });

  it("lets only administrators create contests, and only valid ones", async () => {
    await a.call("post", "/contests", { body: draft("denied", hours(-1), hours(1)), status: 403 });
    await admin.call("post", "/contests", { body: { ...draft("bad-window", hours(1), hours(-1)) }, status: 422 });
    await admin.call("post", "/contests", { body: { ...draft("bad-question", hours(-1), hours(1)), problems: [{ questionSlug: "3sum" }] }, status: 422 });
    await admin.call("post", "/contests", { body: { ...draft("too-long", hours(-1), hours(1)), durationSec: 28_800 }, status: 422 });
    contest = await admin.call("post", "/contests", { body: draft("fixture-open", hours(-1), hours(2)), status: 201 });
    upcoming = await admin.call("post", "/contests", { body: draft("fixture-later", hours(3), hours(5)), status: 201 });
    await admin.call("post", "/contests", { body: draft("fixture-open", hours(-1), hours(2)), status: 409 });
    expect((await a.call("get", "/contests")).total).toBe(0);
    await a.call("get", "/contests/{id}", { path: `/contests/${contest.id}`, status: 404 });
    for (const created of [contest, upcoming]) await admin.call("post", "/contests/{id}/publish", { path: `/contests/${created.id}/publish` });
    await admin.call("post", "/contests/{id}/publish", { path: `/contests/${contest.id}/publish`, status: 409 });
    await a.call("post", "/contests/{id}/publish", { path: `/contests/${upcoming.id}/publish`, status: 403 });
  });

  it("lists contests by phase", async () => {
    expect((await a.call("get", "/contests/active")).items.map((item: any) => item.slug)).toEqual(["fixture-open"]);
    expect((await a.call("get", "/contests/upcoming")).items.map((item: any) => item.slug)).toEqual(["fixture-later"]);
    expect((await a.call("get", "/contests", { path: "/contests?company=fixture-co&phase=ended" })).total).toBe(0);
    expect((await a.call("get", "/contests/{id}", { path: "/contests/fixture-open" })).phase).toBe("active");
  });

  it("runs a participant from registration to a ranked result", async () => {
    const path = (suffix: string) => ({ path: `/contests/${contest.id}${suffix}` });
    await a.call("post", "/contests/{id}/start", { ...path("/start"), status: 409 });
    await a.call("get", "/contests/{id}/problems", { ...path("/problems"), status: 403 });
    await a.call("post", "/contests/{id}/register", { ...path("/register"), status: 201 });
    await a.call("post", "/contests/{id}/submit", { ...path("/submit"), body: { questionSlug: problems[0]!.questionSlug, language: "python", sourceCode: "x" }, status: 409 });
    const attempt = await a.call("post", "/contests/{id}/start", { ...path("/start"), status: 201 });
    expect(attempt.remainingSec).toBeLessThanOrEqual(1800);
    expect((await a.call("post", "/contests/{id}/start", path("/start"))).startedAt).toBe(attempt.startedAt);
    await a.call("post", "/contests/{id}/register", { ...path("/register"), status: 409 });
    await a.call("delete", "/contests/{id}/register", { ...path("/register"), status: 409 });

    const shown = await a.call("get", "/contests/{id}/problems", path("/problems"));
    expect(shown.map((item: any) => item.points)).toEqual([100, 200]);
    // `expected` appears only on visible samples (inside visibleTests); the solution and the stored test records never do.
    expect(JSON.stringify(shown)).not.toMatch(/referenceSolution|expectedOutput|isHidden|testCases/);
    const send = (questionSlug: string, sourceCode: string, extra: object = {}, status = 200) =>
      a.call("post", "/contests/{id}/submit", { ...path("/submit"), body: { questionSlug, language: "python", sourceCode, ...extra }, status });
    expect(await send("reverse-linked-list", wrong("reverse-linked-list"))).toMatchObject({ verdict: "WRONG_ANSWER", passedTests: 0 });
    const accepted = await send("reverse-linked-list", solve("reverse-linked-list"), { idempotencyKey: "k" });
    expect(accepted).toMatchObject({ verdict: "ACCEPTED", passedTests: 8, totalTests: 8 });
    expect((await send("reverse-linked-list", solve("reverse-linked-list"), { idempotencyKey: "k" })).id).toBe(accepted.id);
    await send("reverse-linked-list", "other", { idempotencyKey: "k" }, 409);
    await send("3sum", "x", {}, 404);
    await a.call("get", "/contests/{id}/result", { ...path("/result"), status: 409 });
    expect(await a.call("get", "/contests/{id}/attempt", path("/attempt"))).toMatchObject({ submissions: 2, problems: [{ position: 1, solved: true, wrongAttempts: 1 }, { position: 2, solved: false }] });

    // A second participant solves the harder problem and ranks first.
    await b.call("post", "/contests/{id}/register", { ...path("/register"), status: 201 });
    await b.call("post", "/contests/{id}/start", { ...path("/start"), status: 201 });
    await b.call("post", "/contests/{id}/submit", { ...path("/submit"), body: { questionSlug: "middle-of-the-linked-list", language: "python", sourceCode: solve("middle-of-the-linked-list") } });
    await a.call("post", "/contests/{id}/finish", path("/finish"));
    await a.call("post", "/contests/{id}/submit", { ...path("/submit"), body: { questionSlug: "reverse-linked-list", language: "python", sourceCode: solve("reverse-linked-list") }, status: 409 });

    const board = await a.call("get", "/contests/{id}/leaderboard", path("/leaderboard"));
    expect(board.items.map((row: any) => [row.rank, row.score, row.isYou])).toEqual([[1, 200, false], [2, 100, true]]);
    // Rows carry the id so a name can open that person's profile; the profile itself only exists for people listed on the leaderboard.
    expect(board.items.every((row: any) => typeof row.userId === "string")).toBe(true);
    expect(JSON.stringify(board)).not.toMatch(/email|authSubject/i);
    const result = await a.call("get", "/contests/{id}/result", path("/result"));
    expect(result).toMatchObject({ rank: 2, participants: 2, score: 100, penaltyMin: 5, rating: { status: expect.stringMatching(/^(PENDING|RATED|NOT_RATED)$/) } }); // the contest only closed a moment ago in this test
    expect(await a.call("get", "/ratings/current")).toMatchObject({ ratedQuestions: 0 });

    // The attempt clock is the server's.
    await prisma.contestAttempt.update({ where: { contestId_userId: { contestId: contest.id, userId: b.user.id } }, data: { endsAt: new Date(Date.now() - 1000) } });
    await b.call("post", "/contests/{id}/submit", { ...path("/submit"), body: { questionSlug: "reverse-linked-list", language: "python", sourceCode: solve("reverse-linked-list") }, status: 409 });
    expect((await b.call("get", "/contests/{id}/attempt", path("/attempt"))).status).toBe("EXPIRED");

    const mine = await a.call("get", "/users/me/contests");
    expect(mine.items[0]).toMatchObject({ contest: { slug: "fixture-open" }, result: { rank: 2, participants: 2 } });
    expect(await a.call("get", "/companies/{slug}", { path: "/companies/fixture-co" })).toMatchObject({ questionCount: 2 });
  }, 30_000);

  it("registers for an upcoming contest and cancels, but cannot see its problems", async () => {
    await a.call("post", "/contests/{id}/register", { path: `/contests/${upcoming.id}/register`, status: 201 });
    await a.call("get", "/contests/{id}/problems", { path: `/contests/${upcoming.id}/problems`, status: 403 });
    await a.call("post", "/contests/{id}/start", { path: `/contests/${upcoming.id}/start`, status: 409 });
    await a.call("delete", "/contests/{id}/register", { path: `/contests/${upcoming.id}/register` });
  });
});

describe("before the migration is applied", () => {
  it("answers 503 for the new features and keeps everything older working", async () => {
    const tables = ["Notification", "FocusSession", "Contest", "Bookmark", "UserCompany", "PracticeRevision", "ContestRegistration"];
    const c = await signIn();
    for (const table of tables) await prisma.$executeRawUnsafe(`ALTER TABLE "${table}" RENAME TO "${table}_away"`);
    try {
      for (const path of ["/notifications", "/notifications/unread-count", "/focus/sessions", "/focus/analytics", "/contests", "/users/me/bookmarks", "/users/me/companies", "/users/me/contests"]) {
        const response = await c.raw("get", `/api/v1${path}`);
        expect([response.status, response.body.error.code], path).toEqual([503, "FEATURE_UNAVAILABLE"]);
      }
      await c.call("get", "/analytics/dashboard");
      await c.call("get", "/activity");
      await c.call("get", "/intelligence/skill-dna");
      await c.call("get", "/practice/revision");
      // A state change still succeeds when its notification cannot be stored.
      const interview = await c.call("post", "/interviews", { body: { mode: "ADAPTIVE" }, status: 201 });
      await c.call("post", "/interviews/{id}/start", { path: `/interviews/${interview.id}/start` });
      await c.call("post", "/interviews/{id}/complete", { path: `/interviews/${interview.id}/complete` });
    } finally {
      for (const table of tables) await prisma.$executeRawUnsafe(`ALTER TABLE "${table}_away" RENAME TO "${table}"`);
    }
  }, 30_000);
});
