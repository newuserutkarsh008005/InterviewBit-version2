import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnvironment } from "../src/config/environment.js";
import { createAiRouter } from "../src/modules/ai/ai.routes.js";
import { createAnalyticsRouter } from "../src/modules/analytics/analytics.routes.js";
import { createProfileRouter } from "../src/modules/analytics/profile.routes.js";
import { createAuthRouter } from "../src/modules/auth/auth.routes.js";
import { createCompanyRouter } from "../src/modules/companies/company.routes.js";
import { createExecutionRouter } from "../src/modules/execution/execution.routes.js";
import { createInterviewRouter } from "../src/modules/interviews/interview.routes.js";
import { createBehaviourRouter } from "../src/modules/behaviour/behaviour.routes.js";
import { createEvaluationRouter } from "../src/modules/ai/evaluation/evaluation.routes.js";
import { createLeaderboardRouter } from "../src/modules/leaderboard/leaderboard.routes.js";
import { createAdminRouter } from "../src/modules/admin/admin.routes.js";
import { createPracticeRouter } from "../src/modules/practice/practice.routes.js";
import { createQuestionRouter } from "../src/modules/questions/question.routes.js";
import { createReportRouter } from "../src/modules/reports/report.routes.js";
import { createSubmissionRouter } from "../src/modules/submissions/submission.routes.js";
import { openApiDocument, operations, toYaml } from "../src/modules/system/openapi.js";
import { createAdminEmailRouter } from "../src/modules/email/admin.email.routes.js";
import { createEmailRouter } from "../src/modules/email/unsubscribe.js";
import { createSystemRouter } from "../src/modules/system/system.routes.js";
import { createFocusRouter } from "../src/modules/focus/focus.routes.js";
import { createContestRouter, createMyContestsRouter } from "../src/modules/contests/contest.routes.js";
import { createCatalogRouter } from "../src/modules/catalog/catalog.routes.js";
import { createNotificationRouter } from "../src/modules/notifications/notification.routes.js";
import { createStressRouter } from "../src/modules/stress/stress.routes.js";
import { createIntelligenceRouter } from "../src/modules/intelligence/intelligence.routes.js";
import { createUserRouter } from "../src/modules/users/user.routes.js";
import { createAdminCoreRouter } from "../src/modules/admin/admin.core.routes.js";
import { createSiteAdminRouter } from "../src/modules/site/site.routes.js";
import { createAdminContestsRouter } from "../src/modules/contests/admin.contests.routes.js";
import { createAdminQuestionsRouter } from "../src/modules/questions/admin.questions.routes.js";
import { createAdminOpsRouter } from "../src/modules/admin/ops.routes.js";
import { createTelemetryRouter } from "../src/modules/site/telemetry.routes.js";
import { createVoiceRouter } from "../src/modules/voice/voice.routes.js";
import { createTracksRouter } from "../src/modules/tracks/tracks.routes.js";
import { createPapersRouter } from "../src/modules/tracks/papers.routes.js";
import { createAdminContentRouter } from "../src/modules/content/admin.content.routes.js";

const prisma = { $queryRaw: async () => { throw new Error("postgres://user:hunter2@host"); } } as never;
const env = loadEnvironment({ NODE_ENV: "test", CSRF_SECRET: "c", JWT_ACCESS_SECRET: "j", RATE_LIMIT_MAX_REQUESTS: "2" });

const mounted: Array<[string, express.Router]> = [
  ["", createSystemRouter(prisma, env)], ["/auth", createAuthRouter(prisma, env)], ["/users", createUserRouter(prisma, env)],
  ["/execution", createExecutionRouter(prisma, env)], ["/questions", createQuestionRouter(env, prisma)], ["/companies", createCompanyRouter(prisma, env)],
  ["/practice", createPracticeRouter(prisma, env)], ["/ai", createAiRouter(prisma, env)], ["/interviews", createInterviewRouter(prisma, env)], ["/interviews", createBehaviourRouter(prisma, env)], ["", createEvaluationRouter(prisma, env, null)], ["", createLeaderboardRouter(prisma, env)], ["", createAdminRouter(prisma, env)], ["", createAdminCoreRouter(prisma, env)], ["", createSiteAdminRouter(prisma, env)], ["", createAdminContestsRouter(prisma, env)], ["", createAdminQuestionsRouter(prisma, env)], ["", createAdminOpsRouter(prisma, env)],
  ["/submissions", createSubmissionRouter(prisma, env)], ["/voice-interviews", createVoiceRouter(prisma, env, null, null)], ["/telemetry", createTelemetryRouter(prisma, env)], ["/reports", createReportRouter(prisma, env)], ["", createAnalyticsRouter(prisma, env)], ["", createProfileRouter(prisma, env)],
  ["/focus", createFocusRouter(prisma, env)], ["/contests", createContestRouter(prisma, env)], ["", createMyContestsRouter(prisma, env)],
  ["", createCatalogRouter(prisma, env)], ["", createNotificationRouter(prisma, env)], ["", createStressRouter(prisma, env)], ["", createIntelligenceRouter(prisma, env)], ["", createEmailRouter(prisma, env)], ["", createAdminEmailRouter(prisma, env)],
  ["", createTracksRouter(prisma, env)], ["", createPapersRouter(prisma, env)], ["", createAdminContentRouter(prisma, env)]
];
// Served at the server root by the app itself, outside /api/v1.
const ROOT_ONLY = ["/health/live", "/health/ready"];

describe("API specification", () => {
  it("lists exactly the routes the server has", () => {
    const served = mounted.flatMap(([prefix, router]) => (router as any).stack.filter((layer: any) => layer.route).flatMap((layer: any) =>
      [layer.route.path].flat().flatMap((path: string) => Object.keys(layer.route.methods).map((method) => `${method} ${(prefix + path).replace(/\/$/, "").replace(/:(\w+)/g, "{$1}")}`))));
    const documented = operations.filter((op) => !ROOT_ONLY.includes(op.path)).map((op) => `${op.method} ${op.path}`);
    expect(served.sort()).toEqual(documented.sort());
  });

  it("is what docs/openapi.yaml contains", () => {
    expect(readFileSync(new URL("../docs/openapi.yaml", import.meta.url), "utf8")).toBe(toYaml(openApiDocument));
  });

  it("resolves every schema reference and gives every body an example", () => {
    const text = JSON.stringify(openApiDocument);
    for (const [, name] of text.matchAll(/#\/components\/schemas\/(\w+)/g)) expect(openApiDocument.components.schemas).toHaveProperty(name!);
    for (const operation of Object.values(openApiDocument.paths).flatMap((path) => Object.values(path))) {
      if (operation.requestBody) expect(operation.requestBody.content["application/json"].example).toBeDefined();
    }
  });
});

describe("public system endpoints", () => {
  const app = createApp(prisma, env);
  const get = (path: string) => request(app).get(`/api/v1${path}`);

  it("serves the specification and a script-free docs page", async () => {
    expect((await get("/openapi.json")).body.openapi).toBe("3.1.0");
    expect((await get("/openapi.yaml")).text).toContain('"openapi": "3.1.0"');
    const page = await get("/docs");
    expect(page.text).toContain("/api/v1/practice/submissions");
    expect(page.text).not.toContain("<script");
  });

  it("reports a database failure without details", async () => {
    const response = await get("/health");
    expect([response.status, response.body.data]).toEqual([503, { status: "degraded", database: "unavailable" }]);
    expect(response.text).not.toContain("hunter2");
    expect((await get("/health/execution")).body.data.status).toBe("disabled");
    const ready = await request(app).get("/health/ready");
    expect([ready.status, ready.body.status, ready.body.database]).toEqual([503, "down", { status: "down", latencyMs: null }]);
    expect(ready.body.execution.status).toBe("not_configured");
    expect(ready.text).not.toContain("hunter2");
    expect((await request(app).get("/health/live")).body).toEqual({ status: "ok" });
  });

  it("publishes configuration without secrets", async () => {
    const response = await get("/config");
    expect(response.body.data.features).toEqual({ googleLogin: false, codeExecution: false, ai: false });
    expect(response.text).not.toMatch(/SECRET|KEY|postgres/);
  });

  it("limits code execution and sign-in separately, but not reads", async () => {
    const limited = createApp(prisma, env);
    const run = () => request(limited).post("/api/v1/execution/run").send({});
    expect([(await run()).status, (await run()).status]).toEqual([401, 401]);
    const third = await run();
    expect([third.status, third.body.error.code]).toEqual([429, "RATE_LIMITED"]);
    expect((await request(limited).get("/api/v1/submissions")).status).toBe(401);
    for (let i = 0; i < 2; i++) await request(limited).post("/api/v1/auth/logout");
    expect((await request(limited).post("/api/v1/auth/refresh")).status).toBe(429);
  });
});
