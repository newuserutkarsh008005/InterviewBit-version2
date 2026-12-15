import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../../generated/prisma/client.js";
import type { Environment } from "../../../config/environment.js";
import { fail, guards } from "../../../common/http.js";
import { createAiProvider, type AiProvider } from "../gemini.provider.js";
import { withCallLog } from "../call-log.js";
import { AiEvaluationError, AiEvaluationService, publicEvaluation } from "./evaluation.service.js";

/** The provider for background jobs: a long timeout, and no retries inside the call because the job itself is retried with a delay. */
export const evaluationProvider = (env: Environment, prisma?: PrismaClient) => {
  const provider = createAiProvider(env, { timeoutMs: env.AI_EVALUATION_REQUEST_TIMEOUT, maxRetries: 0 });
  return prisma ? withCallLog(provider, prisma, "evaluation") : provider;
};

/** Starts work on the next due job without making the request wait. A free host may sleep between requests, so reading is also a trigger. */
export function kick(service: AiEvaluationService) {
  if (!service.available) return;
  setImmediate(() => { service.processNext().catch(() => undefined); });
}

export function createEvaluationRouter(prisma: PrismaClient, env: Environment, provider: AiProvider | null = evaluationProvider(env, prisma)) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);
  const service = new AiEvaluationService(prisma, env, provider);

  const run = (work: (req: any, res: any) => Promise<unknown>) => async (req: any, res: any) => {
    try { await work(req, res); }
    catch (error) {
      if (error instanceof AiEvaluationError) return void fail(res, error.status, error.code, error.message);
      throw error;
    }
  };
  const idOf = (req: any) => String(req.params.id);
  const validId = (req: any, res: any) => {
    if (z.string().uuid().safeParse(idOf(req)).success) return true;
    fail(res, 404, "INTERVIEW_NOT_FOUND", "Interview not found");
    return false;
  };
  const respond = (res: any, row: any) => {
    if (row.status === "PENDING" || row.status === "PROCESSING") kick(service);
    res.json({ data: publicEvaluation(row) });
  };

  // The AI review of a finished interview. The first ask creates the job (at most one per interview); every later ask reads it.
  router.get("/interviews/:id/ai-evaluation", auth, run(async (req, res) => {
    if (!validId(req, res)) return;
    const found = await service.interviewEvaluation(req.user!.id, idOf(req));
    if (!found) return void fail(res, 404, "INTERVIEW_NOT_FOUND", "Interview not found");
    respond(res, found.row);
  }));

  router.post("/interviews/:id/ai-evaluation/retry", auth, csrf, run(async (req, res) => {
    if (!validId(req, res)) return;
    const row = await service.retryInterview(req.user!.id, idOf(req));
    if (!row) return void fail(res, 404, "INTERVIEW_NOT_FOUND", "Interview not found");
    respond(res, row);
  }));

  // A short analysis of the user's latest graded practice submission to a question.
  router.get("/questions/:slug/ai-analysis", auth, run(async (req, res) => {
    const found = await service.practiceAnalysis(req.user!.id, String(req.params.slug), { create: false });
    if (!found) return void fail(res, 404, "QUESTION_NOT_FOUND", "Question not found");
    if (!found.row) return void fail(res, 404, "ANALYSIS_NOT_FOUND", "There is no analysis for your latest submission yet");
    respond(res, found.row);
  }));

  router.post("/questions/:slug/ai-analysis", auth, csrf, run(async (req, res) => {
    const found = await service.practiceAnalysis(req.user!.id, String(req.params.slug), { create: true });
    if (!found || !found.row) return void fail(res, 404, "QUESTION_NOT_FOUND", "Question not found");
    respond(res, found.row);
  }));

  return router;
}

/** The in-process poller, started by the server when JOB_PROCESSING_ENABLED is true. Returns a function that stops it. */
export function startEvaluationWorker(prisma: PrismaClient, env: Environment, log: (message: string) => void = () => undefined) {
  const service = new AiEvaluationService(prisma, env, evaluationProvider(env, prisma));
  if (env.JOB_PROCESSING_ENABLED !== "true" || !service.available) return () => undefined;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const tick = async () => {
    try { while (!stopped && (await service.processNext())) { /* keep going while jobs are due */ } }
    catch { log("AI evaluation worker error"); }
    if (!stopped) timer = setTimeout(tick, Math.max(env.JOB_POLL_INTERVAL, 5000));
  };
  timer = setTimeout(tick, env.JOB_POLL_INTERVAL);
  log("AI evaluation worker started");
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}
