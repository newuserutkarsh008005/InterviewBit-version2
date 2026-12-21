import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import passport from "passport";
import { rateLimit } from "express-rate-limit";
import pino from "pino";
import { createExecutionProbe } from "./modules/execution/health.js";
import { FeatureUnavailableError } from "./common/http.js";
import { createSystemRouter } from "./modules/system/system.routes.js";
import { createUserRouter } from "./modules/users/user.routes.js";
import { createCompanyRouter } from "./modules/companies/company.routes.js";
import { createPracticeRouter } from "./modules/practice/practice.routes.js";
import { createReportRouter } from "./modules/reports/report.routes.js";
import { createFocusRouter } from "./modules/focus/focus.routes.js";
import { createContestRouter, createMyContestsRouter } from "./modules/contests/contest.routes.js";
import { createCatalogRouter } from "./modules/catalog/catalog.routes.js";
import { createNotificationRouter } from "./modules/notifications/notification.routes.js";
import { createStressRouter } from "./modules/stress/stress.routes.js";
import { createIntelligenceRouter } from "./modules/intelligence/intelligence.routes.js";
import { createAnalyticsRouter } from "./modules/analytics/analytics.routes.js";
import { createProfileRouter } from "./modules/analytics/profile.routes.js";
import type { PrismaClient } from "./generated/prisma/client.js";
import type { Environment } from "./config/environment.js";
import { createAuthRouter } from "./modules/auth/auth.routes.js";
import { createExecutionRouter } from "./modules/execution/execution.routes.js";
import { createQuestionRouter } from "./modules/questions/question.routes.js";
import { createAiRouter } from "./modules/ai/ai.routes.js";
import { createEvaluationRouter } from "./modules/ai/evaluation/evaluation.routes.js";
import { createLeaderboardRouter } from "./modules/leaderboard/leaderboard.routes.js";
import { createAdminRouter } from "./modules/admin/admin.routes.js";
import { createInterviewRouter } from "./modules/interviews/interview.routes.js";
import { createBehaviourRouter } from "./modules/behaviour/behaviour.routes.js";
import { createSubmissionRouter } from "./modules/submissions/submission.routes.js";
import { createVoiceRouter } from "./modules/voice/voice.routes.js";
import { createTelemetryRouter } from "./modules/site/telemetry.routes.js";
import { createAdminEmailRouter } from "./modules/email/admin.email.routes.js";
import { createEmailRouter } from "./modules/email/unsubscribe.js";
import { createRoadmapRouter } from "./modules/roadmaps/roadmap.routes.js";
import { createProjectSubmissionRouter } from "./modules/roadmaps/submission.routes.js";
import { createOppeRouter } from "./modules/oppe/oppe.routes.js";
import { ApiMetrics } from "./modules/site/api-metrics.js";

export function createApp(prisma: PrismaClient, env: Environment) {
  const app = express();
  const metrics = new ApiMetrics(prisma);
  app.locals.apiMetrics = metrics;
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({
    origin: env.CORS_ORIGINS.split(",").map((value) => value.trim()),
    credentials: true
  }));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use(passport.initialize());
  app.use(metrics.middleware());

  const logger = pino({ level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL });
  app.use((req, res, next) => {
    const requestId = req.get("x-request-id")?.slice(0, 100) || crypto.randomUUID();
    res.setHeader("x-request-id", requestId);
    res.locals.requestId = requestId;
    const started = Date.now();
    // Path only: query strings can carry OAuth codes, and bodies and headers carry source and tokens.
    const path = req.path;
    res.on("finish", () => logger.info({ requestId, method: req.method, path, status: res.statusCode, ms: Date.now() - started }, "request"));
    next();
  });

  app.get("/health", async (_req, res) => {
    if (env.HEALTH_CHECK_ENABLED !== "true") {
      res.status(503).json({ status: "disabled" });
      return;
    }
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: "ok", database: "ok" });
    } catch {
      res.status(503).json({ status: "degraded", database: "unavailable" });
    }
  });

  const probe = createExecutionProbe(env);
  app.get("/health/live", (_req, res) => { res.json({ status: "ok" }); });
  app.get("/health/ready", async (_req, res) => {
    const started = Date.now();
    let database: { status: "up" | "down"; latencyMs: number | null } = { status: "up", latencyMs: null };
    try { await prisma.$queryRaw`SELECT 1`; database.latencyMs = Date.now() - started; } catch { database = { status: "down", latencyMs: null }; }
    const execution = await probe();
    const status = database.status === "down" ? "down" : execution.status === "unreachable" ? "degraded" : "ok";
    res.status(status === "down" ? 503 : 200).json({ status, api: { status: "up" }, database, execution, checkedAt: new Date().toISOString() });
  });

  const limiter = (limit: number) => rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => void res.status(429).json({ error: { code: "RATE_LIMITED", message: "Too many requests; try again later" } })
  });
  const max = env.RATE_LIMIT_MAX_REQUESTS;
  const general = limiter(max * 6);
  const signIn = limiter(max);
  const ai = limiter(max);
  // Shared by everything that runs code, to stay within the execution provider's free quota.
  const execution = limiter(Math.max(1, Math.min(20, max)));

  // Analytics beacons are small and frequent, so they have their own ceiling and never use up a person's general allowance.
  app.use("/api/v1/telemetry", limiter(max * 3), createTelemetryRouter(prisma, env));
  // Administrator writes are rare and powerful, so they have their own ceiling on top of the general one.
  const adminWrites = limiter(Math.max(1, max * 2));
  app.use("/api/v1/admin", (req, res, next) => (req.method === "GET" || req.method === "HEAD" ? next() : adminWrites(req, res, next)));
  app.use("/api/v1", general);
  // Event batches are small and frequent, so they get their own ceiling (one batch every few seconds for a long session), on top of the general one.
  app.post("/api/v1/interviews/:id/behavior-events", limiter(max * 3));
  // Asking for an AI evaluation spends a paid or quota-limited call, so the requests that can start one are limited tightly.
  // Every voice turn, reaction and report spends AI quota. Code events are frequent, so they get a higher ceiling.
  app.post(["/api/v1/voice-interviews", "/api/v1/voice-interviews/:id/turns", "/api/v1/voice-interviews/:id/turns/stream", "/api/v1/voice-interviews/:id/finish"], limiter(Math.max(1, Math.min(60, max * 2))));
  app.post("/api/v1/voice-interviews/:id/code-events", limiter(max * 3));
  // Speech is one request per sentence, so it has its own, higher ceiling.
  app.post("/api/v1/voice-interviews/:id/speak", limiter(max * 4));
  app.post(["/api/v1/interviews/:id/ai-evaluation/retry", "/api/v1/questions/:slug/ai-analysis"], limiter(Math.max(1, Math.min(10, max))));
  // Handing in a project starts an AI review and several GitHub requests, so it is limited like the other AI calls.
  app.post("/api/v1/roadmaps/:slug/tasks/:task/submissions", limiter(Math.max(1, Math.min(10, max))));
  app.use(["/api/v1/auth/google", "/api/v1/auth/refresh", "/api/v1/auth/logout"], signIn);
  // Only requests that run code count: reading history does not spend the quota.
  app.post(["/api/v1/execution/run", "/api/v1/submissions", "/api/v1/practice/submissions", "/api/v1/contests/:id/submit", "/api/v1/oppe/questions/:slug/run", "/api/v1/oppe/admin/questions"], execution);
  // An export reads everything the account holds, so it is limited more tightly than ordinary reads.
  app.get("/api/v1/users/me/export", limiter(Math.max(1, Math.min(5, max))));

  app.use("/api/v1", createSystemRouter(prisma, env));
  app.use("/api/v1", createRoadmapRouter(prisma, env));
  app.use("/api/v1", createProjectSubmissionRouter(prisma, env));
  app.use("/api/v1", createEmailRouter(prisma, env));
  app.use("/api/v1", createAdminEmailRouter(prisma, env));
  app.use("/api/v1/auth", createAuthRouter(prisma, env));
  app.use("/api/v1/users", createUserRouter(prisma, env));
  app.use("/api/v1/execution", createExecutionRouter(prisma, env));
  app.use("/api/v1/questions", createQuestionRouter(env, prisma));
  app.use("/api/v1/companies", createCompanyRouter(prisma, env));
  app.use("/api/v1/practice", createPracticeRouter(prisma, env));
  app.use("/api/v1/ai", ai, createAiRouter(prisma, env));
  app.use("/api/v1/interviews", createInterviewRouter(prisma, env));
  app.use("/api/v1/interviews", createBehaviourRouter(prisma, env));
  app.use("/api/v1/submissions", createSubmissionRouter(prisma, env));
  app.use("/api/v1/voice-interviews", createVoiceRouter(prisma, env));
  app.use("/api/v1/reports", createReportRouter(prisma, env));
  app.use("/api/v1/focus", createFocusRouter(prisma, env));
  app.use("/api/v1/contests", createContestRouter(prisma, env));
  app.use("/api/v1/oppe", createOppeRouter(prisma, env));
  app.use("/api/v1", createMyContestsRouter(prisma, env));
  app.use("/api/v1", createCatalogRouter(prisma, env));
  app.use("/api/v1", createNotificationRouter(prisma, env));
  app.use("/api/v1", createStressRouter(prisma, env));
  app.use("/api/v1", createEvaluationRouter(prisma, env));
  app.use("/api/v1", createLeaderboardRouter(prisma, env));
  app.use("/api/v1", createAdminRouter(prisma, env, (entry) => logger.info(entry)));
  app.use("/api/v1", createIntelligenceRouter(prisma, env));
  app.use("/api/v1", createAnalyticsRouter(prisma, env));
  app.use("/api/v1", createProfileRouter(prisma, env));

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });

  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    const status = typeof error.status === "number" ? error.status : 500;
    // Our own "not available yet" message is meant to be read; other server errors are not.
    if (error instanceof FeatureUnavailableError) {
      res.status(503).json({ error: { code: error.code, message: error.message, requestId: res.locals.requestId } });
      return;
    }
    if (status >= 500) logger.error({ requestId: res.locals.requestId, name: error.name, code: error.code }, "request failed");
    res.status(status).json({
      error: {
        // Server-side error codes can come from the database or a library; they are not for clients.
        code: status >= 500 ? "INTERNAL_ERROR" : error.code || "BAD_REQUEST",
        message: status >= 500 ? "Internal server error" : error.message,
        // Only an explicit details object on a client error (for example when a retry is allowed) is passed on.
        ...(status < 500 && error.details && typeof error.details === "object" && { details: error.details }),
        requestId: res.locals.requestId
      }
    });
  };
  app.use(errorHandler);
  return app;
}
