import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { guards } from "../../common/http.js";
import { createAiProvider } from "./gemini.provider.js";
import { withCallLog } from "./call-log.js";

export function createAiRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  // These calls spend AI quota, so a page on another site must not be able to trigger them with a signed-in user's cookie.
  const { csrf } = guards(prisma, env);
  // A person is waiting for these answers: their own model and timeout, no hidden model switch.
  const provider = withCallLog(createAiProvider({ ...env, AI_MODEL: env.AI_ASSISTANT_MODEL || env.AI_MODEL }, { timeoutMs: env.AI_ASSISTANT_REQUEST_TIMEOUT }), prisma, "assistant");

  const explainSchema = z.object({
    kind: z.enum(["compiler", "runtime", "wrong-answer", "complexity", "concept", "hint"]),
    context: z.string().max(10000).default(""),
    question: z.string().max(5000).default("")
  });

  router.post("/explain", requireAuth(prisma, env), csrf, async (req, res) => {
    if (!provider) {
      res.status(503).json({ error: { code: "AI_DISABLED", message: "AI assistance is disabled" } });
      return;
    }
    const parsed = explainSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_AI_REQUEST", message: "Invalid AI explanation request", details: parsed.error.issues } });
      return;
    }
    try {
      const prompt = `Provide a concise, evidence-grounded explanation for a coding interview. Feedback type: ${parsed.data.kind}. Question: ${parsed.data.question}. Execution/context: ${parsed.data.context}. Never claim code verdict correctness beyond the supplied execution evidence.`;
      const result = await provider!.generate(prompt);
      res.json({ data: { kind: parsed.data.kind, explanation: result.text, deterministicVerdict: false } });
    } catch {
      res.status(502).json({ error: { code: "AI_PROVIDER_FAILURE", message: "AI provider unavailable" } });
    }
  });

  router.post("/review", requireAuth(prisma, env), csrf, async (req, res) => {
    if (!provider) {
      res.status(503).json({ error: { code: "AI_DISABLED", message: "AI assistance is disabled" } });
      return;
    }
    const schema = z.object({ language: z.enum(["c", "cpp", "java", "python", "javascript"]), sourceCode: z.string().min(1).max(200000), statement: z.string().max(5000).default("") });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_AI_REQUEST", message: "Invalid code review request", details: parsed.error.issues } });
      return;
    }
    try {
      const prompt = `Review this ${parsed.data.language} solution for readability, correctness risks, complexity, and optimization. Problem: ${parsed.data.statement}. Code:\n${parsed.data.sourceCode}\nReturn a structured summary with risk, complexity, and suggestions. Do not report a pass/fail verdict.`;
      const result = await provider!.generate(prompt);
      res.json({ data: { review: result.text, verdictSource: "deterministic-execution-only" } });
    } catch {
      res.status(502).json({ error: { code: "AI_PROVIDER_FAILURE", message: "AI provider unavailable" } });
    }
  });

  return router;
}
