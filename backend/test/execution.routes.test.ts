import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createExecutionRouter } from "../src/modules/execution/execution.routes.js";
import { bySlug, fakeQuestionDb } from "./helpers/bank.js";
import { hasRuntimes, localProvider } from "./helpers/local-provider.js";

vi.mock("../src/modules/auth/auth.middleware.js", () => ({ requireAuth: () => (_req: any, _res: any, next: any) => next() }));
vi.mock("../src/middleware/security.js", () => ({ requireCsrf: () => (_req: any, _res: any, next: any) => next() }));
const run = vi.fn();
vi.mock("../src/modules/execution/onlinecompiler.provider.js", () => ({
  OnlineCompilerProviderError: class extends Error {}, OnlineCompilerProvider: class { run = run; }
}));

const app = express().use(express.json()).use("/execution", createExecutionRouter(fakeQuestionDb(),
  { EXECUTION_PROVIDER: "onlinecompiler", ONLINECOMPILER_MAX_SOURCE_BYTES: 5000, ONLINECOMPILER_MAX_STDIN_LENGTH: 100 } as never));

describe.skipIf(!hasRuntimes)("practice run against a question", () => {
  it("sends only the visible tests", async () => {
    run.mockImplementation(localProvider.run);
    const record = bySlug("reverse-linked-list");
    const { body } = await request(app).post("/execution/run").send({ questionSlug: record.slug, language: "python", sourceCode: record.referenceSolution.python });
    const visible = record.testCases.filter((test: any) => test.isHidden === false);
    expect(body.data).toMatchObject({ verdict: "Accepted", totalTests: visible.length });
    expect(JSON.parse(run.mock.calls[0]![0].stdin)).toHaveLength(visible.length);
  });

  it("refuses questions that are not public", async () => {
    expect((await request(app).post("/execution/run").send({ questionSlug: "3sum", language: "python", sourceCode: "x" })).status).toBe(404);
  });
});
