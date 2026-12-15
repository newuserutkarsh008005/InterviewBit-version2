import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireCsrf } from "../../middleware/security.js";
import { InterviewError, InterviewService, type InterviewMode } from "./interview.service.js";
import { detailedReport } from "../reports/report.js";
import { timeoutExecutor } from "./executor.js";
import { AiEvaluationService } from "../ai/evaluation/evaluation.service.js";
import { evaluationProvider, kick } from "../ai/evaluation/evaluation.routes.js";

export function createInterviewRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const service = new InterviewService(prisma, timeoutExecutor(env));
  const evaluations = new AiEvaluationService(prisma, env, evaluationProvider(env, prisma));
  /**
   * Opening the report of a finished interview is what starts its AI evaluation (one per interview; the daily caps and the kill switch still
   * apply). It never delays or fails the report: every problem here, including a spent budget or AI being off, is ignored.
   */
  const startEvaluation = (userId: string, interviewId: string) => {
    if (!evaluations.available) return;
    evaluations.interviewEvaluation(userId, interviewId).then((found) => { if (found?.created) kick(evaluations); }).catch(() => undefined);
  };
  const notFound = (res: any) => res.status(404).json({ error: { code: "INTERVIEW_NOT_FOUND", message: "Interview not found" } });
  router.param("id", (_req, res, next, id) => (z.string().uuid().safeParse(id).success ? next() : void notFound(res)));

  router.post("/", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), async (req, res) => {
    const schema = z.object({
      mode: z.enum(["ADAPTIVE", "COMPANY", "STRESS"]),
      durationSec: z.coerce.number().int().min(300).max(7200).optional(),
      companySlug: z.string().min(1).max(100).optional()
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_INTERVIEW_REQUEST", message: "Invalid interview request", details: parsed.error.issues } });
      return;
    }
    try {
      const durationSec = parsed.data.durationSec ?? (parsed.data.mode === "STRESS" ? 2700 : 3600);
      const result = await service.create(req.user!.id, parsed.data.mode as InterviewMode, durationSec, parsed.data.companySlug);
      if (result.conflict) {
        res.status(409).json({ error: { code: "ACTIVE_INTERVIEW_EXISTS", message: "An interview is already active", interviewId: (result.interview as any).id } });
        return;
      }
      res.status(201).json({ data: await service.get(req.user!.id, (result.interview as any).id) });
    } catch (error) {
      if (error instanceof InterviewError) return void res.status(error.status).json({ error: { code: error.code, message: error.message } });
      res.status(500).json({ error: { code: "INTERVIEW_CREATE_FAILED", message: "Could not create interview" } });
    }
  });

  router.get("/", requireAuth(prisma, env), async (req, res) => {
    const page = Math.max(1, Math.trunc(Number(req.query.page)) || 1);
    const limit = Math.min(100, Math.max(1, Math.trunc(Number(req.query.limit)) || 20));
    const filter = z.object({
      mode: z.enum(["ADAPTIVE", "COMPANY", "STRESS"]).optional(),
      status: z.enum(["CREATED", "ACTIVE", "PAUSED", "COMPLETED", "ABANDONED", "EXPIRED"]).optional()
    }).safeParse(req.query);
    if (!filter.success) return void res.status(400).json({ error: { code: "INVALID_REQUEST", message: "Invalid request", details: filter.error.issues } });
    res.json({ data: await service.history(req.user!.id, page, limit, filter.data) });
  });

  router.get("/:id", requireAuth(prisma, env), async (req, res) => {
    const interview = await service.get(req.user!.id, String(req.params.id));
    if (!interview) {
      res.status(404).json({ error: { code: "INTERVIEW_NOT_FOUND", message: "Interview not found" } });
      return;
    }
    res.json({ data: interview });
  });

  const read = (load: (userId: string, id: string) => Promise<unknown>) => async (req: any, res: any) => {
    try {
      const data = await load(req.user!.id, String(req.params.id));
      if (data === null) return void notFound(res);
      res.json({ data });
    } catch (error) {
      if (!(error instanceof InterviewError)) throw error;
      res.status(error.status).json({ error: { code: error.code, message: error.message } });
    }
  };

  router.get("/:id/report", requireAuth(prisma, env), read(async (user, id) => {
    const report = await detailedReport(service, user, id);
    if (report) startEvaluation(user, id);
    return report;
  }));
  // Content appears only for questions that have been reached; the rest are listed by position and status.
  router.get("/:id/questions", requireAuth(prisma, env), read(async (user, id) => (await service.get(user, id))?.questions ?? null));

  router.get("/:id/questions/:questionId", requireAuth(prisma, env), async (req, res) => {
    const interview = await service.get(req.user!.id, String(req.params.id));
    const item = interview?.questions.find((entry: any) => entry.id === String(req.params.questionId));
    if (!item) return void res.status(404).json({ error: { code: "QUESTION_NOT_FOUND", message: "Question not found" } });
    if (!("question" in item)) return void res.status(403).json({ error: { code: "QUESTION_NOT_REVEALED", message: "This question has not been reached yet" } });
    res.json({ data: item });
  });

  /* The server's clock is the only clock: time spent paused is not counted. */
  router.get("/:id/timer", requireAuth(prisma, env), read(async (user, id) => {
    const interview = await service.get(user, id);
    if (!interview) return null;
    const running = interview.remainingSec !== null && interview.durationSec !== null;
    return {
      status: interview.status, durationSec: interview.durationSec, remainingSec: interview.remainingSec, expiresAt: interview.expiresAt,
      elapsedSec: running ? interview.durationSec! - interview.remainingSec! : interview.questions.reduce((sum: number, item: any) => sum + item.timeSpentSec, 0),
      paused: interview.status === "PAUSED", serverTime: new Date().toISOString()
    };
  }));

  router.get("/:id/summary", requireAuth(prisma, env), read((user, id) => service.summary(user, id)));
  router.get("/:id/stress", requireAuth(prisma, env), read((user, id) => service.stress(user, id)));
  router.get("/:id/active-question", requireAuth(prisma, env), read(async (user, id) => {
    const interview = await service.get(user, id);
    if (!interview) return null;
    const current = ["ACTIVE", "PAUSED"].includes(interview.status)
      ? interview.questions.find((item: any) => item.startedAt && !item.finishedAt && item.status !== "PENDING" && item.status !== "SKIPPED")
      : undefined;
    if (!current) throw new InterviewError("NO_ACTIVE_QUESTION", "No question is being worked on", 404);
    return { interviewId: interview.id, status: interview.status, remainingSec: interview.remainingSec, expiresAt: interview.expiresAt, question: current };
  }));

  const mutate = (action: "start" | "pause" | "resume" | "next" | "complete" | "abandon") => async (req: any, res: any) => {
    try {
      const interview = await service[action](req.user!.id, String(req.params.id));
      if (!interview) return void notFound(res);
      res.json({ data: interview });
    } catch (error) {
      // Anything unexpected goes to the app's error handler, which reveals nothing.
      if (!(error instanceof InterviewError)) throw error;
      res.status(error.status).json({ error: { code: error.code, message: error.message } });
    }
  };

  // Navigation. `:questionId` is the interview question id, as in GET /:id/questions/:questionId.
  const csrf = requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me");
  const navigate = (action: "skipQuestion" | "returnToQuestion") => async (req: any, res: any) => {
    if (!z.string().uuid().safeParse(String(req.params.questionId)).success) return void res.status(404).json({ error: { code: "QUESTION_NOT_FOUND", message: "Question not found" } });
    try {
      const interview = await service[action](req.user!.id, String(req.params.id), String(req.params.questionId));
      if (!interview) return void notFound(res);
      res.json({ data: interview });
    } catch (error) {
      if (!(error instanceof InterviewError)) throw error;
      res.status(error.status).json({ error: { code: error.code, message: error.message } });
    }
  };
  router.post("/:id/questions/:questionId/skip", requireAuth(prisma, env), csrf, navigate("skipQuestion"));
  router.post("/:id/questions/:questionId/return", requireAuth(prisma, env), csrf, navigate("returnToQuestion"));

  // The latest editor contents for a question, kept so the code can be submitted if the timer runs out. Last write wins.
  const LANGUAGES = { python: "PYTHON", javascript: "JAVASCRIPT", c: "C", cpp: "CPP", java: "JAVA" } as const;
  router.put("/:id/questions/:questionId/snapshot", requireAuth(prisma, env), csrf, async (req, res) => {
    const parsed = z.object({
      language: z.enum(["c", "cpp", "java", "python", "javascript"]),
      sourceCode: z.string().max(env.ONLINECOMPILER_MAX_SOURCE_BYTES).refine((code) => Buffer.byteLength(code, "utf8") <= env.ONLINECOMPILER_MAX_SOURCE_BYTES, "Source code is too large")
    }).safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: { code: "INVALID_SNAPSHOT", message: "Invalid snapshot", details: parsed.error.issues } });
    if (!z.string().uuid().safeParse(String(req.params.questionId)).success) return void res.status(404).json({ error: { code: "QUESTION_NOT_FOUND", message: "Question not found" } });
    try {
      const saved = await service.saveSnapshot(req.user!.id, String(req.params.id), String(req.params.questionId), { language: LANGUAGES[parsed.data.language], sourceCode: parsed.data.sourceCode });
      if (!saved) return void notFound(res);
      res.json({ data: saved });
    } catch (error) {
      if (!(error instanceof InterviewError)) throw error;
      res.status(error.status).json({ error: { code: error.code, message: error.message } });
    }
  });

  router.post("/:id/start", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), mutate("start") as any);
  router.post("/:id/pause", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), mutate("pause") as any);
  router.post("/:id/resume", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), mutate("resume") as any);
  router.post("/:id/next", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), mutate("next") as any);
  router.post("/:id/complete", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), mutate("complete") as any);
  router.post("/:id/abandon", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), mutate("abandon") as any);

  return router;
}
