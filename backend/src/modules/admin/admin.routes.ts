/*
 * Administration: read-only views of the effective configuration, and inspection and retry of AI evaluations. Administrators only (UserRole ADMIN).
 * Settings are environment variables and versioned constants in code (decision D10). The one exception is the short list of runtime switches in
 * settings.ts (voice interviews, contests, site analytics): the environment is their default and an administrator may override them there.
 * Every administrator write, including an evaluation retry, is recorded in the audit log (audit.ts). The other admin routes live beside this file:
 * admin.core (switches, audit log, users), admin.contests, admin.questions, admin.companies, admin.operations.
 */
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { fail, guards } from "../../common/http.js";
import { requireRole } from "../auth/auth.middleware.js";
import { actorOf, audited } from "./audit.js";
import { createAdminCoreRouter } from "./admin.core.routes.js";
import { createAdminOpsRouter } from "./ops.routes.js";
import { createAdminContestsRouter } from "../contests/admin.contests.routes.js";
import { createAdminQuestionsRouter } from "../questions/admin.questions.routes.js";
import { createSiteAdminRouter } from "../site/site.routes.js";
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
  const evaluations = new AiEvaluationService(prisma, env, evaluationProvider(env, prisma));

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
    await audited(prisma, actorOf(req), { action: "evaluation.retry", targetType: "ai_evaluation", targetId: found.id, summary: `Retried AI evaluation ${found.id}` }, async () => undefined);
    res.json({ data: found });
  }));

  router.use(createAdminCoreRouter(prisma, env));
  router.use(createSiteAdminRouter(prisma, env));
  router.use(createAdminContestsRouter(prisma, env));
  router.use(createAdminQuestionsRouter(prisma, env));
  router.use(createAdminOpsRouter(prisma, env));

  return router;
}
