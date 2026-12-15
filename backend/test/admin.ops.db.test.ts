// AI call recording, usage and failure views, announcements, and the voice runtime switch, against a private PostgreSQL.
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { withCallLog } from "../src/modules/ai/call-log.js";
import { AiProviderError, type AiProvider } from "../src/modules/ai/gemini.provider.js";
import { isolatedDatabase } from "./helpers/isolated.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
let iso: Awaited<ReturnType<typeof isolatedDatabase>>;
let env: ReturnType<typeof loadEnvironment>;
const app = () => createApp(iso.prisma, env);
async function signIn(role: "ADMIN" | "CANDIDATE" = "CANDIDATE", extra: object = {}) {
  const user = await iso.prisma.user.create({ data: { authSubject: `o|${randomUUID()}`, role, email: `${randomUUID().slice(0, 8)}@example.test`, ...extra } });
  const session = await new AuthService(iso.prisma, env).createSession(user, {});
  const csrf = (await request(app()).get("/api/v1/auth/csrf")).body.data.csrfToken;
  const cookie = `access_token=${session.accessToken}; csrf_token=${csrf}`;
  return { user, get: (p: string) => request(app()).get(`/api/v1${p}`).set("cookie", cookie), send: (m: "post" | "put" | "patch" | "delete", p: string, b: object = {}) => request(app())[m](`/api/v1${p}`).set("cookie", cookie).set("x-csrf-token", csrf).send(b) };
}
let admin: Awaited<ReturnType<typeof signIn>>;
const audits = (where: object = {}) => iso.prisma.adminAuditLog.count({ where });
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

beforeAll(async () => {
  iso = await isolatedDatabase(url);
  env = loadEnvironment({ NODE_ENV: "test", DATABASE_URL: iso.url, JWT_ACCESS_SECRET: "a", CSRF_SECRET: "c", COOKIE_SECURE: "false", LOG_LEVEL: "silent", RATE_LIMIT_MAX_REQUESTS: "100000", AI_PROVIDER: "gemini", AI_API_KEY: "k", VOICE_INTERVIEWS_ENABLED: "true" });
  admin = await signIn("ADMIN");
}, 120_000);
afterAll(() => iso.drop());

describe("access", () => {
  it("turns away the signed-out and candidates, and writes nothing", async () => {
    const candidate = await signIn("CANDIDATE"); const before = await audits();
    for (const [method, path] of [["get", "/admin/ai/usage"], ["get", "/admin/failures"], ["get", "/admin/announcements"], ["post", "/admin/announcements"]] as const) {
      expect((await request(app())[method](`/api/v1${path}`).send({})).status, path).toBe(401);
      expect((method === "get" ? await candidate.get(path) : await candidate.send(method, path, {})).status, path).toBe(403);
    }
    expect(await audits()).toBe(before);
  });
});

describe("recording AI calls", () => {
  const fake = (behaviour: "ok" | "fail"): AiProvider => ({
    name: "fake", model: "m-1",
    async generate() { if (behaviour === "fail") throw new AiProviderError("PROVIDER_TIMEOUT", true); return { text: "SECRET ANSWER", inputTokens: 10, outputTokens: 5 }; },
    async *stream() { yield "SECRET "; if (behaviour === "fail") throw new AiProviderError("PROVIDER_UNAVAILABLE", true); yield "PIECE"; }
  });
  it("records feature, model, timing and tokens, never the text, and does not change what the caller sees", async () => {
    await iso.prisma.aiCallLog.deleteMany();
    const good = withCallLog(fake("ok"), iso.prisma, "assistant")!, bad = withCallLog(fake("fail"), iso.prisma, "voice.turn")!;
    expect((await good.generate("PRIVATE PROMPT")).text).toBe("SECRET ANSWER");
    await expect(bad.generate("PRIVATE PROMPT")).rejects.toMatchObject({ code: "PROVIDER_TIMEOUT" });
    const pieces: string[] = []; for await (const piece of good.stream!("p")) pieces.push(piece);
    expect(pieces.join("")).toBe("SECRET PIECE");
    await expect((async () => { for await (const piece of bad.stream!("p")) void piece; })()).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
    await settle();
    const rows = await iso.prisma.aiCallLog.findMany({ orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => [r.feature, r.ok, r.errorCode])).toEqual(expect.arrayContaining([["assistant", true, null], ["voice.turn", false, "PROVIDER_TIMEOUT"], ["voice.turn", false, "PROVIDER_UNAVAILABLE"]]));
    expect(rows.find((r) => r.inputTokens === 10)).toMatchObject({ outputTokens: 5, model: "m-1" });
    expect(JSON.stringify(rows)).not.toMatch(/SECRET|PRIVATE/);
    expect(withCallLog(null, iso.prisma, "assistant")).toBeNull();
    expect(withCallLog({ name: "n", model: "m", generate: fake("ok").generate }, iso.prisma, "assistant")!.stream).toBeUndefined();
  });
  it("a failing log write does not affect the call", async () => {
    const broken = { aiCallLog: { create: () => { throw new Error("db down"); } } } as never;
    expect((await withCallLog(fake("ok"), broken, "assistant")!.generate("x")).text).toBe("SECRET ANSWER");
  });
  it("summarises usage by feature, with failure codes", async () => {
    const { data } = (await admin.get("/admin/ai/usage?range=24h")).body;
    expect(data.totals.calls).toBeGreaterThanOrEqual(4); expect(data.totals.failures).toBeGreaterThanOrEqual(2);
    const voice = data.features.find((f: { feature: string }) => f.feature === "voice.turn");
    expect(voice.errors).toMatchObject({ PROVIDER_TIMEOUT: 1, PROVIDER_UNAVAILABLE: 1 });
    expect(data.failuresByCode).toEqual(expect.arrayContaining([{ code: "PROVIDER_TIMEOUT", count: expect.any(Number) }]));
    expect(data.days.length).toBeGreaterThan(0); expect(data.days[0]).toMatchObject({ day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), calls: expect.any(Number) });
    expect(data.voice).toMatchObject({ started: expect.any(Number), finished: expect.any(Number) });
    expect(JSON.stringify(data)).not.toMatch(/SECRET|PRIVATE/);
    expect((await admin.get("/admin/ai/usage?range=5y")).status).toBe(400);
  });
});

describe("failures", () => {
  it("lists failed evaluations with their codes and no results", async () => {
    const user = await iso.prisma.user.create({ data: { authSubject: `f|${randomUUID()}` } });
    await iso.prisma.aiEvaluation.create({ data: { kind: "PRACTICE", userId: user.id, evaluationVersion: "v1", promptVersion: "p1", status: "FAILED", failureCode: "PROVIDER_TIMEOUT", attempts: 2, result: { secret: "feedback text" } } as never });
    const { data } = (await admin.get("/admin/failures")).body;
    expect(data.items[0]).toMatchObject({ kind: "ai_evaluation", failureCode: "PROVIDER_TIMEOUT", attempts: 2, summary: expect.stringContaining("PROVIDER_TIMEOUT") });
    expect(data.items[0].ref).toBe(data.items[0].id);
    expect(data.byCode.PROVIDER_TIMEOUT).toBe(1);
    expect(JSON.stringify(data)).not.toContain("feedback text");
    expect((await admin.get("/admin/failures?code=NOPE")).body.data.total).toBe(0);
  });
});

describe("announcements", () => {
  const company = (slug: string) => ({ kind: "company", companySlug: slug });
  const count = async (audience: object) => (await admin.send("post", "/admin/announcements", { title: "t", body: "b", audience, dryRun: true })).body.data.recipients;
  it("counts the audience with dryRun and sends only when the expected number matches, with one audit row", async () => {
    const a = await signIn("CANDIDATE"), b = await signIn("CANDIDATE"), gone = await signIn("CANDIDATE", { status: "SUSPENDED" }), other = await signIn("CANDIDATE");
    await iso.prisma.userCompany.createMany({ data: [a, b, gone].map((p) => ({ userId: p.user.id, companySlug: "zz-fans" })) });
    const audience = company("zz-fans");
    const before = await audits(); const notes = await iso.prisma.notification.count();
    expect(await count(audience)).toBe(2);
    expect(await audits()).toBe(before); expect(await iso.prisma.notification.count()).toBe(notes);
    const wrong = await admin.send("post", "/admin/announcements", { title: "Maintenance", body: "Short downtime tonight", audience, expectedRecipients: 7 });
    expect(wrong.status).toBe(409); expect(wrong.body.error.code).toBe("RECIPIENT_COUNT_CHANGED"); expect(wrong.body.error.details.recipients).toBe(2);
    expect(await audits()).toBe(before); expect(await iso.prisma.notification.count()).toBe(notes);
    const sent = await admin.send("post", "/admin/announcements", { title: "Maintenance", body: "Short downtime tonight", audience, expectedRecipients: 2 });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201); expect(sent.body.data).toMatchObject({ recipients: 2, title: "Maintenance", audience });
    expect(await audits({ action: "announcement.send" })).toBe(1);
    const mine = await iso.prisma.notification.findMany({ where: { type: "ANNOUNCEMENT", data: { path: ["announcementId"], equals: sent.body.data.id } } });
    expect(mine.map((n) => n.userId).sort()).toEqual([a.user.id, b.user.id].sort());
    expect(mine.some((n) => n.userId === gone.user.id || n.userId === other.user.id)).toBe(false);
    expect((await admin.get("/admin/announcements")).body.data.items[0]).toMatchObject({ title: "Maintenance", recipients: 2 });
  });
  it("reaches the registrants of a contest", async () => {
    const p = await signIn("CANDIDATE"); const q = await signIn("CANDIDATE");
    const contest = await iso.prisma.contest.create({ data: { slug: `an-${randomUUID().slice(0, 6)}`, title: "C", description: "", startsAt: new Date(Date.now() + 3600_000), endsAt: new Date(Date.now() + 7200_000), durationSec: 600, status: "PUBLISHED" } });
    await iso.prisma.contestRegistration.create({ data: { contestId: contest.id, userId: p.user.id } });
    expect(await count({ kind: "contest", contestId: contest.id })).toBe(1);
    expect(q.user.id).toBeTruthy();
  });
  it("sends in batches larger than one page, and rolls everything back on failure", async () => {
    const many = Array.from({ length: 1100 }, (_, i) => ({ authSubject: `bulk|${randomUUID()}|${i}`, email: `bulk${i}@example.test` }));
    await iso.prisma.user.createMany({ data: many });
    await iso.prisma.userCompany.createMany({ data: (await iso.prisma.user.findMany({ where: { authSubject: { startsWith: "bulk|" } }, select: { id: true } })).map((u) => ({ userId: u.id, companySlug: "zz-bulk" })) });
    const audience = company("zz-bulk");
    const n = await count(audience); expect(n).toBe(1100);
    await iso.prisma.$executeRawUnsafe(`ALTER TABLE "Announcement" ADD CONSTRAINT zz_block CHECK ("title" <> 'Will fail') NOT VALID`);
    const before = await audits(); const notes = await iso.prisma.notification.count();
    try { expect((await admin.send("post", "/admin/announcements", { title: "Will fail", body: "b", audience, expectedRecipients: n })).status).toBeGreaterThanOrEqual(500); }
    finally { await iso.prisma.$executeRawUnsafe(`ALTER TABLE "Announcement" DROP CONSTRAINT zz_block`); }
    expect(await iso.prisma.notification.count()).toBe(notes); expect(await audits()).toBe(before);
    const ok = await admin.send("post", "/admin/announcements", { title: "Will work", body: "b", audience, expectedRecipients: n });
    expect(ok.body.data.recipients).toBe(1100); expect(await iso.prisma.notification.count()).toBe(notes + 1100);
  });
  it("refuses an empty audience, invalid input and unknown fields", async () => {
    expect((await admin.send("post", "/admin/announcements", { title: "x", body: "y", audience: company("zz-nobody"), expectedRecipients: 0 })).body.error.code).toBe("NO_RECIPIENTS");
    const audience = { kind: "everyone" };
    for (const bad of [{ title: "", body: "y", audience, expectedRecipients: 1 }, { title: "x", body: "y", audience: { kind: "bogus" }, expectedRecipients: 1 }, { title: "x", body: "y", audience, expectedRecipients: 1, extra: 1 }, { title: "x", body: "y", audience }, { title: "x", body: "y", audience: { kind: "contest", contestId: "nope" }, dryRun: true }])
      expect((await admin.send("post", "/admin/announcements", bad)).status, JSON.stringify(bad)).toBe(400);
  });
});

describe("the voice switch", () => {
  it("turns voice interviews off at runtime, for everything but reading the config", async () => {
    const person = await signIn("CANDIDATE");
    expect((await person.get("/voice-interviews/config")).body.data.enabled).toBe(true);
    await admin.send("put", "/admin/settings/voice_interviews_enabled", { value: false, reason: "Provider quota exhausted" });
    expect((await person.get("/voice-interviews/config")).body.data.enabled).toBe(false);
    const started = await person.send("post", "/voice-interviews", { targetRole: "Backend Engineer", level: "mid", resumeText: "x".repeat(50), consent: true });
    expect(started.status).toBe(503); expect(started.body.error.code).toBe("AI_DISABLED");
    expect((await person.get("/voice-interviews/active")).status).toBe(503);
    await admin.send("put", "/admin/settings/voice_interviews_enabled", { value: true, reason: "Quota restored" });
    expect((await person.get("/voice-interviews/config")).body.data.enabled).toBe(true);
  });
});
