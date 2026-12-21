import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createQuestionRouter } from "../src/modules/questions/question.routes.js";
import { publicInterview, publicSubmission, visibleTests } from "../src/modules/questions/serialize.js";
import { bank, fakeQuestionDb } from "./helpers/bank.js";

const app = express().use("/questions", createQuestionRouter({} as never, fakeQuestionDb()));
const PRIVATE = ["testCases", "referenceSolution", "interviewerIntent", "skillsEvaluated", "failureModes", "commonMistakes", "acceptableApproaches",
  "difficultyDimensions", "resources", "sourceUrl", "pattern", "subPattern", "expectedOutput", "expectedTimeComplexity", "edgeCaseConcepts", "adaptiveWeight"];

function keys(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => keys(item, found));
  else if (value && typeof value === "object") for (const [key, item] of Object.entries(value)) { found.add(key); keys(item, found); }
  return found;
}
const active = bank.filter((record) => String(record.status).toUpperCase() === "ACTIVE");
const visibleCount = (record: any) => record.testCases.filter((item: any) => item.isHidden === false).length;

describe("public question API", () => {
  it("exposes no private field and only visible tests, in the list and in every detail", async () => {
    const listed = await request(app).get("/questions?limit=100");
    const responses = [...listed.body.data];
    for (const record of active) responses.push((await request(app).get(`/questions/${record.slug}`)).body.data);
    // The list is one page of at most 100; every published question is also fetched on its own.
    expect(responses.length).toBe(Math.min(active.length, 100) + active.length);
    for (const item of responses) {
      expect(PRIVATE.filter((key) => keys(item).has(key))).toEqual([]);
      expect(item.visibleTests).toHaveLength(visibleCount(active.find((record) => record.slug === item.slug)));
    }
  });

  it("does not serve inactive questions", async () => {
    const draft = bank.find((record) => record.status !== "active");
    expect((await request(app).get(`/questions/${draft.slug}`)).status).toBe(404);
  });
});

describe("serialization", () => {
  it("hides a test unless it is explicitly visible", () => {
    const tests = [{ args: [1] }, { args: [2], isHidden: null }, { args: [3], isHidden: "false" }, { args: [4], isHidden: true }, { args: [5], isHidden: false }];
    expect(visibleTests({ testCases: tests })).toEqual([{ position: 5, category: undefined, stdin: "[5]", input: null, expected: null }]);
  });

  it("builds interview responses from an allow-list", () => {
    const out = publicInterview({
      id: "i", status: "ACTIVE", userId: "u-secret", configuration: { secret: 1 }, reports: { summary: "secret" },
      questions: [{ id: "q", selectionReason: { secret: 1 }, questionRatingAtSelection: 1,
        question: { slug: "s", referenceSolution: "SECRET", interviewerIntent: "SECRET", testCases: [{ isHidden: true, args: ["SECRET"], expected: "SECRET", position: 1 }] },
        submissions: [{ id: "s1", kind: "SUBMIT", status: "COMPLETED", passedTests: 1, totalTests: 2, stdout: "SECRET", stderr: "SECRET", compileOutput: "SECRET", diagnostics: "SECRET", providerStatus: "SECRET", userId: "u-secret" }] }]
    });
    expect(JSON.stringify(out)).not.toMatch(/SECRET|secret/);
  });

  it("never returns program output for a graded submission, even from an old row", () => {
    const out = publicSubmission({ kind: "SUBMIT", status: "COMPLETED", verdict: "COMPILATION_ERROR", passedTests: 0, totalTests: 8, stdout: "SECRET", stderr: "SECRET", compileOutput: "SECRET" });
    expect(JSON.stringify(out)).not.toContain("SECRET");
  });
});
