import { Router } from "express";
import { z } from "zod";
import type { Environment } from "../../config/environment.js";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireCsrf } from "../../middleware/security.js";
import { OnlineCompilerProvider, OnlineCompilerProviderError } from "./onlinecompiler.provider.js";
import { ExecutionService } from "./execution.service.js";
import type { SupportedLanguage } from "./types.js";

export function createExecutionRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const provider = new OnlineCompilerProvider({
    baseUrl: env.ONLINECOMPILER_BASE_URL,
    apiKey: env.ONLINECOMPILER_API_KEY ?? "",
    timeoutMs: env.ONLINECOMPILER_REQUEST_TIMEOUT
  });
  const executions = new ExecutionService(provider);

  router.post("/run", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), async (req, res) => {
    if (env.EXECUTION_PROVIDER !== "onlinecompiler") {
      res.status(503).json({ error: { code: "EXECUTION_PROVIDER_DISABLED", message: "OnlineCompiler execution is not enabled" } });
      return;
    }

    const schema = z.object({
      language: z.enum(["c", "cpp", "java", "python", "javascript"]),
      sourceCode: z.string().min(1).max(env.ONLINECOMPILER_MAX_SOURCE_BYTES),
      stdin: z.string().max(env.ONLINECOMPILER_MAX_STDIN_LENGTH).default("")
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_EXECUTION_REQUEST", message: "Invalid execution request", details: parsed.error.issues } });
      return;
    }

    try {
      const results = await executions.runVisible({
        language: parsed.data.language as SupportedLanguage,
        sourceCode: parsed.data.sourceCode,
        stdin: parsed.data.stdin
      });
      res.json({ data: results[0] ?? null });
    } catch (error) {
      if (error instanceof OnlineCompilerProviderError) {
        res.status(error.statusCode).json({ error: { code: error.code, message: error.message } });
        return;
      }
      res.status(502).json({ error: { code: "EXECUTION_PROVIDER_FAILURE", message: "Code execution provider failed" } });
    }
  });

  router.get("/languages", requireAuth(prisma, env), async (_req, res) => {
    try {
      const languages = await provider.verifySupportedLanguages();
      res.json({ data: { languages } });
    } catch (error) {
      if (error instanceof OnlineCompilerProviderError) {
        res.status(error.statusCode).json({ error: { code: error.code, message: error.message } });
        return;
      }
      res.status(502).json({ error: { code: "EXECUTION_PROVIDER_FAILURE", message: "Could not verify supported languages" } });
    }
  });

  return router;
}
