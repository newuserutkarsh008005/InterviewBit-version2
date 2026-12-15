import { createServer } from "node:http";
import pino from "pino";
import * as Sentry from "@sentry/node";
import { loadEnvironment } from "./config/environment.js";
import { createPrismaClient } from "./config/database.js";
import { createApp } from "./app.js";
import { startMaintenance } from "./modules/site/maintenance.js";
import type { ApiMetrics } from "./modules/site/api-metrics.js";
import { startEvaluationWorker } from "./modules/ai/evaluation/evaluation.routes.js";

const env = loadEnvironment();
const logger = pino({ level: env.LOG_LEVEL });
const prisma = createPrismaClient(env.DATABASE_URL);
const app = createApp(prisma, env);
const server = createServer(app);

if (env.SENTRY_BACKEND_DSN) {
  Sentry.init({
    dsn: env.SENTRY_BACKEND_DSN,
    environment: env.SENTRY_ENVIRONMENT,
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
  });
}

const stopWorker = startEvaluationWorker(prisma, env, (message) => logger.info(message));
const stopMaintenance = env.JOB_PROCESSING_ENABLED === "true" ? startMaintenance(prisma, (message) => logger.info(message)) : () => undefined;
const stopMetrics = (app.locals.apiMetrics as ApiMetrics).start();

server.listen(env.PORT, () => {
  logger.info({ port: env.PORT }, "InterviewBit API started");
});

async function shutdown(signal: string) {
  logger.info({ signal }, "Graceful shutdown started");
  stopWorker();
  stopMaintenance();
  await stopMetrics().catch(() => undefined);
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
