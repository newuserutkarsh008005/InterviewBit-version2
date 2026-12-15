// The administrator's contest manager over HTTP with real authentication and PostgreSQL: access, drafting, publishing, cancelling with
// notices, abuse handling and the audit trail that goes with every change. Runs in its own database.
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { seedBank } from "./helpers/bank.js";
import { isolatedDatabase } from "./helpers/isolated.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
let iso: Awaited<ReturnType<typeof isolatedDatabase>>;
let env: ReturnType<typeof loadEnvironment>;
let slugs: string[] = [];
const app = () => createApp(iso.prisma, env);
async function signIn(role: "ADMIN" | "CANDIDATE" = "CANDIDATE") {
  const user = await iso.prisma.user.create({ data: { authSubject: `c|${randomUUID()}`, role, email: `${randomUUID().slice(0, 8)}@example.test`, name: "Person" } });
  const session = await new AuthService(iso.prisma, env).createSession(user, {});
  const csrf = (await request(app()).get("/api/v1/auth/csrf")).body.data.csrfToken;
  const cookie = `access_token=${session.accessToken}; csrf_token=${csrf}`;
  return {
    user,
    get: (p: string) => request(app()).get(`/api/v1${p}`).set("cookie", cookie),
    send: (method: "post" | "put" | "patch" | "delete", p: string, body: object = {}) => request(app())[method](`/api/v1${p}`).set("cookie", cookie).set("x-csrf-token", csrf).send(body),
    noCsrf: (method: "post" | "put" | "patch" | "delete", p: string, body: object = {}) => request(app())[method](`/api/v1${p}`).set("cookie", cookie).send(body)
  };
}
type Person = Awaited<ReturnType<typeof signIn>>;
let admin: Person;
const audits = (where: object = {}) => iso.prisma.adminAuditLog.count({ where });
const hours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const draft = (over: object = {}, problems = slugs.slice(0, 2)) => ({ slug: `c-${randomUUID().slice(0, 8)}`, title: "Weekly", description: "d", startsAt: hours(2), endsAt: hours(6), durationSec: 3600, problems: problems.map((questionSlug) => ({ questionSlug, points: 100 })), ...over });
async function make(over: object = {}) { const res = await admin.send("post", "/contests", draft(over)); expect(res.status, JSON.stringify(res.body)).toBe(201); return res.body.data.id as string; }

beforeAll(async () => {
  iso = await isolatedDatabase(url);
  env = loadEnvironment({ NODE_ENV: "test", DATABASE_URL: iso.url, JWT_ACCESS_SECRET: "a", CSRF_SECRET: "c", COOKIE_SECURE: "false", LOG_LEVEL: "silent", RATE_LIMIT_MAX_REQUESTS: "100000" });
  await seedBank(iso.prisma);
  const ok = await iso.prisma.question.findMany({ where: { testCases: { some: {} } }, orderBy: { slug: "asc" }, take: 4, select: { slug: true } });
  slugs = ok.map((q) => q.slug);
  await iso.prisma.question.updateMany({ where: { slug: { in: slugs } }, data: { status: "PUBLISHED" } });
  admin = await signIn("ADMIN");
}, 180_000);
afterAll(() => iso.drop());

describe("access", () => {
  it("turns away the signed-out and candidates from every route and writes nothing", async () => {
    const candidate = await signIn("CANDIDATE");
    const id = randomUUID();
    const routes: Array<["get" | "post" | "put" | "patch" | "delete", string]> = [["get", "/admin/contests"], ["get", `/admin/contests/${id}`], ["get", `/admin/contests/${id}/registrations`], ["get", `/admin/contests/${id}/leaderboard`], ["get", `/admin/contests/${id}/flags`],
      ["patch", `/admin/contests/${id}`], ["put", `/admin/contests/${id}/problems`], ["delete", `/admin/contests/${id}`], ["post", `/admin/contests/${id}/publish`], ["post", `/admin/contests/${id}/cancel`], ["post", `/admin/contests/${id}/disqualify`], ["post", `/admin/contests/${id}/reinstate`]];
    const before = await audits();
    for (const [method, path] of routes) {
      expect((await request(app())[method](`/api/v1${path}`).send({})).status, `${method} ${path}`).toBe(401);
      const res = method === "get" ? await candidate.get(path) : await candidate.send(method as "post", path, {});
      expect(res.status, `${method} ${path}`).toBe(403);
    }
    expect(await audits()).toBe(before);
    const id2 = await make();
    expect((await admin.noCsrf("post", `/admin/contests/${id2}/publish`)).status).toBe(403);
    expect((await iso.prisma.contest.findUniqueOrThrow({ where: { id: id2 } })).status).toBe("DRAFT");
  });
});

describe("drafting", () => {
  it("creates, edits, reorders and publishes a draft, with one audit row for each change", async () => {
    const before = await audits();
    const id = await make();
    expect(await audits()).toBe(before + 1);
    expect((await admin.send("patch", `/admin/contests/${id}`, { title: "Renamed" })).body.data.title).toBe("Renamed");
    const swapped = await admin.send("put", `/admin/contests/${id}/problems`, { problems: [{ questionSlug: slugs[1], points: 300 }, { questionSlug: slugs[0], points: 100 }, { questionSlug: slugs[2], points: 200 }] });
    expect(swapped.body.data.problems.map((p: { questionSlug: string; position: number }) => [p.position, p.questionSlug])).toEqual([[1, slugs[1]], [2, slugs[0]], [3, slugs[2]]]);
    const detail = (await admin.get(`/admin/contests/${id}`)).body.data;
    expect(detail.problems[0]).toMatchObject({ position: 1, questionSlug: slugs[1], points: 300, questionStatus: "PUBLISHED" });
    expect((await admin.send("post", `/admin/contests/${id}/publish`)).body.data).toMatchObject({ status: "PUBLISHED", phase: "upcoming" });
    expect(await audits()).toBe(before + 4);
    expect(await audits({ targetId: id })).toBe(4);
  });

  it("refuses bad edits and writes nothing for them", async () => {
    const id = await make(); const before = await audits();
    expect((await admin.send("patch", `/admin/contests/${id}`, { endsAt: hours(1) })).status).toBe(422);
    expect((await admin.send("patch", `/admin/contests/${id}`, { durationSec: 10 })).status).toBe(400);
    expect((await admin.send("patch", `/admin/contests/${id}`, { status: "PUBLISHED" })).status).toBe(400);
    expect((await admin.send("put", `/admin/contests/${id}/problems`, { problems: [{ questionSlug: "no-such-question" }] })).status).toBe(422);
    expect((await admin.send("put", `/admin/contests/${id}/problems`, { problems: [{ questionSlug: slugs[0] }, { questionSlug: slugs[0] }] })).status).toBe(422);
    expect((await admin.send("patch", `/admin/contests/${randomUUID()}`, { title: "x" })).status).toBe(404);
    expect(await audits()).toBe(before);
  });

  it("only drafts can be edited or deleted; deleting needs a reason and is audited", async () => {
    const id = await make();
    expect((await admin.send("delete", `/admin/contests/${id}`, {})).status).toBe(400);
    const before = await audits();
    expect((await admin.send("delete", `/admin/contests/${id}`, { reason: "Created by mistake" })).status).toBe(200);
    expect(await iso.prisma.contest.findUnique({ where: { id } })).toBeNull();
    expect(await audits()).toBe(before + 1);
    const live = await make(); await admin.send("post", `/admin/contests/${live}/publish`);
    for (const [method, path, body] of [["patch", `/admin/contests/${live}`, { title: "x" }], ["put", `/admin/contests/${live}/problems`, { problems: [{ questionSlug: slugs[0] }] }], ["delete", `/admin/contests/${live}`, { reason: "No longer needed" }]] as const) {
      const res = await admin.send(method, path, body);
      expect(res.status, `${method} ${path}`).toBe(409); expect(res.body.error.code).toBe("CONTEST_NOT_DRAFT");
    }
    expect(await iso.prisma.contest.findUnique({ where: { id: live } })).not.toBeNull();
  });

  it("lists and filters contests", async () => {
    const { body } = await admin.get("/admin/contests?status=DRAFT&limit=5");
    expect(body.data.items.every((c: { status: string }) => c.status === "DRAFT")).toBe(true);
    expect(body.data.items[0]).toHaveProperty("registrations");
    expect((await admin.get("/admin/contests?status=bogus")).status).toBe(400);
  });
});

describe("drafts through the public routes", () => {
  it("lets a signed-in administrator open a draft and its leaderboard, and nobody else", async () => {
    const id = await make(); const candidate = await signIn("CANDIDATE");
    expect((await admin.get(`/contests/${id}`)).body.data).toMatchObject({ id, status: "DRAFT" });
    expect((await admin.get(`/contests/${id}/leaderboard`)).status).toBe(200);
    expect((await candidate.get(`/contests/${id}`)).status).toBe(404);
    expect((await request(app()).get(`/api/v1/contests/${id}`)).status).toBe(404);
    expect((await candidate.get(`/contests/${id}/leaderboard`)).status).toBe(404);
  });
});

describe("company contests", () => {
  it("previews with dryRun and writes nothing, then creates the same selection for real", async () => {
    const company = await iso.prisma.company.create({ data: { slug: "zz-co", name: "Zed Co" } });
    const qs = await iso.prisma.question.findMany({ where: { slug: { in: slugs } }, select: { id: true, difficulty: true } });
    await iso.prisma.questionCompany.createMany({ data: qs.map((q, i) => ({ questionId: q.id, companyId: company.id, frequency: 90 - i * 10, recency: "LAST_30_DAYS" })) });
    const body = { companySlug: "zz-co", startsAt: hours(3), endsAt: hours(8), durationSec: 3600, problemCount: 2, slug: "zz-co-preview" };
    const before = await audits(); const contests = await iso.prisma.contest.count();
    const preview = await admin.send("post", "/contests/from-company", { ...body, dryRun: true });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body.data).toMatchObject({ dryRun: true, slugAvailable: true });
    expect(await audits()).toBe(before); expect(await iso.prisma.contest.count()).toBe(contests);
    const real = await admin.send("post", "/contests/from-company", body);
    expect(real.status).toBe(201);
    expect(real.body.data.selection).toEqual(preview.body.data.selection);
    expect(await audits({ action: "contest.create", targetId: real.body.data.id })).toBe(1);
    expect((await admin.send("post", "/contests/from-company", { ...body, dryRun: true })).body.data.slugAvailable).toBe(false);
  });
});

describe("cancelling", () => {
  it("cancels a published contest with a reason, notifies registrants and starters once, and keeps the contest", async () => {
    const id = await make(); await admin.send("post", `/admin/contests/${id}/publish`);
    const [a, b, c] = [await signIn(), await signIn(), await signIn()];
    await iso.prisma.contestRegistration.createMany({ data: [a, b].map((p) => ({ contestId: id, userId: p.user.id })) });
    await iso.prisma.contestAttempt.create({ data: { contestId: id, userId: b.user.id, startedAt: new Date(), endsAt: new Date(Date.now() + 3600_000) } });
    expect((await admin.send("post", `/admin/contests/${id}/cancel`, {})).status).toBe(400);
    expect((await admin.send("post", `/admin/contests/${id}/cancel`, { reason: "abc" })).status).toBe(400);
    const before = await audits();
    const res = await admin.send("post", `/admin/contests/${id}/cancel`, { reason: "Judge outage during the window" });
    expect(res.body.data).toMatchObject({ cancelled: true, notified: 2, status: "CANCELLED" });
    expect(await audits()).toBe(before + 1);
    const row = await iso.prisma.adminAuditLog.findFirstOrThrow({ where: { action: "contest.cancel", targetId: id } });
    expect(row.reason).toBe("Judge outage during the window");
    const notes = await iso.prisma.notification.findMany({ where: { type: "CONTEST_CANCELLED", data: { path: ["contestId"], equals: id } } });
    expect(notes.map((n) => n.userId).sort()).toEqual([a.user.id, b.user.id].sort());
    expect(notes[0]!.body).toContain("Judge outage");
    expect(notes.some((n) => n.userId === c.user.id)).toBe(false);
    expect((await iso.prisma.contest.findUniqueOrThrow({ where: { id } })).status).toBe("CANCELLED");
    // already cancelled: refused, and no second set of notices
    expect((await admin.send("post", `/admin/contests/${id}/cancel`, { reason: "Trying again now" })).status).toBe(409);
    expect(await iso.prisma.notification.count({ where: { type: "CONTEST_CANCELLED", data: { path: ["contestId"], equals: id } } })).toBe(2);
    // a candidate can no longer register
    expect((await c.send("post", `/contests/${id}/register`)).status).toBe(404);
  });

  it("refuses to cancel a draft or a contest that has ended", async () => {
    const d = await make();
    expect((await admin.send("post", `/admin/contests/${d}/cancel`, { reason: "Not even published" })).status).toBe(409);
    const past = await iso.prisma.contest.create({ data: { slug: `past-${randomUUID().slice(0, 6)}`, title: "Past", description: "", startsAt: new Date(Date.now() - 7200_000), endsAt: new Date(Date.now() - 3600_000), durationSec: 600, status: "PUBLISHED" } });
    const res = await admin.send("post", `/admin/contests/${past.id}/cancel`, { reason: "Too late for this" });
    expect(res.status).toBe(409); expect(res.body.error.code).toBe("CONTEST_ENDED");
  });

  it("rolls the whole cancellation back when the notices cannot be written", async () => {
    const id = await make(); await admin.send("post", `/admin/contests/${id}/publish`);
    const p = await signIn();
    await iso.prisma.contestRegistration.create({ data: { contestId: id, userId: p.user.id } });
    await iso.prisma.$executeRawUnsafe(`ALTER TABLE "Notification" ADD CONSTRAINT zz_block CHECK ("type" <> 'CONTEST_CANCELLED') NOT VALID`);
    const before = await audits();
    try {
      const res = await admin.send("post", `/admin/contests/${id}/cancel`, { reason: "This must not half-apply" });
      expect(res.status).toBeGreaterThanOrEqual(500);
    } finally { await iso.prisma.$executeRawUnsafe(`ALTER TABLE "Notification" DROP CONSTRAINT zz_block`); }
    expect((await iso.prisma.contest.findUniqueOrThrow({ where: { id } })).status).toBe("PUBLISHED");
    expect(await audits()).toBe(before);
  });
});

describe("participants and abuse", () => {
  async function runningContest() {
    const id = await make({ startsAt: hours(-1), endsAt: hours(3) }); await admin.send("post", `/admin/contests/${id}/publish`);
    return id;
  }
  const submit = (contestId: string, userId: string, questionSlug: string, sourceCode: string, verdict: string | null, ageSec = 0) =>
    iso.prisma.contestSubmission.create({ data: { contestId, userId, questionSlug, language: "PYTHON", sourceCode, idempotencyKey: randomUUID(), status: "COMPLETED", verdict: verdict as never, createdAt: new Date(Date.now() - ageSec * 1000) } });

  it("shows registrations, a leaderboard without source code, and flags identical code and bursts", async () => {
    const id = await runningContest();
    const [a, b, c] = [await signIn(), await signIn(), await signIn()];
    for (const p of [a, b, c]) { await iso.prisma.contestRegistration.create({ data: { contestId: id, userId: p.user.id } }); await iso.prisma.contestAttempt.create({ data: { contestId: id, userId: p.user.id, startedAt: new Date(Date.now() - 1800_000), endsAt: new Date(Date.now() + 1800_000) } }); }
    const code = "def solve(nums):\n    total = 0\n    for number in nums:\n        total += number\n    return total\n";
    await submit(id, a.user.id, slugs[0]!, code, "ACCEPTED", 600); await submit(id, b.user.id, slugs[0]!, code.replace(/\n/g, "\n  "), "ACCEPTED", 300);
    for (let i = 0; i < 9; i++) await submit(id, c.user.id, slugs[1]!, `print(${i}) # attempt number ${i} of many`.padEnd(60, " "), "WRONG_ANSWER", 20 - i);
    const regs = (await admin.get(`/admin/contests/${id}/registrations`)).body.data;
    expect(regs.total).toBe(3); expect(regs.items.every((r: { started: boolean }) => r.started)).toBe(true);
    const board = (await admin.get(`/admin/contests/${id}/leaderboard`)).body.data;
    expect(board.items[0]).toMatchObject({ rank: 1, score: 100, solved: 1 });
    expect(JSON.stringify(board)).not.toContain("def solve");
    const flags = (await admin.get(`/admin/contests/${id}/flags`)).body.data;
    expect(flags).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "identical_code", userId: a.user.id }), expect.objectContaining({ kind: "identical_code", userId: b.user.id }), expect.objectContaining({ kind: "submission_burst", userId: c.user.id, detail: expect.stringContaining("9 submissions") })]));
    expect(JSON.stringify(flags)).not.toContain("def solve");
  });

  it("disqualifies with a reason, removes them from the standings and tells them, and can reinstate", async () => {
    const id = await runningContest();
    const [a, b] = [await signIn(), await signIn()];
    for (const p of [a, b]) { await iso.prisma.contestRegistration.create({ data: { contestId: id, userId: p.user.id } }); await iso.prisma.contestAttempt.create({ data: { contestId: id, userId: p.user.id, startedAt: new Date(Date.now() - 1800_000), endsAt: new Date(Date.now() + 1800_000) } }); }
    await submit(id, a.user.id, slugs[0]!, "x".repeat(50), "ACCEPTED", 900); await submit(id, b.user.id, slugs[0]!, "y".repeat(50), "ACCEPTED", 300);
    expect((await a.get(`/contests/${id}/leaderboard`)).body.data.items.map((r: { rank: number }) => r.rank)).toEqual([1, 2]);
    expect((await admin.send("post", `/admin/contests/${id}/disqualify`, { userId: a.user.id })).status).toBe(400);
    const before = await audits();
    expect((await admin.send("post", `/admin/contests/${id}/disqualify`, { userId: a.user.id, reason: "Copied another entrant's code" })).status).toBe(201);
    expect(await audits()).toBe(before + 1);
    expect((await admin.send("post", `/admin/contests/${id}/disqualify`, { userId: a.user.id, reason: "Copied another entrant's code" })).status).toBe(409);
    expect(await audits()).toBe(before + 1);
    const candidateView = (await b.get(`/contests/${id}/leaderboard`)).body.data;
    expect(candidateView.items).toHaveLength(1); expect(candidateView.items[0]).toMatchObject({ rank: 1, isYou: true });
    const adminView = (await admin.get(`/admin/contests/${id}/leaderboard`)).body.data.items;
    expect(adminView.find((r: { userId: string }) => r.userId === a.user.id)).toMatchObject({ rank: null, disqualified: { reason: "Copied another entrant's code" } });
    await iso.prisma.contestAttempt.update({ where: { contestId_userId: { contestId: id, userId: a.user.id } }, data: { finishedAt: new Date() } });
    expect((await a.get(`/contests/${id}/result`)).status).toBe(403);
    expect(await iso.prisma.notification.count({ where: { userId: a.user.id, type: "CONTEST_DISQUALIFIED" } })).toBe(1);
    expect((await admin.send("post", `/admin/contests/${id}/disqualify`, { userId: randomUUID(), reason: "Not even in the contest" })).status).toBe(404);
    expect((await admin.send("post", `/admin/contests/${id}/reinstate`, { userId: a.user.id, reason: "Reviewed on appeal" })).status).toBe(200);
    expect((await b.get(`/contests/${id}/leaderboard`)).body.data.items).toHaveLength(2);
    expect((await admin.send("post", `/admin/contests/${id}/reinstate`, { userId: a.user.id, reason: "Reviewed on appeal" })).status).toBe(404);
  });
});

describe("the contest switch", () => {
  it("pauses registering, starting and submitting while reading stays available", async () => {
    const id = await make({ startsAt: hours(-1), endsAt: hours(3) }); await admin.send("post", `/admin/contests/${id}/publish`);
    const p = await signIn();
    expect((await admin.send("put", "/admin/settings/contests_enabled", { value: false, reason: "Maintenance window" })).status).toBe(200);
    for (const path of [`/contests/${id}/register`, `/contests/${id}/start`, `/contests/${id}/submit`]) {
      const res = await p.send("post", path, { questionSlug: slugs[0], language: "python", sourceCode: "pass" });
      expect(res.status, path).toBe(503); expect(res.body.error.code).toBe("CONTESTS_DISABLED");
    }
    expect((await p.get(`/contests/${id}`)).status).toBe(200);
    await admin.send("put", "/admin/settings/contests_enabled", { value: true, reason: "Back to normal" });
    expect((await p.send("post", `/contests/${id}/register`)).status).toBe(201);
  });
});
