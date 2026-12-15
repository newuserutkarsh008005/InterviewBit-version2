import { describe, expect, it, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createSubmissionRouter } from "../src/modules/submissions/submission.routes.js";
import { hasRuntimes, localProvider } from "./helpers/local-provider.js";

vi.mock("../src/modules/auth/auth.middleware.js", () => ({
  requireAuth: () => (req: any, _res: any, next: any) => { req.user = { id: "user-1" }; next(); }
}));
vi.mock("../src/middleware/security.js", () => ({ requireCsrf: () => (_req: any, _res: any, next: any) => next() }));

const run = vi.fn();
vi.mock("../src/modules/execution/onlinecompiler.provider.js", () => ({
  OnlineCompilerProviderError: class extends Error { constructor(public code: string, message: string, public statusCode = 502) { super(message); } },
  OnlineCompilerProvider: class { run = run; }
}));
// Counting an accepted submission and advancing is a transaction, covered against a real database (interview.phase2.db.test.ts).
// Here it stands in as: store the submission through the callback, report that the question closed and moved on.
let harness: { prisma: any } | null = null;
const recorded = vi.fn(async (_id: string, verdict: string, finalize: (tx: any) => Promise<unknown>) => ({
  stored: await finalize(harness!.prisma), closed: verdict === "ACCEPTED", advanced: false, nextInterviewQuestionId: null, allQuestionsClosed: false, skippedInterviewQuestionIds: []
}));
vi.mock("../src/modules/interviews/interview.service.js", async (original) => ({
  ...(await original<object>()),
  InterviewService: class { recordGradedSubmission = recorded; }
}));
const rating = vi.fn();
vi.mock("../src/modules/intelligence/rating.service.js", () => ({ RatingAndMasteryService: class { handleSubmissionCompleted = rating; } }));

const env = { EXECUTION_PROVIDER: "onlinecompiler", ONLINECOMPILER_MAX_SOURCE_BYTES: 2000, ONLINECOMPILER_MAX_TEST_CASES: 100 } as never;
const questionId = randomUUID();
const interview = () => ({ id: randomUUID(), userId: "user-1", status: "ACTIVE", expiresAt: new Date(Date.now() + 3_600_000), configuration: {} });
const testCases = [
  { position: 1, args: [1], expected: [1], isHidden: false },
  { position: 2, args: [8675309], expected: [8675309], isHidden: true }
];

function setup(overrides: { item?: any; interview?: any } = {}) {
  const current = { ...interview(), ...overrides.interview };
  const item = { id: questionId, status: "IN_PROGRESS", finishedAt: null, interview: current,
    question: { slug: "fixture", functionName: "f", signature: { returns: "integer[]" }, testCases }, ...overrides.item };
  const rows = new Map<string, any>();
  const prisma = {
    interviewQuestion: { findUnique: vi.fn().mockResolvedValue(item), update: vi.fn() },
    interview: { findUnique: vi.fn().mockResolvedValue(current) },
    codeSubmission: {
      findFirst: vi.fn(async ({ where }: any) => [...rows.values()].find((row) => row.idempotencyKey === where.idempotencyKey) ?? null),
      create: vi.fn(async ({ data }: any) => {
        if ([...rows.values()].some((row) => row.idempotencyKey === data.idempotencyKey)) throw Object.assign(new Error("unique"), { code: "P2002" });
        rows.set(data.id, data); return data;
      }),
      update: vi.fn(async ({ where, data }: any) => { const row = { ...rows.get(where.id), ...data }; rows.set(where.id, row); return row; })
    }
  };
  harness = { prisma };
  const app = express().use(express.json()).use("/submissions", createSubmissionRouter(prisma as never, env));
  const send = (body: Record<string, unknown> = {}) => request(app).post("/submissions")
    .send({ interviewQuestionId: questionId, kind: "SUBMIT", language: "python", sourceCode: "def f(a):\n    return [a]", ...body });
  return { send, prisma, rows };
}

beforeEach(() => { vi.clearAllMocks(); run.mockImplementation(localProvider.run); });

describe("refusals before any code runs", () => {
  it.each([
    ["another user's interview", { interview: { userId: "user-2" } }, 404, "INTERVIEW_QUESTION_NOT_FOUND"],
    ["a completed interview", { interview: { status: "COMPLETED" } }, 409, "INTERVIEW_NOT_ACTIVE"],
    ["a paused interview", { interview: { status: "PAUSED" } }, 409, "INTERVIEW_NOT_ACTIVE"],
    ["an expired interview", { interview: { status: "EXPIRED" } }, 409, "INTERVIEW_EXPIRED"],
    ["a closed question", { item: { finishedAt: new Date() } }, 409, "QUESTION_NOT_ACTIVE"],
    ["a question not yet reached", { item: { status: "PENDING" } }, 409, "QUESTION_NOT_ACTIVE"],
    ["a skipped question", { item: { status: "SKIPPED" } }, 409, "QUESTION_NOT_ACTIVE"],
    ["a question without tests", { item: { question: { slug: "x", functionName: "f", signature: {}, testCases: [] } } }, 422, "QUESTION_NOT_JUDGEABLE"]
  ])("rejects %s", async (_name, overrides, status, code) => {
    const { send, prisma } = setup(overrides);
    const response = await send();
    expect([response.status, response.body.error.code]).toEqual([status, code]);
    expect(run).not.toHaveBeenCalled();
    expect(prisma.codeSubmission.create).not.toHaveBeenCalled();
  });

  it("limits source size in UTF-8 bytes, not characters", async () => {
    const { send } = setup();
    expect((await send({ sourceCode: "é".repeat(1001) })).status).toBe(400);
  });

  it("no longer refuses C, C++ or Java for their language", async () => {
    for (const language of ["c", "cpp", "java"]) {
      const { send } = setup();
      expect((await send({ language })).body.error?.code, language).not.toBe("UNSUPPORTED_LANGUAGE");
    }
  });
});

describe.skipIf(!hasRuntimes)("RUN and SUBMIT", () => {
  it("RUN uses visible tests only and is not an attempt", async () => {
    const { send, prisma } = setup();
    const { body } = await send({ kind: "RUN" });
    expect(body.data).toMatchObject({ verdict: "ACCEPTED", totalTests: 1, tests: [{ position: 1, verdict: "Accepted", actual: [1] }] });
    expect(run.mock.calls[0]![0].stdin).toBe("[[1]]");
    expect(prisma.interviewQuestion.update).not.toHaveBeenCalled();
    expect(recorded).not.toHaveBeenCalled();
    expect(rating).not.toHaveBeenCalled();
  });

  it("SUBMIT runs every test and leaks nothing about hidden ones", async () => {
    const { send, prisma } = setup();
    const { body } = await send({ sourceCode: "import sys\ndef f(a):\n    print(a)\n    print(a, file=sys.stderr)\n    return [a]" });
    expect(body.data).toMatchObject({ verdict: "ACCEPTED", passedTests: 2, totalTests: 2, stdout: "Passed 2 of 2 tests", stderr: null });
    expect(body.data.tests).toEqual([{ position: 1, verdict: "Accepted" }]);
    expect(JSON.stringify(body)).not.toContain("8675309");
    expect(body.data).not.toHaveProperty("diagnostics");
    expect(recorded).toHaveBeenCalledOnce();
    expect(recorded.mock.calls[0]![1]).toBe("ACCEPTED");
    expect(body.data.advance).toMatchObject({ closed: true });
    expect(rating).toHaveBeenCalledOnce();
  });

  it("does not leak a hidden input through an error message", async () => {
    const { send } = setup();
    const { body } = await send({ sourceCode: "def f(a):\n    if a > 1:\n        raise ValueError(a)\n    return [a]" });
    expect(body.data.verdict).toBe("RUNTIME_ERROR");
    expect(JSON.stringify(body)).not.toContain("8675309");
  });

  it("returns the same result for a repeated key and runs once", async () => {
    const { send } = setup();
    const first = await send({ idempotencyKey: "k" });
    const second = await send({ idempotencyKey: "k" });
    expect(second.body.data.id).toBe(first.body.data.id);
    expect(run).toHaveBeenCalledOnce();
    expect(rating).toHaveBeenCalledOnce();
    expect((await send({ idempotencyKey: "k", sourceCode: "other" })).body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("runs concurrent duplicates once", async () => {
    const { send } = setup();
    const statuses = (await Promise.all([send({ idempotencyKey: "c" }), send({ idempotencyKey: "c" })])).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 409]);
    expect(run).toHaveBeenCalledOnce();
  });

  it("does not count an incomplete provider result as an attempt", async () => {
    const { send, prisma } = setup();
    run.mockResolvedValue({ status: "success", output: "" });
    const { body } = await send();
    expect(body.data).toMatchObject({ verdict: "INTERNAL_ERROR", status: "FAILED" });
    expect(recorded).not.toHaveBeenCalled();
    expect(rating).not.toHaveBeenCalled();
  });

  it("marks the row FAILED when the provider fails", async () => {
    const { send, rows } = setup();
    const { OnlineCompilerProviderError } = await import("../src/modules/execution/onlinecompiler.provider.js");
    run.mockRejectedValue(new OnlineCompilerProviderError("ONLINECOMPILER_TIMEOUT", "timed out", 504));
    expect((await send()).status).toBe(504);
    expect([...rows.values()][0]).toMatchObject({ status: "FAILED", verdict: "INTERNAL_ERROR" });
  });
});
