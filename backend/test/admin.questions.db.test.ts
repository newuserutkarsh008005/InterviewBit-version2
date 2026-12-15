// Question and company management over HTTP with real authentication and PostgreSQL. Validation runs the reference solutions through the
// real judge with the local Python and Node runtimes standing in for OnlineCompiler.
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { recordImport } from "../src/modules/admin/imports.js";
import { hasRuntimes, localProvider } from "./helpers/local-provider.js";
import { bank, bySlug, testsOf, seedBank } from "./helpers/bank.js";
import { isolatedDatabase } from "./helpers/isolated.js";

vi.mock("../src/modules/execution/onlinecompiler.provider.js", async () => {
  const { localProvider } = await import("./helpers/local-provider.js");
  return { OnlineCompilerProviderError: class extends Error { constructor(public code: string, message: string) { super(message); } }, OnlineCompilerProvider: class { run = (input: never) => (globalThis as { __fail?: boolean }).__fail ? Promise.reject(new Error("runner down")) : localProvider.run(input); } };
});

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
let iso: Awaited<ReturnType<typeof isolatedDatabase>>;
let env: ReturnType<typeof loadEnvironment>;
const app = () => createApp(iso.prisma, env);
async function signIn(role: "ADMIN" | "CANDIDATE" = "CANDIDATE") {
  const user = await iso.prisma.user.create({ data: { authSubject: `q|${randomUUID()}`, role, email: `${randomUUID().slice(0, 8)}@example.test` } });
  const session = await new AuthService(iso.prisma, env).createSession(user, {});
  const csrf = (await request(app()).get("/api/v1/auth/csrf")).body.data.csrfToken;
  const cookie = `access_token=${session.accessToken}; csrf_token=${csrf}`;
  return { user, get: (p: string) => request(app()).get(`/api/v1${p}`).set("cookie", cookie), send: (m: "post" | "put" | "patch" | "delete", p: string, b: object = {}) => request(app())[m](`/api/v1${p}`).set("cookie", cookie).set("x-csrf-token", csrf).send(b) };
}
let admin: Awaited<ReturnType<typeof signIn>>;
const audits = (where: object = {}) => iso.prisma.adminAuditLog.count({ where });
const run = describe.runIf(hasRuntimes);
/** A question from the bank that has a python reference solution, copied under a fresh slug and left as a draft. */
async function draftCopy() {
  const source = bank.find((r) => r.referenceSolution?.python && r.testCases?.length >= 3)!;
  const base = await iso.prisma.question.findUniqueOrThrow({ where: { slug: source.slug }, include: { testCases: true } });
  const { id, testCases, ...data } = base as never as { id: string; testCases: Array<Record<string, unknown>>; [k: string]: unknown };
  const slug = `copy-${randomUUID().slice(0, 8)}`;
  await iso.prisma.question.create({ data: { ...(data as object), slug, status: "DRAFT", referenceSolution: { python: source.referenceSolution.python }, testCases: { create: testCases.map(({ id: _i, questionId: _q, ...t }) => t as never) } } as never });
  return slug;
}

beforeAll(async () => {
  iso = await isolatedDatabase(url);
  env = loadEnvironment({ NODE_ENV: "test", DATABASE_URL: iso.url, JWT_ACCESS_SECRET: "a", CSRF_SECRET: "c", COOKIE_SECURE: "false", LOG_LEVEL: "silent", RATE_LIMIT_MAX_REQUESTS: "100000", EXECUTION_PROVIDER: "onlinecompiler", ONLINECOMPILER_API_KEY: "k" });
  await seedBank(iso.prisma);
  admin = await signIn("ADMIN");
}, 180_000);
afterAll(() => iso.drop());

describe("access", () => {
  it("turns away the signed-out and candidates from every route and shows no hidden tests", async () => {
    const candidate = await signIn("CANDIDATE");
    const slug = bank[0].slug; const before = await audits();
    const routes: Array<["get" | "post" | "put" | "patch", string]> = [["get", "/admin/questions"], ["get", `/admin/questions/${slug}`], ["patch", `/admin/questions/${slug}`], ["put", `/admin/questions/${slug}/tests`], ["put", `/admin/questions/${slug}/reference`],
      ["post", `/admin/questions/${slug}/validate`], ["post", `/admin/questions/${slug}/publish`], ["post", `/admin/questions/${slug}/unpublish`], ["post", `/admin/questions/${slug}/archive`], ["get", "/admin/companies"], ["get", "/admin/companies/x"], ["patch", "/admin/companies/x"], ["get", "/admin/imports"]];
    for (const [method, path] of routes) {
      expect((await request(app())[method](`/api/v1${path}`).send({})).status, `${method} ${path}`).toBe(401);
      const res = method === "get" ? await candidate.get(path) : await candidate.send(method as "post", path, {});
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain("referenceSolution");
    }
    expect(await audits()).toBe(before);
  });
});

describe("reading", () => {
  it("lists with filters, and shows hidden tests and the reference solution to administrators only", async () => {
    const list = (await admin.get("/admin/questions?limit=5&difficulty=EASY")).body.data;
    expect(list.items.length).toBeGreaterThan(0); expect(list.items.every((i: { difficulty: string }) => i.difficulty === "EASY")).toBe(true);
    expect(list.items[0]).toHaveProperty("validation");
    const slug = bank.find((r) => r.referenceSolution?.python)!.slug;
    const detail = (await admin.get(`/admin/questions/${slug}`)).body.data;
    expect(detail.testCases.some((t: { hidden: boolean }) => t.hidden)).toBe(true);
    expect(typeof detail.referenceSolution).toBe("string"); expect(detail.referenceSolutions.python).toBeTruthy();
    expect((await admin.get("/admin/questions/nope")).status).toBe(404);
    expect((await admin.get("/admin/questions?status=bogus")).status).toBe(400);
    const publicCopy = (await request(app()).get(`/api/v1/questions/${slug}`)).body;
    expect(JSON.stringify(publicCopy)).not.toContain("referenceSolution");
  });
});

describe("editing", () => {
  it("edits whitelisted fields with one audit row, and refuses anything else", async () => {
    const slug = await draftCopy(); const before = await audits();
    const res = await admin.send("patch", `/admin/questions/${slug}`, { title: "A better title", difficulty: "HARD", constraints: ["1 <= n <= 10"] });
    expect(res.status, JSON.stringify(res.body)).toBe(200); expect(res.body.data).toMatchObject({ title: "A better title", difficulty: "HARD" });
    expect(await audits()).toBe(before + 1);
    expect((await iso.prisma.question.findUniqueOrThrow({ where: { slug } })).constraints).toBe(JSON.stringify(["1 <= n <= 10"]));
    for (const bad of [{ status: "PUBLISHED" }, { slug: "x" }, { referenceSolution: {} }, {}, { rating: 5 }, { title: "" }]) expect((await admin.send("patch", `/admin/questions/${slug}`, bad)).status, JSON.stringify(bad)).toBe(400);
    expect(await audits()).toBe(before + 1);
  });

  it("keeps the audit trail free of hidden test contents and reference code", async () => {
    const slug = await draftCopy();
    await admin.send("put", `/admin/questions/${slug}/tests`, { tests: [{ args: [[1, 2, 3]], expected: 6, isHidden: true }], reason: "Reduced for the test" });
    await admin.send("put", `/admin/questions/${slug}/reference`, { solutions: { python: "def secret_marker_function(): pass" }, reason: "Replaced for the test" });
    const rows = await iso.prisma.adminAuditLog.findMany({ where: { targetId: slug } });
    expect(rows.length).toBe(2); expect(JSON.stringify(rows)).not.toMatch(/secret_marker_function|\[1,2,3\]/);
  });
});

run("validation and publishing", () => {
  it("requires a passing validation before publish, and a stale one is not enough", async () => {
    const slug = await draftCopy(); const before = await audits();
    let res = await admin.send("post", `/admin/questions/${slug}/publish`);
    expect(res.status).toBe(409); expect(res.body.error.code).toBe("VALIDATION_REQUIRED"); expect(res.body.error.details.validation).toBe("never");
    expect(await audits()).toBe(before);
    res = await admin.send("post", `/admin/questions/${slug}/validate`);
    expect(res.status, JSON.stringify(res.body)).toBe(200); expect(res.body.data.ok).toBe(true); expect(res.body.data.passed).toBe(true); expect(res.body.data.results[0]).toMatchObject({ language: "python", verdict: "Accepted", failing: [] });
    expect(res.body.data.languages[0].results.every((r: { passed: boolean; testId: string }) => r.passed && r.testId)).toBe(true);
    expect((await admin.get(`/admin/questions/${slug}`)).body.data.validation).toBe("passed");
    // changing a test makes the result stale
    const tests = (await admin.get(`/admin/questions/${slug}`)).body.data.testCases.map(({ input, expected, hidden, category }: never) => ({ args: input, expected, isHidden: hidden, category }));
    expect((await admin.send("put", `/admin/questions/${slug}/tests`, { tests: tests.slice(0, tests.length - 1), reason: "Dropped one test" })).status).toBe(200);
    res = await admin.send("post", `/admin/questions/${slug}/publish`);
    expect(res.status).toBe(409); expect(res.body.error.details.validation).toBe("stale");
    expect((await admin.send("post", `/admin/questions/${slug}/validate`)).body.data.ok).toBe(true);
    res = await admin.send("post", `/admin/questions/${slug}/publish`);
    expect(res.status, JSON.stringify(res.body)).toBe(200); expect(res.body.data.status).toBe("ACTIVE");
    expect(await audits({ targetId: slug, action: "question.publish" })).toBe(1);
  });

  it("records a failing validation and never publishes on it", async () => {
    const slug = await draftCopy();
    expect((await admin.send("put", `/admin/questions/${slug}/reference`, { solutions: { python: "def anything(*a):\n    return 'wrong'" }, reason: "Deliberately wrong" })).status).toBe(200);
    const res = await admin.send("post", `/admin/questions/${slug}/validate`);
    expect(res.body.data.ok).toBe(false); expect(res.body.data.results[0].failing.length).toBeGreaterThan(0);
    const publish = await admin.send("post", `/admin/questions/${slug}/publish`);
    expect(publish.status).toBe(409); expect(publish.body.error.details.validation).toBe("failed");
    expect((await iso.prisma.question.findUniqueOrThrow({ where: { slug } })).status).toBe("DRAFT");
  });

  it("records nothing when the code runner fails, and refuses without a reference solution", async () => {
    const slug = await draftCopy(); const before = await audits();
    (globalThis as { __fail?: boolean }).__fail = true;
    try { expect((await admin.send("post", `/admin/questions/${slug}/validate`)).status).toBeGreaterThanOrEqual(500); } finally { (globalThis as { __fail?: boolean }).__fail = false; }
    expect(await audits()).toBe(before); expect(await iso.prisma.questionValidation.count({ where: { question: { slug } } })).toBe(0);
    await iso.prisma.question.update({ where: { slug }, data: { referenceSolution: {} } });
    expect((await admin.send("post", `/admin/questions/${slug}/validate`)).body.error.code).toBe("NO_REFERENCE_SOLUTION");
  });
});

describe("live contest protection", () => {
  async function inContest(ended = false) {
    const slug = await draftCopy();
    await iso.prisma.question.update({ where: { slug }, data: { status: "PUBLISHED" } });
    const contest = await iso.prisma.contest.create({ data: { slug: `lc-${randomUUID().slice(0, 8)}`, title: "Live", description: "", startsAt: new Date(Date.now() + (ended ? -7200_000 : 3600_000)), endsAt: new Date(Date.now() + (ended ? -3600_000 : 7200_000)), durationSec: 600, status: "PUBLISHED", problems: { create: [{ position: 1, questionSlug: slug, points: 100 }] } } });
    return { slug, contest };
  }
  it("blocks test changes, unpublishing and archiving while a contest that has not ended uses the question", async () => {
    const { slug, contest } = await inContest(); const before = await audits();
    const tests = [{ args: [[1]], expected: 1, isHidden: true }];
    for (const [method, path, body] of [["put", `/admin/questions/${slug}/tests`, { tests, reason: "Trying to change" }], ["post", `/admin/questions/${slug}/unpublish`, { reason: "Trying to hide it" }], ["post", `/admin/questions/${slug}/archive`, { reason: "Trying to retire it" }]] as const) {
      const res = await admin.send(method, path, body);
      expect(res.status, path).toBe(409); expect(res.body.error.code).toBe("QUESTION_IN_USE"); expect(res.body.error.details.contests[0].slug).toBe(contest.slug);
    }
    expect(await audits()).toBe(before);
    expect(await iso.prisma.questionTestCase.count({ where: { question: { slug } } })).toBeGreaterThan(1);
    expect((await iso.prisma.question.findUniqueOrThrow({ where: { slug } })).status).toBe("PUBLISHED");
    // metadata edits stay possible
    expect((await admin.send("patch", `/admin/questions/${slug}`, { interviewerIntent: "Updated intent" })).status).toBe(200);
  });
  it("allows the change once the contest is cancelled or has ended", async () => {
    const live = await inContest();
    await admin.send("post", `/admin/contests/${live.contest.id}/cancel`, { reason: "Cancelled so the question can change" });
    expect((await admin.send("post", `/admin/questions/${live.slug}/archive`, { reason: "Retiring the question" })).body.data.status).toBe("ARCHIVED");
    const past = await inContest(true);
    expect((await admin.send("post", `/admin/questions/${past.slug}/unpublish`, { reason: "Contest is over" })).body.data.status).toBe("DRAFT");
  });
  it("requires a reason to unpublish or archive", async () => {
    const slug = await draftCopy(); await iso.prisma.question.update({ where: { slug }, data: { status: "PUBLISHED" } });
    expect((await admin.send("post", `/admin/questions/${slug}/archive`, {})).status).toBe(400);
  });
});

describe("companies and imports", () => {
  it("renames a company with one audit row and keeps the slug", async () => {
    const company = await iso.prisma.company.create({ data: { slug: "zz-acme", name: "Zz Acme" } });
    const before = await audits();
    const res = await admin.send("patch", `/admin/companies/${company.slug}`, { name: "Acme Corporation" });
    expect(res.body.data).toMatchObject({ slug: "zz-acme", name: "Acme Corporation", questionCount: 0 });
    expect(await audits()).toBe(before + 1);
    expect((await admin.send("patch", `/admin/companies/${company.slug}`, { name: "Acme Corporation" })).status).toBe(409);
    expect((await admin.send("patch", "/admin/companies/nope", { name: "x" })).status).toBe(404);
    expect((await admin.get("/admin/companies?search=acme corp")).body.data[0]).toMatchObject({ slug: "zz-acme", name: "Acme Corporation", questionCount: 0 });
    expect((await admin.get("/admin/companies/zz-acme")).body.data.name).toBe("Acme Corporation");
    expect((await admin.get("/admin/companies/zz-acme/questions")).body.data).toEqual([]);
  });
  it("lists import runs, newest first", async () => {
    await recordImport(iso.prisma, { kind: "companies", folderName: "leetcode-companywise", startedAt: new Date(Date.now() - 5000), companies: 385, links: 3619, ignoredRows: 14209 });
    await recordImport(iso.prisma, { kind: "questions", folderName: "question", startedAt: new Date(), summary: { inserted: 160 } });
    const all = (await admin.get("/admin/imports")).body.data;
    expect(all.items.map((i: { kind: string }) => i.kind)).toEqual(["questions", "companies"]);
    expect(all.items[1]).toMatchObject({ companies: 385, links: 3619, ignoredRows: 14209, startedBy: "cli" });
    expect((await admin.get("/admin/imports?kind=companies")).body.data.total).toBe(1);
  });
});

describe("the console's single-test editor and status names", () => {
  it("shows published as ACTIVE, accepts either name when filtering, and counts companies", async () => {
    const list = (await admin.get("/admin/questions?status=ACTIVE&limit=3")).body.data;
    for (const q of list.items) { expect(q.status).toBe("ACTIVE"); expect(typeof q.topic).toBe("string"); expect(q).toHaveProperty("hasHiddenTests"); }
    expect((await admin.get("/admin/questions?status=PUBLISHED&limit=3")).body.data.total).toBe((await admin.get("/admin/questions?status=ACTIVE&limit=3")).body.data.total);
    expect((await admin.get("/admin/questions?hasCompanies=true")).status).toBe(200);
    expect((await admin.get("/admin/questions?neverSolved=true")).status).toBe(200);
  });
  it("adds, hides and edits one test at a time with an audit row each, and refuses non-list input", async () => {
    const slug = await draftCopy(); const before = await audits({ targetId: slug });
    const added = await admin.send("post", `/admin/questions/${slug}/tests`, { hidden: true, input: [[1, 2, 3]], expected: 6 });
    expect(added.status, JSON.stringify(added.body)).toBe(201); expect(added.body.data).toMatchObject({ hidden: true, input: [[1, 2, 3]], expected: 6 });
    expect((await admin.send("post", `/admin/questions/${slug}/tests`, { hidden: true, input: "not a list", expected: 1 })).status).toBe(400);
    const id = added.body.data.id;
    expect((await admin.send("patch", `/admin/questions/${slug}/tests/${id}`, { hidden: false })).body.data.hidden).toBe(false);
    expect((await admin.send("patch", `/admin/questions/${slug}/tests/${id}`, { expected: 7 })).body.data.expected).toBe(7);
    expect((await admin.send("patch", `/admin/questions/${slug}/tests/${randomUUID()}`, { hidden: true })).status).toBe(404);
    expect((await admin.send("patch", `/admin/questions/${slug}/tests/${id}`, {})).status).toBe(400);
    expect(await audits({ targetId: slug })).toBe(before + 3);
    expect(JSON.stringify(await iso.prisma.adminAuditLog.findMany({ where: { targetId: slug } }))).not.toContain("[[1,2,3]]");
    expect((await admin.get(`/admin/questions/${slug}`)).body.data.validation).toBe("never");
  });
  it("protects tests added or changed one at a time while a live contest uses the question", async () => {
    const slug = await draftCopy(); await iso.prisma.question.update({ where: { slug }, data: { status: "PUBLISHED" } });
    await iso.prisma.contest.create({ data: { slug: `lc-${randomUUID().slice(0, 8)}`, title: "Live", description: "", startsAt: new Date(Date.now() + 3600_000), endsAt: new Date(Date.now() + 7200_000), durationSec: 600, status: "PUBLISHED", problems: { create: [{ position: 1, questionSlug: slug, points: 100 }] } } });
    const first = (await admin.get(`/admin/questions/${slug}`)).body.data.testCases[0].id;
    expect((await admin.send("post", `/admin/questions/${slug}/tests`, { input: [[1]], expected: 1 })).body.error.code).toBe("QUESTION_IN_USE");
    expect((await admin.send("patch", `/admin/questions/${slug}/tests/${first}`, { hidden: false })).body.error.code).toBe("QUESTION_IN_USE");
  });
  it("accepts the editor's extra fields only when they change nothing", async () => {
    const slug = await draftCopy(); const q = (await admin.get(`/admin/questions/${slug}`)).body.data;
    expect((await admin.send("patch", `/admin/questions/${slug}`, { title: "Edited", topic: q.topic, reason: "Typo" })).status).toBe(200);
    expect((await admin.send("patch", `/admin/questions/${slug}`, { title: "Edited again", topic: "Some Other Topic" })).body.error.code).toBe("TAXONOMY_NOT_EDITABLE");
  });
});
