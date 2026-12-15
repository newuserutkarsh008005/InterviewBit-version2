// Administration core over HTTP with real authentication and PostgreSQL: access, the audit trail, runtime switches, users, and the
// last-administrator rules. It runs in a private database, because those rules and the audit counts are global to the whole table.
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createPrismaClient } from "../src/config/database.js";
import { loadEnvironment } from "../src/config/environment.js";
import { AuthService } from "../src/modules/auth/auth.service.js";
import { audited, CLI_ACTOR } from "../src/modules/admin/audit.js";
import { findUser, setRole, setStatus } from "../src/modules/admin/users.service.js";
import { AdminError } from "../src/modules/admin/errors.js";
import { isolatedDatabase } from "./helpers/isolated.js";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is not set");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("TEST_DATABASE_URL must be a local database");
const base = (databaseUrl: string) => ({ NODE_ENV: "test", DATABASE_URL: databaseUrl, JWT_ACCESS_SECRET: "a", CSRF_SECRET: "c", COOKIE_SECURE: "false", LOG_LEVEL: "silent", RATE_LIMIT_MAX_REQUESTS: "100000" });

type World = Awaited<ReturnType<typeof makeWorld>>;
async function makeWorld(databaseUrl: string, prisma = createPrismaClient(databaseUrl)) {
  const env = loadEnvironment(base(databaseUrl));
  const app = () => createApp(prisma, env);
  async function signIn(role: "ADMIN" | "CANDIDATE" = "CANDIDATE", email = `u${randomUUID().slice(0, 8)}@example.test`) {
    const user = await prisma.user.create({ data: { authSubject: `adm|${randomUUID()}`, role, email } });
    const session = await new AuthService(prisma, env).createSession(user, {});
    const csrf = (await request(app()).get("/api/v1/auth/csrf")).body.data.csrfToken;
    const cookie = `access_token=${session.accessToken}; csrf_token=${csrf}`;
    return {
      user, cookie,
      get: (p: string) => request(app()).get(`/api/v1${p}`).set("cookie", cookie),
      send: (method: "post" | "put" | "patch" | "delete", p: string, body: object = {}) => request(app())[method](`/api/v1${p}`).set("cookie", cookie).set("x-csrf-token", csrf).send(body),
      noCsrf: (method: "post" | "put" | "patch" | "delete", p: string, body: object = {}) => request(app())[method](`/api/v1${p}`).set("cookie", cookie).send(body)
    };
  }
  return { prisma, env, app, signIn };
}

const auditCount = (w: World, where: object = {}) => w.prisma.adminAuditLog.count({ where });

let iso: Awaited<ReturnType<typeof isolatedDatabase>>; let w: World;
beforeAll(async () => { iso = await isolatedDatabase(url); w = await makeWorld(iso.url, iso.prisma); }, 120_000);
afterAll(() => iso.drop());

describe("administrator access", () => {
  const routes: Array<["get" | "put" | "patch" | "post", string, object?]> = [
    ["get", "/admin/settings"], ["put", "/admin/settings/contests_enabled", { value: false }], ["get", "/admin/audit"], ["get", "/admin/audit/export"],
    ["get", "/admin/users"], ["get", `/admin/users/${randomUUID()}`], ["patch", `/admin/users/${randomUUID()}/role`, { role: "ADMIN", reason: "because" }],
    ["post", `/admin/users/${randomUUID()}/suspend`, { reason: "because" }], ["post", `/admin/users/${randomUUID()}/restore`, { reason: "because" }]
  ];

  it("turns away a signed-out visitor and a candidate from every route, and writes nothing", async () => {
    const candidate = await w.signIn("CANDIDATE");
    const before = await auditCount(w);
    for (const [method, path, body] of routes) {
      const anonymous = await request(w.app())[method](`/api/v1${path}`).send(body ?? {});
      expect(anonymous.status, `${method} ${path} signed out`).toBe(401);
      const refused = method === "get" ? await candidate.get(path) : await candidate.send(method, path, body ?? {});
      expect(refused.status, `${method} ${path} as candidate`).toBe(403);
      expect(refused.body.error.code).toBe("FORBIDDEN");
    }
    expect(await auditCount(w)).toBe(before);
  });

  it("needs the CSRF token for every write, even from an administrator", async () => {
    const admin = await w.signIn("ADMIN");
    for (const [method, path, body] of routes.filter(([method]) => method !== "get")) {
      expect((await admin.noCsrf(method as "post", path, body ?? {})).status, `${method} ${path}`).toBe(403);
    }
  });
});

describe("runtime switches and the audit trail", () => {
  let admin: Awaited<ReturnType<World["signIn"]>>;
  beforeAll(async () => { admin = await w.signIn("ADMIN"); });

  it("changes a switch, records exactly one audit row, and shows where the value comes from", async () => {
    const before = (await admin.get("/admin/settings")).body.data.find((s: any) => s.key === "contests_enabled");
    expect(before).toMatchObject({ value: true, source: "environment" });
    const count = await auditCount(w, { action: "setting.change" });
    const changed = await admin.send("put", "/admin/settings/contests_enabled", { value: false, reason: "Maintenance window" });
    expect(changed.status).toBe(200);
    expect(changed.body.data).toMatchObject({ key: "contests_enabled", value: false, source: "override" });
    expect(await auditCount(w, { action: "setting.change" })).toBe(count + 1);
    const row = await w.prisma.adminAuditLog.findFirstOrThrow({ where: { action: "setting.change", targetId: "contests_enabled" }, orderBy: { createdAt: "desc" } });
    expect(row).toMatchObject({ actorId: admin.user.id, reason: "Maintenance window", before: { value: true, source: "environment" }, after: { value: false } });
    await admin.send("put", "/admin/settings/contests_enabled", { value: true });
  });

  it("rejects bad input and unknown keys without writing an audit row", async () => {
    const count = await auditCount(w);
    expect((await admin.send("put", "/admin/settings/contests_enabled", { value: "yes" })).status).toBe(400);
    expect((await admin.send("put", "/admin/settings/contests_enabled", { value: true, extra: 1 })).status).toBe(400);
    expect((await admin.send("put", "/admin/settings/not_a_setting", { value: true })).status).toBe(404);
    expect(await auditCount(w)).toBe(count);
  });

  it("makes the change and its record together, or neither", async () => {
    const key = `atomic-${randomUUID()}`;
    await expect(audited(w.prisma, CLI_ACTOR, { action: "x", targetType: "t", summary: "s" }, async (tx) => { await tx.appSetting.create({ data: { key, value: true } }); throw new Error("boom"); })).rejects.toThrow("boom");
    expect(await w.prisma.appSetting.count({ where: { key } })).toBe(0);
    await expect(audited(w.prisma, CLI_ACTOR, () => { throw new Error("entry failed"); }, async (tx) => { await tx.appSetting.create({ data: { key, value: true } }); return 1; })).rejects.toThrow("entry failed");
    expect(await w.prisma.appSetting.count({ where: { key } })).toBe(0);
    expect(await auditCount(w, { action: "x" })).toBe(0);
    await audited(w.prisma, CLI_ACTOR, { action: "x", targetType: "t", summary: "kept" }, async (tx) => { await tx.appSetting.create({ data: { key, value: true } }); });
    expect(await w.prisma.appSetting.count({ where: { key } })).toBe(1);
    expect(await auditCount(w, { action: "x" })).toBe(1);
    await w.prisma.appSetting.delete({ where: { key } });
  });

  it("never stores secrets, and truncates huge values", async () => {
    await audited(w.prisma, CLI_ACTOR, { action: "scrub", targetType: "t", summary: "s", before: { password: "hunter2", note: "ok", nested: { refreshToken: "abc", sourceCode: "print(1)" } }, after: { blob: "x".repeat(40_000) } }, async () => undefined);
    const row = await w.prisma.adminAuditLog.findFirstOrThrow({ where: { action: "scrub" } });
    expect(JSON.stringify(row)).not.toMatch(/hunter2|abc|print\(1\)/);
    expect(row.before).toMatchObject({ password: "[removed]", note: "ok", nested: { refreshToken: "[removed]", sourceCode: "[removed]" } });
    expect(JSON.stringify(row.after).length).toBeLessThan(4000);
  });

  it("lists and filters the trail, and exports a CSV safe to open in a spreadsheet", async () => {
    await audited(w.prisma, CLI_ACTOR, { action: "csv.test", targetType: "t", targetId: "1", summary: "=HYPERLINK(\"http://x\")", reason: "a, \"quoted\"" }, async () => undefined);
    const list = (await admin.get("/admin/audit?action=csv.test")).body.data;
    expect(list.total).toBe(1); expect(list.items[0]).toMatchObject({ actorLabel: "cli", actorId: null });
    expect((await admin.get("/admin/audit?actor=not-a-uuid")).status).toBe(400);
    const csv = await admin.get("/admin/audit/export?action=csv.test");
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.text).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv.text).toContain('"a, ""quoted"""');
  });
});

describe("users", () => {
  let admin: Awaited<ReturnType<World["signIn"]>>;
  beforeAll(async () => { admin = await w.signIn("ADMIN"); });

  it("searches and inspects users without exposing credentials", async () => {
    const target = await w.signIn("CANDIDATE", `findme-${randomUUID().slice(0, 6)}@example.test`);
    const found = (await admin.get(`/admin/users?search=${target.user.email!.slice(0, 14)}`)).body.data;
    expect(found.items.map((u: any) => u.id)).toContain(target.user.id);
    const detail = await admin.get(`/admin/users/${target.user.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data).toMatchObject({ id: target.user.id, role: "CANDIDATE", status: "ACTIVE", counts: { practiceSubmissions: 0 } });
    expect(detail.body.data.activeSessions).toHaveLength(1);
    expect(JSON.stringify(detail.body)).not.toMatch(/tokenHash|authSubject|passwordHash|ipAddress|userAgent/);
    expect((await admin.get(`/admin/users/${randomUUID()}`)).status).toBe(404);
    expect((await admin.get("/admin/users?role=WIZARD")).status).toBe(400);
  });

  it("changes a role with a reason, one audit row, and refuses a self change", async () => {
    const target = await w.signIn("CANDIDATE");
    expect((await admin.send("patch", `/admin/users/${target.user.id}/role`, { role: "ADMIN" })).status).toBe(400); // no reason
    const count = await auditCount(w, { action: "user.role.change" });
    const done = await admin.send("patch", `/admin/users/${target.user.id}/role`, { role: "ADMIN", reason: "Joins the operations team" });
    expect(done.status).toBe(200); expect(done.body.data.role).toBe("ADMIN");
    expect(await auditCount(w, { action: "user.role.change" })).toBe(count + 1);
    expect((await admin.send("patch", `/admin/users/${target.user.id}/role`, { role: "ADMIN", reason: "again please" })).body.error.code).toBe("ROLE_UNCHANGED");
    expect((await admin.send("patch", `/admin/users/${admin.user.id}/role`, { role: "CANDIDATE", reason: "stepping down" })).body.error.code).toBe("CANNOT_CHANGE_OWN_ROLE");
    expect(await auditCount(w, { action: "user.role.change" })).toBe(count + 1);
    await w.prisma.user.update({ where: { id: target.user.id }, data: { role: "CANDIDATE" } });
  });

  it("suspends an account at once, revokes its sessions, and restores it", async () => {
    const target = await w.signIn("CANDIDATE");
    expect((await target.get("/users/me")).status).toBe(200);
    const count = await auditCount(w, { action: "user.suspend" });
    const done = await admin.send("post", `/admin/users/${target.user.id}/suspend`, { reason: "Abusive behaviour in contest" });
    expect(done.body.data).toMatchObject({ status: "SUSPENDED", sessionsRevoked: 1 });
    expect(await auditCount(w, { action: "user.suspend" })).toBe(count + 1);
    expect((await target.get("/users/me")).status).toBeGreaterThanOrEqual(401);
    expect(await w.prisma.refreshSession.count({ where: { userId: target.user.id, revokedAt: null } })).toBe(0);
    expect((await admin.send("post", `/admin/users/${target.user.id}/suspend`, { reason: "twice over" })).body.error.code).toBe("STATUS_UNCHANGED");
    expect((await admin.send("post", `/admin/users/${admin.user.id}/suspend`, { reason: "myself please" })).body.error.code).toBe("CANNOT_CHANGE_OWN_STATUS");
    expect((await admin.send("post", `/admin/users/${target.user.id}/suspend`, { reason: "no" })).status).toBe(400);
    const restored = await admin.send("post", `/admin/users/${target.user.id}/restore`, { reason: "Appeal accepted" });
    expect(restored.body.data.status).toBe("ACTIVE");
    expect(await auditCount(w, { action: "user.restore", targetId: target.user.id })).toBe(1);
  });
});

describe("the last administrator", () => {
  beforeAll(async () => { await w.prisma.user.updateMany({ data: { role: "CANDIDATE" } }); });

  it("cannot be demoted or suspended, and a second administrator frees the first", async () => {
    const a = await w.signIn("ADMIN"); const b = await w.signIn("ADMIN");
    await expect(setRole(w.prisma, { userId: a.user.id, role: "CANDIDATE", actor: CLI_ACTOR, selfCheck: false })).resolves.toMatchObject({ role: "CANDIDATE" });
    // b is now the only administrator
    await expect(setRole(w.prisma, { userId: b.user.id, role: "CANDIDATE", actor: CLI_ACTOR, selfCheck: false })).rejects.toMatchObject({ code: "LAST_ADMIN" });
    await expect(setStatus(w.prisma, { userId: b.user.id, status: "SUSPENDED", actor: CLI_ACTOR, reason: "should be refused" })).rejects.toMatchObject({ code: "LAST_ADMIN" });
    expect((await findUser(w.prisma, b.user.email!))).toMatchObject({ role: "ADMIN", status: "ACTIVE" });
    expect(await auditCount(w, { action: "user.suspend", targetId: b.user.id })).toBe(0);
    // promote someone else through the API, and now b may be suspended by them
    const c = await w.signIn("CANDIDATE");
    expect((await b.send("patch", `/admin/users/${c.user.id}/role`, { role: "ADMIN", reason: "second administrator" })).status).toBe(200);
    expect((await c.send("post", `/admin/users/${b.user.id}/suspend`, { reason: "now allowed to" })).status).toBe(200);
    // c is last again, and the API cannot remove them either: nobody else is left to act
    await expect(setRole(w.prisma, { userId: c.user.id, role: "CANDIDATE", actor: CLI_ACTOR, selfCheck: false })).rejects.toBeInstanceOf(AdminError);
  });

  it("lets only one of two simultaneous demotions through", async () => {
    await w.prisma.user.updateMany({ data: { role: "CANDIDATE" } });
    const a = await w.signIn("ADMIN"); const b = await w.signIn("ADMIN");
    const results = await Promise.allSettled([
      setRole(w.prisma, { userId: a.user.id, role: "CANDIDATE", actor: CLI_ACTOR, selfCheck: false }),
      setRole(w.prisma, { userId: b.user.id, role: "CANDIDATE", actor: CLI_ACTOR, selfCheck: false })
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await w.prisma.user.count({ where: { role: "ADMIN", status: "ACTIVE" } })).toBe(1);
  });

  it("the grant command's rules: finds by email or id, grants, records it as cli, and cannot create ambiguity", async () => {
    await w.prisma.user.updateMany({ data: { role: "CANDIDATE" } });
    const person = await w.signIn("CANDIDATE", "Grant.Me@Example.test");
    expect((await findUser(w.prisma, "grant.me@example.test"))?.id).toBe(person.user.id);
    expect(await findUser(w.prisma, "nobody@example.test")).toBeNull();
    await setRole(w.prisma, { userId: person.user.id, role: "ADMIN", actor: CLI_ACTOR, selfCheck: false, reason: "admin:grant command" });
    const row = await w.prisma.adminAuditLog.findFirstOrThrow({ where: { action: "user.role.change", targetId: person.user.id } });
    expect(row).toMatchObject({ actorId: null, actorLabel: "cli", reason: "admin:grant command" });
    await w.signIn("CANDIDATE", "dup@example.test"); await w.signIn("CANDIDATE", "dup@example.test");
    await expect(findUser(w.prisma, "dup@example.test")).rejects.toMatchObject({ code: "AMBIGUOUS_USER" });
  });
});
