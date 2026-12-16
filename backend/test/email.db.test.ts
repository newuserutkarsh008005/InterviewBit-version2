// The three emails against a private PostgreSQL, with a sender that only records.
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { runEmailJobs } from "../src/modules/email/jobs.js";
import { createMailer, type Email } from "../src/modules/email/mailer.js";
import { unsubscribeUrl } from "../src/modules/email/unsubscribe.js";
import { isolatedDatabase } from "./helpers/isolated.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
let iso: Awaited<ReturnType<typeof isolatedDatabase>>;
let env: ReturnType<typeof loadEnvironment>;
let outbox: Email[] = [];
const send = async (email: Email) => { outbox.push(email); };
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** A fixed day far from the real one, so accounts made by the test are never "new" by accident. */
const at = (time: string) => new Date(`2031-03-10T${time}Z`);

beforeAll(async () => {
  iso = await isolatedDatabase(url);
  env = loadEnvironment({ NODE_ENV: "test", DATABASE_URL: iso.url, JWT_ACCESS_SECRET: "a", CSRF_SECRET: "c", LOG_LEVEL: "silent", RATE_LIMIT_MAX_REQUESTS: "100000" });
}, 180_000);
afterAll(() => iso.drop());
beforeEach(async () => {
  outbox = [];
  await iso.prisma.contest.deleteMany();
  await iso.prisma.practiceSubmission.deleteMany();
  await iso.prisma.user.deleteMany();
});

const person = (createdAt = at("00:00:00"), extra: object = {}) =>
  iso.prisma.user.create({ data: { authSubject: `e|${randomUUID()}`, email: `${randomUUID().slice(0, 8)}@example.test`, name: "Ada Lovelace", createdAt, ...extra } });
const old = () => person(new Date("2030-01-01T00:00:00Z"));
const solved = (userId: string, when: Date) => iso.prisma.practiceSubmission.create({
  data: { userId, questionSlug: "two-sum", language: "PYTHON", sourceCode: "x", idempotencyKey: randomUUID(), kind: "SUBMIT", status: "COMPLETED", verdict: "ACCEPTED", createdAt: when }
});

describe("mailer", () => {
  it("is off unless provider, key and sender are all set", async () => {
    expect(createMailer(env)).toBeNull();
    const on = { ...env, EMAIL_PROVIDER: "resend" as const, EMAIL_API_KEY: "k", EMAIL_FROM: "hi@example.test", EMAIL_FROM_NAME: "InterviewBit" };
    expect(createMailer({ ...on, EMAIL_API_KEY: undefined })).toBeNull();
    const fetcher = vi.fn(async () => new Response("{}", { status: 200 }));
    await createMailer(on, fetcher as any)!({ to: "a@example.test", subject: "s", text: "t", html: "h", idempotencyKey: "i" });
    expect(JSON.parse((fetcher.mock.calls[0] as any)[1].body)).toMatchObject({ from: "InterviewBit <hi@example.test>", to: ["a@example.test"] });
    const brevo = vi.fn(async () => new Response("{}", { status: 201 }));
    await createMailer({ ...on, EMAIL_PROVIDER: "brevo" }, brevo as any)!({ to: "a@example.test", subject: "s", text: "t", html: "h", idempotencyKey: "i" });
    expect((brevo.mock.calls[0] as any)[0]).toBe("https://api.brevo.com/v3/smtp/email");
    expect(JSON.parse((brevo.mock.calls[0] as any)[1].body)).toMatchObject({ sender: { email: "hi@example.test", name: "InterviewBit" }, to: [{ email: "a@example.test" }], htmlContent: "h" });
    await expect(createMailer(on, (async () => new Response("", { status: 422 })) as any)!({ to: "a@example.test", subject: "s", text: "t", html: "h", idempotencyKey: "i" })).rejects.toThrow("422");
  });
});

describe("welcome", () => {
  it("greets a new account once, and not one made before today", async () => {
    await person(at("09:00:00"));
    await old();
    expect((await runEmailJobs(iso.prisma, env, send, at("10:00:00"))).welcome).toBe(1);
    expect((await runEmailJobs(iso.prisma, env, send, at("10:01:00"))).welcome).toBe(0);
    expect(outbox).toHaveLength(1);
  });

  it("tries a failed send again after a pause, and gives up in the end", async () => {
    await person(at("09:00:00"));
    let calls = 0;
    const failing = async () => { calls++; throw new Error("down"); };
    for (let minute = 0; minute < 60; minute++) await runEmailJobs(iso.prisma, env, failing, new Date(at("10:00:00").getTime() + minute * 60_000));
    expect(calls).toBe(env.JOB_MAX_RETRIES + 1);
  });
});

describe("contest reminder", () => {
  it("goes to registered people within the hour, once, unless switched off", async () => {
    const [yes, no] = [await old(), await old()];
    await old(); // not registered
    await iso.prisma.userPreference.create({ data: { userId: no.id, data: { emailContestReminders: false } } });
    const startsAt = at("12:00:00");
    await iso.prisma.contest.create({ data: { slug: "c1", title: "Round <1>", description: "", startsAt, endsAt: new Date(startsAt.getTime() + HOUR), durationSec: 3600, status: "PUBLISHED", registrations: { create: [{ userId: yes.id }, { userId: no.id }] } } });
    expect((await runEmailJobs(iso.prisma, env, send, at("10:30:00"))).contest).toBe(0);
    expect((await runEmailJobs(iso.prisma, env, send, at("11:05:00"))).contest).toBe(1);
    expect((await runEmailJobs(iso.prisma, env, send, at("11:06:00"))).contest).toBe(0);
    expect(outbox[0]).toMatchObject({ to: yes.email });
    expect(outbox[0]!.html).toContain("Round &#60;1&#62;");
    expect(outbox[0]!.unsubscribeUrl).toContain("/email/unsubscribe?token=");
  });
});

describe("streak reminder", () => {
  it("goes in the evening to someone with a streak and nothing submitted today", async () => {
    const [idle, active, lapsed] = [await old(), await old(), await old()];
    const today = at("08:00:00");
    for (const days of [2, 1]) await solved(idle.id, new Date(today.getTime() - days * DAY));
    await solved(active.id, new Date(today.getTime() - DAY));
    await solved(active.id, today);
    await solved(lapsed.id, new Date(today.getTime() - 2 * DAY));
    expect((await runEmailJobs(iso.prisma, env, send, at("13:29:00"))).streak).toBe(0);
    expect((await runEmailJobs(iso.prisma, env, send, at("13:30:00"))).streak).toBe(1);
    expect((await runEmailJobs(iso.prisma, env, send, at("13:31:00"))).streak).toBe(0);
    expect(outbox[0]).toMatchObject({ to: idle.email, subject: "Keep your 2-day streak" });
  });
});

describe("an administrator's email", () => {
  it("counts, refuses a stale count, sends once, and leaves out people who unsubscribed", async () => {
    const admin = await person(new Date("2030-01-01T00:00:00Z"), { role: "ADMIN" });
    const [yes, no] = [await old(), await old()];
    await iso.prisma.userPreference.create({ data: { userId: no.id, data: { emailAnnouncements: false } } });
    const fetcher = vi.fn(async (_url: string, init: any) => { outbox.push({ to: JSON.parse(init.body).to[0] } as Email); return new Response("{}"); });
    vi.stubGlobal("fetch", fetcher);
    const app = createApp(iso.prisma, { ...env, EMAIL_PROVIDER: "resend", EMAIL_API_KEY: "k", EMAIL_FROM: "hi@example.test" });
    vi.unstubAllGlobals();
    const session = await new AuthService(iso.prisma, env).createSession(admin, {});
    const csrf = (await request(app).get("/api/v1/auth/csrf")).body.data.csrfToken;
    const call = (body: object) => request(app).post("/api/v1/admin/email").set("cookie", `access_token=${session.accessToken}; csrf_token=${csrf}`).set("x-csrf-token", csrf).send(body);
    const input = { id: randomUUID(), subject: "News", message: "One\n\nTwo", audience: { kind: "everyone" } };
    const picked = await call({ ...input, audience: { kind: "users", userIds: [yes.id, no.id] }, dryRun: true });
    expect(picked.body.data.recipients).toBe(1);
    expect((await call({ ...input, dryRun: true })).body.data).toMatchObject({ recipients: 2 });
    expect((await call({ ...input, expectedRecipients: 3 })).status).toBe(409);
    expect((await call({ ...input, expectedRecipients: 2 })).status).toBe(202);
    await vi.waitFor(() => expect(outbox).toHaveLength(2));
    expect(outbox.map((email) => email.to).sort()).toEqual([admin.email, yes.email].sort());
    await vi.waitFor(async () => expect((await call({ ...input, dryRun: true })).body.data.recipients).toBe(0));
  });
});

describe("unsubscribe link", () => {
  it("changes nothing when opened, switches off on confirm, and rejects a forged token", async () => {
    const user = await old();
    const app = createApp(iso.prisma, env);
    const path = unsubscribeUrl(env, user.id, "streak").replace(/^.*\/api\/v1/, "/api/v1");
    const stored = async () => (await iso.prisma.userPreference.findUnique({ where: { userId: user.id } }))?.data;
    expect((await request(app).get(path)).status).toBe(200);
    expect(await stored()).toBeUndefined();
    expect((await request(app).post(path.replace(".streak.", ".contest."))).status).toBe(400);
    expect((await request(app).post(path)).status).toBe(200);
    expect(await stored()).toEqual({ emailStreakReminders: false });
  });
});
