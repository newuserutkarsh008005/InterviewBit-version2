import { describe, expect, it } from "vitest";
import { codingFacts, highlight, parseReport, scoreText, scoreWord, searchTranscript } from "./report.ts";

const full = {
  version: "voice-report-v1", status: "COMPLETED", summary: " Solid. ",
  scores: { communication: 4, technicalKnowledge: 3, problemSolving: null, coding: 5, overall: 4 },
  assessments: { communication: "Clear.", technicalReasoning: "Sound." },
  strengths: ["Clear"], concerns: ["Edge cases"], resumeObservations: ["Led a team"],
  evidenceQuality: { level: "SUFFICIENT", notes: ["Enough"] },
  codingResults: { question: { slug: "two-sum", title: "Two Sum", difficulty: "EASY" }, attempts: [
    { kind: "RUN", language: "PYTHON", verdict: "WRONG_ANSWER", passedTests: 1, totalTests: 3, at: "2026-01-01T00:00:00Z" },
    { kind: "SUBMIT", language: "PYTHON", verdict: "ACCEPTED", passedTests: 3, totalTests: 3 }] },
  candidateTurns: 6,
  transcript: [{ position: 1, speaker: "AI", stage: "INTRO", text: "Hello there" }, { position: 2, speaker: "CANDIDATE", stage: "INTRO", text: "Hello, I build APIs. APIs are fun." }]
};

describe("parseReport", () => {
  it("reads a full report as given, trimming text and keeping null scores null", () => {
    const r = parseReport(full);
    expect(r.status).toBe("COMPLETED"); expect(r.summary).toBe("Solid.");
    expect(r.scores).toEqual({ communication: 4, technicalKnowledge: 3, problemSolving: null, coding: 5, overall: 4 });
    expect(r.assessments).toEqual([{ label: "Communication", text: "Clear." }, { label: "Technical reasoning", text: "Sound." }]);
    expect(r.coding.question).toEqual({ title: "Two Sum", difficulty: "EASY", slug: "two-sum" });
    expect(r.coding.attempts[0]!.language).toBe("python"); expect(r.transcript).toHaveLength(2); expect(r.candidateTurns).toBe(6);
  });
  it("survives nothing, garbage and partial reports without throwing or inventing scores", () => {
    for (const bad of [undefined, null, "x", 5, [], {}, { scores: "no", transcript: "no", codingResults: 3, strengths: "a" }]) {
      const r = parseReport(bad);
      expect(Object.values(r.scores).every((v) => v === null)).toBe(true);
      expect(r.status).toBe("PARTIAL"); expect(r.strengths).toEqual([]); expect(r.transcript).toEqual([]); expect(r.coding.question).toBeNull(); expect(r.evidence.level).toBe("LIMITED");
    }
  });
  it("keeps scores within 1 to 5 and drops non-numbers", () => {
    const r = parseReport({ scores: { communication: 9, technicalKnowledge: 0, problemSolving: "4", coding: NaN } });
    expect(r.scores.communication).toBe(5); expect(r.scores.technicalKnowledge).toBe(1); expect(r.scores.problemSolving).toBeNull(); expect(r.scores.coding).toBeNull();
  });
  it("drops transcript entries without text and treats any non-AI speaker as the candidate", () => {
    const r = parseReport({ transcript: [{ text: 5 }, null, { position: 1, speaker: "X", stage: "ROLE", text: "hi" }] });
    expect(r.transcript).toEqual([{ position: 1, speaker: "CANDIDATE", stage: "ROLE", text: "hi" }]);
  });
  it("only calls a report completed when the server says so", () => expect(parseReport({ status: "PARTIAL" }).status).toBe("PARTIAL"));
});

describe("score words", () => {
  it("never turns a missing score into a number", () => { expect(scoreText(null)).toBe("No score"); expect(scoreWord(null)).toBe("Not enough evidence"); });
  it("formats whole and fractional scores", () => { expect(scoreText(4)).toBe("4 of 5"); expect(scoreText(3.7)).toBe("3.7 of 5"); expect([5, 4, 3, 2, 1].map(scoreWord)).toEqual(["Strong", "Good", "Fair", "Weak", "Very weak"]); });
});

describe("coding facts", () => {
  it("counts runs and submissions and finds the best attempt", () => {
    const f = codingFacts(parseReport(full).coding.attempts);
    expect(f).toMatchObject({ total: 2, runs: 1, submissions: 1, accepted: true });
    expect(f.best!.passedTests).toBe(3); expect(f.last!.kind).toBe("SUBMIT");
  });
  it("reports an empty history as nothing", () => expect(codingFacts([])).toEqual({ total: 0, runs: 0, submissions: 0, accepted: false, last: null, best: null }));
  it("is not accepted when no submission was accepted", () => expect(codingFacts([{ kind: "RUN", language: "python", verdict: "ACCEPTED", passedTests: 1, totalTests: 1 }]).accepted).toBe(false));
});

describe("transcript search", () => {
  const turns = parseReport(full).transcript;
  it("returns everything for an empty query", () => expect(searchTranscript(turns, "  ")).toEqual({ turns, matches: 0 }));
  it("finds turns case-insensitively and counts every match", () => {
    const r = searchTranscript(turns, "apis");
    expect(r.turns).toHaveLength(1); expect(r.matches).toBe(2);
    expect(searchTranscript(turns, "zzz")).toEqual({ turns: [], matches: 0 });
  });
  it("splits text around matches for highlighting, keeping the original case", () => {
    expect(highlight("Hello, I build APIs. APIs are fun.", "apis").map((p) => [p.text, p.match])).toEqual([["Hello, I build ", false], ["APIs", true], [". ", false], ["APIs", true], [" are fun.", false]]);
    expect(highlight("abc", "")).toEqual([{ text: "abc", match: false }]);
    expect(highlight("abc", "x")).toEqual([{ text: "abc", match: false }]);
    expect(highlight("a.b", ".")).toEqual([{ text: "a", match: false }, { text: ".", match: true }, { text: "b", match: false }]);
  });
});
