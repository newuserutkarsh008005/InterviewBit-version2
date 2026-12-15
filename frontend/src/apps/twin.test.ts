import { describe, expect, it } from "vitest";
import { attemptsBeforeSolve, failureBreakdown, graded, hourHistogram, hourLabel, languageShare, peakWindow, recurring, repeatedFailures } from "./twin.ts";
import type { Submission } from "../services/learning.ts";

let n = 0;
const row = (over: Partial<Submission>): Submission => ({ id: String(n++), kind: "SUBMIT", language: "PYTHON", sourceCode: "", status: "COMPLETED", verdict: "ACCEPTED", passedTests: null, totalTests: null, runtimeMs: null, memoryKb: null, createdAt: "2026-12-10T10:00:00Z", stdout: null, stderr: null, compileOutput: null, ...over });

describe("graded attempts", () => {
  it("excludes runs, unjudged rows and the platform's own errors", () => {
    expect(graded([row({}), row({ kind: "RUN" }), row({ verdict: null }), row({ verdict: "INTERNAL_ERROR" }), row({ verdict: "WRONG_ANSWER" })])).toHaveLength(2);
  });
});

describe("mistakes", () => {
  const rows = [row({ verdict: "WRONG_ANSWER" }), row({ verdict: "WRONG_ANSWER" }), row({ verdict: "WRONG_ANSWER" }), row({ verdict: "TIME_LIMIT_EXCEEDED" }), row({ verdict: "ACCEPTED" })];
  it("counts failures by verdict with shares of all failures", () => {
    const b = failureBreakdown(rows);
    expect(b.map((f) => [f.verdict, f.count])).toEqual([["WRONG_ANSWER", 3], ["TIME_LIMIT_EXCEEDED", 1]]);
    expect(b[0]!.share).toBe(0.75);
    expect(failureBreakdown([row({})])).toEqual([]);
  });
  it("calls a mistake recurring only at the stated threshold", () => {
    expect(recurring(failureBreakdown(rows), 3).map((f) => f.verdict)).toEqual(["WRONG_ANSWER"]);
    expect(recurring(failureBreakdown(rows), 4)).toEqual([]);
  });
  it("finds problems with repeated failures, using rows that carry a slug", () => {
    const r = [...Array(3).fill(0).map(() => row({ questionSlug: "a", verdict: "WRONG_ANSWER" })), row({ questionSlug: "a" }), ...Array(4).fill(0).map(() => row({ questionSlug: "b", verdict: "RUNTIME_ERROR" })), row({ verdict: "WRONG_ANSWER" })];
    expect(repeatedFailures(r, 3)).toEqual([{ slug: "b", failures: 4, solved: false }, { slug: "a", failures: 3, solved: true }]);
  });
});

describe("habits", () => {
  it("bins graded submissions by hour, with accepted counted inside", () => {
    const bins = hourHistogram([row({ verdict: "ACCEPTED" }), row({ verdict: "WRONG_ANSWER" }), row({ kind: "RUN" })], () => 14);
    expect(bins).toHaveLength(24);
    expect(bins[14]).toEqual({ hour: 14, submissions: 2, accepted: 1 });
    expect(bins.reduce((x, b) => x + b.submissions, 0)).toBe(2);
  });
  it("finds the busiest window, wrapping past midnight, and refuses to call a handful of rows a habit", () => {
    const bins = Array.from({ length: 24 }, (_, hour) => ({ hour, submissions: 0, accepted: 0 }));
    bins[23]!.submissions = 6; bins[0]!.submissions = 4; bins[1]!.submissions = 1;
    expect(peakWindow(bins, 3, 10)).toEqual({ from: 23, to: 2, submissions: 11, total: 11 });
    expect(peakWindow(bins, 3, 50)).toBeNull();
    expect(hourLabel(7)).toBe("07:00");
  });
  it("shares languages among graded attempts", () => {
    const s = languageShare([row({ language: "PYTHON" }), row({ language: "python" }), row({ language: "JAVASCRIPT" }), row({ kind: "RUN", language: "C" })]);
    expect(s.map((x) => [x.language, x.count])).toEqual([["python", 2], ["javascript", 1]]);
    expect(languageShare([])).toEqual([]);
  });
  it("counts attempts up to the first accepted one, per problem", () => {
    const at = (m: number) => `2026-12-10T10:0${m}:00Z`;
    const r = [row({ questionSlug: "a", verdict: "WRONG_ANSWER", createdAt: at(1) }), row({ questionSlug: "a", verdict: "ACCEPTED", createdAt: at(2) }), row({ questionSlug: "b", verdict: "ACCEPTED", createdAt: at(1) }), row({ questionSlug: "c", verdict: "WRONG_ANSWER", createdAt: at(1) })];
    expect(attemptsBeforeSolve(r)).toEqual({ solved: 2, firstTry: 1, mean: 1.5 });
    expect(attemptsBeforeSolve([])).toEqual({ solved: 0, firstTry: 0, mean: null });
  });
});
