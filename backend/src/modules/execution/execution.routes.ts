import { Router } from "express";
import { z } from "zod";
import type { Environment } from "../../config/environment.js";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireCsrf } from "../../middleware/security.js";
import { OnlineCompilerProvider, OnlineCompilerProviderError } from "./onlinecompiler.provider.js";
import { ExecutionService } from "./execution.service.js";
import type { SupportedLanguage } from "./types.js";
import { isJudgedLanguage, judge, UnjudgeableQuestionError } from "./judge.js";
import { findActive, testsFromRecord } from "../questions/bank.js";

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
      sourceCode: z.string().min(1).refine((code) => Buffer.byteLength(code, "utf8") <= env.ONLINECOMPILER_MAX_SOURCE_BYTES, "Source code is too large"),
      stdin: z.string().refine((input) => Buffer.byteLength(input, "utf8") <= env.ONLINECOMPILER_MAX_STDIN_LENGTH, "Input is too large").default(""),
      // With a slug, the function is run against that question's visible tests.
      questionSlug: z.string().max(200).optional()
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_EXECUTION_REQUEST", message: "Invalid execution request", details: parsed.error.issues } });
      return;
    }

    try {
      const { language, sourceCode, questionSlug } = parsed.data;
      if (questionSlug) {
        const question = await findActive(prisma, questionSlug);
        if (!question) {
          res.status(404).json({ error: { code: "QUESTION_NOT_FOUND", message: "Question not found" } });
          return;
        }
        if (!isJudgedLanguage(language)) {
          res.status(400).json({ error: { code: "UNSUPPORTED_LANGUAGE", message: "Questions are judged in Python, JavaScript, C++, Java and C" } });
          return;
        }
        const tests = testsFromRecord(question).filter((test: { isHidden: boolean }) => !test.isHidden);
        const judged = await judge(provider, { language, sourceCode, question, tests });
        const stdout = judged.tests.map((test) => `Test ${test.position}: ${test.verdict}${"actual" in test ? ` -> ${JSON.stringify(test.actual)}` : ""}${test.error ? ` (${test.error})` : ""}`).join("\n");
        res.json({ data: { verdict: judged.verdict, passed: judged.verdict === "Accepted", passedTests: judged.passed, totalTests: judged.total, tests: judged.tests.map(({ hidden, ...test }) => test), stdout, stderr: judged.stderr, executionTime: judged.runtimeMs, memoryUsed: judged.memoryKb } });
        return;
      }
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
      if (error instanceof UnjudgeableQuestionError) {
        res.status(422).json({ error: { code: "QUESTION_NOT_JUDGEABLE", message: "This question cannot be judged right now" } });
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
