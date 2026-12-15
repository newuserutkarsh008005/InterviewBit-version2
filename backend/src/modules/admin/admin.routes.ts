/*
 * Administration: read-only views of the effective configuration, and inspection and retry of AI evaluations. Administrators only (UserRole ADMIN).
 * Settings are environment variables and versioned constants in code (decision D10), so nothing here changes a setting: a change is a redeploy.
 * There is therefore no audit table; the one action, an evaluation retry, is written to the server log with the administrator's id.
 */
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, guards } from "../../common/http.js";
import { requireRole } from "../auth/auth.middleware.js";
import { AiEvaluationError, AiEvaluationService } from "../ai/evaluation/evaluation.service.js";
import { evaluationProvider } from "../ai/evaluation/evaluation.routes.js";
import { INTERVIEW_EVALUATION_VERSION, PRACTICE_EVALUATION_VERSION, PROMPT_VERSION } from "../ai/evaluation/schema.js";
import { DISCLOSURE_VERSION, FOCUS_POLICY, LIMITS } from "../behaviour/policy.js";
import { STRESS_POLICY } from "../interviews/metrics.js";
import { STRESS_MAX_SET_ASIDE, STRESS_SELECTION_POLICY, STRESS_STAGES } from "../interviews/stages.js";
import { INTERRUPTION_POLICY } from "../interviews/timeout.js";
import { STRESS_SCORING_VERSION } from "../stress/scoring.js";

const CHANGE_PROCESS = "Settings are environment variables and versioned constants in code. Changing one needs a configuration change and a redeploy; this API only reads them.";

export function createAdminRouter(prisma: PrismaClient, env: Environment, log: (entry: Record<string, unknown>) => void = () => undefined) {
  const router = Router();
  const { auth, csrf } = guards(prisma, env);
  const admin = [auth, requireRole("ADMIN")];
  const evaluations = new AiEvaluationService(prisma, env, evaluationProvider(env));

  router.get("/admin/stress/config", ...admin, (_req, res) => {
    res.json({
      data: {
        readOnly: true, changeProcess: CHANGE_PROCESS,
        versions: { metrics: STRESS_POLICY, scoring: STRESS_SCORING_VERSION, selection: STRESS_SELECTION_POLICY, interruption: INTERRUPTION_POLICY.version, focus: FOCUS_POLICY.version, monitoringDisclosure: DISCLOSURE_VERSION },
        durationSec: { default: 2700, min: 300, max: 7200 },
        stages: STRESS_STAGES.map(({ number, name, difficulty, from, to }) => ({ number, name, difficulty, fromFraction: from, toFraction: to })),
        skipLimit: STRESS_MAX_SET_ASIDE,
        interruptions: { perInterruptionMaxSec: INTERRUPTION_POLICY.perInterruptionMaxSec, perSessionMaxSec: INTERRUPTION_POLICY.perSessionMaxSec },
        monitoring: { limits: LIMITS },
        focus: { provisional: FOCUS_POLICY.provisional, start: FOCUS_POLICY.start, halfLifeMs: FOCUS_POLICY.halfLifeMs, maxReportDelayMs: FOCUS_POLICY.maxReportDelayMs, penalties: FOCUS_POLICY.penalties }
      }
    });
  });

  router.get("/admin/ai/config", ...admin, async (_req, res) => {
    let usage: unknown = null;
    try { usage = await evaluations.usage(); } catch (error) { if (!(error instanceof AiEvaluationError)) throw error; }
    res.json({
      data: {
        readOnly: true, changeProcess: CHANGE_PROCESS,
        provider: { name: env.AI_PROVIDER, model: env.AI_MODEL || null, host: env.AI_BASE_URL ? new URL(env.AI_BASE_URL).host : null, apiKeyConfigured: Boolean(env.AI_API_KEY), available: evaluations.available },
        versions: { interviewEvaluation: INTERVIEW_EVALUATION_VERSION, practiceAnalysis: PRACTICE_EVALUATION_VERSION, prompt: PROMPT_VERSION },
        enabled: env.AI_EVALUATIONS_ENABLED === "true",
        budget: { perUserPerDay: env.AI_EVALUATIONS_PER_USER_PER_DAY, globalPerDay: env.AI_EVALUATIONS_GLOBAL_PER_DAY, maxInputChars: env.AI_EVALUATION_MAX_INPUT_CHARS },
        retries: { maxAttempts: env.AI_EVALUATION_MAX_ATTEMPTS, maxManualRetries: env.AI_EVALUATION_MAX_MANUAL_RETRIES },
        timing: { requestTimeoutMs: env.AI_EVALUATION_REQUEST_TIMEOUT, leaseSeconds: env.AI_EVALUATION_LEASE_SECONDS, backgroundWorker: env.JOB_PROCESSING_ENABLED === "true", pollIntervalMs: env.JOB_POLL_INTERVAL },
        usage
      }
    });
  });

  const idOk = (id: string) => z.string().uuid().safeParse(id).success;
  const run = (work: (req: any, res: any) => Promise<unknown>) => async (req: any, res: any) => {
    try { await work(req, res); }
    catch (error) {
      if (error instanceof AiEvaluationError) return void fail(res, error.status, error.code, error.message);
      throw error;
    }
  };

  router.get("/admin/evaluations/:id", ...admin, run(async (req, res) => {
    const found = idOk(String(req.params.id)) ? await evaluations.inspect(String(req.params.id)) : null;
    if (!found) return void fail(res, 404, "EVALUATION_NOT_FOUND", "Evaluation not found");
    res.json({ data: found });
  }));

  router.post("/admin/evaluations/:id/retry", auth, requireRole("ADMIN"), csrf, run(async (req, res) => {
    const found = idOk(String(req.params.id)) ? await evaluations.adminRetry(String(req.params.id)) : null;
    if (!found) return void fail(res, 404, "EVALUATION_NOT_FOUND", "Evaluation not found");
    log({ event: "admin.evaluation.retry", adminId: req.user!.id, evaluationId: found.id });
    res.json({ data: found });
  }));

  return router;
}
