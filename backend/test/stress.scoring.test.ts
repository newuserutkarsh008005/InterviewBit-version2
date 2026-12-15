import { describe, expect, it } from "vitest";
import { stressMetrics } from "../src/modules/interviews/metrics.js";
import { DIRECTION, LIMITATIONS, scoreStress, STRESS_SCORING_VERSION } from "../src/modules/stress/scoring.js";

const start = new Date("2026-01-01T10:00:00Z");
const at = (seconds: number) => new Date(start.getTime() + seconds * 1000);
const submit = (seconds: number, verdict: string) => ({ kind: "SUBMIT", status: "COMPLETED", verdict, createdAt: at(seconds) });
const interview = { startedAt: start, durationSec: 1000, configuration: { stress: { metrics: "stress-v1.1" } } };
const questions = [
  { position: 1, attempts: 3, timeSpentSec: 400, status: "SOLVED", startedAt: at(1), submissions: [submit(100, "WRONG_ANSWER"), submit(110, "WRONG_ANSWER"), submit(400, "ACCEPTED")] },
  { position: 2, attempts: 1, timeSpentSec: 500, status: "SOLVED", startedAt: at(2), submissions: [submit(900, "ACCEPTED")] },
  { position: 3, attempts: 0, timeSpentSec: 0, status: "SKIPPED", startedAt: null, submissions: [] }
];
const focus = (score: number | null) => ({ score, policy: "focus-v1.0", provisional: true, evaluatedAt: null, reason: score === null ? "This interview was not monitored" : null, evidence: null });
const behaviour = { monitored: true, counts: { TAB_HIDDEN: 2 }, warnings: [{}, {}] };

describe("stress-v2.0 scoring", () => {
  it("returns the five scores as independent integers and never a combined one", () => {
    const { scores, evidenceSummary } = scoreStress(interview, questions, focus(88), behaviour);
    expect(Object.keys(scores).sort()).toEqual(["clutchScore", "focusScore", "panicScore", "pressureScore", "recoveryScore"]);
    expect(scores.focusScore).toBe(88);
    for (const value of Object.values(scores)) expect(value === null || (Number.isInteger(value) && value >= 0 && value <= 100)).toBe(true);
    expect(JSON.stringify({ scores, evidenceSummary }).toLowerCase()).not.toMatch(/stress ?index|combined|overall/);
    expect(evidenceSummary.scoringVersion).toBe(STRESS_SCORING_VERSION);
  });

  it("scores pressure, recovery, clutch and panic exactly as the stress-v1.1 timing measures do", () => {
    const { scores } = scoreStress(interview, questions, focus(100), behaviour);
    const timing = stressMetrics(interview, questions);
    expect([scores.pressureScore, scores.recoveryScore, scores.clutchScore, scores.panicScore])
      .toEqual([timing.pressureScore.score, timing.recoveryScore.score, timing.clutchScore.score, timing.panicScore.score]);
    expect(scores).toMatchObject({ pressureScore: 100, recoveryScore: 100, clutchScore: 100, panicScore: 50 });
  });

  it("explains every score: its definition, direction, counts and the parameters used", () => {
    const { evidenceSummary } = scoreStress(interview, questions, focus(88), behaviour);
    for (const key of ["pressure", "panic", "recovery", "clutch"] as const) {
      expect(evidenceSummary.metrics[key]).toMatchObject({ direction: DIRECTION[key], definition: expect.any(String), numerator: expect.any(Number), denominator: expect.any(Number) });
    }
    expect(evidenceSummary.metrics.panic.direction).toBe("LOWER_IS_BETTER");
    expect(evidenceSummary.metrics.focus).toMatchObject({ policy: "focus-v1.0", provisional: true, direction: "HIGHER_IS_BETTER" });
    expect(evidenceSummary.parameters).toMatchObject({ clutchFromFraction: 0.8, rapidRetryMs: 30000 });
    expect(evidenceSummary.behaviour).toEqual({ monitored: true, counts: { TAB_HIDDEN: 2 }, warningsIssued: 2 });
    expect(evidenceSummary.context.timeManagement).toMatchObject({ questionsReached: 2 });
  });

  it("gives null, not zero, when there is no evidence, including for Focus on an unmonitored interview", () => {
    const { scores, evidenceSummary } = scoreStress(interview, [], focus(null), { monitored: false, counts: {}, warnings: [] });
    expect(Object.values(scores)).toEqual([null, null, null, null, null]);
    expect(evidenceSummary.metrics.focus.reason).toBe("This interview was not monitored");
  });

  it("does not let one score depend on another, or on the number of questions that were never reached", () => {
    const base = scoreStress(interview, questions, focus(70), behaviour).scores;
    expect(scoreStress(interview, questions, focus(10), behaviour).scores).toEqual({ ...base, focusScore: 10 });
    const padded = [...questions, ...Array.from({ length: 6 }, (_, index) => ({ position: 10 + index, attempts: 0, timeSpentSec: 0, status: "PENDING", startedAt: null, submissions: [] }))];
    expect(scoreStress(interview, padded, focus(70), behaviour).scores).toEqual(base);
  });

  it("states what the scores are not", () => {
    const text = LIMITATIONS.join(" ");
    expect(text).toMatch(/not a psychological/i);
    expect(text).toMatch(/not proof of misconduct/i);
    expect(text).toMatch(/no combined Stress Index/i);
    expect(text).toMatch(/does not affect|none of them affects|affects the coding rating/i);
  });
});
