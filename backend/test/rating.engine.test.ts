import { describe, expect, it } from "vitest";
import { benchmarkFor } from "../src/modules/intelligence/rating/benchmarks.js";
import {
  bestAttempt, DIFFICULTY_POINTS, ELO, expectedScore, FACTORS, PRACTICE_IMPROVEMENT, practiceImprovement, ratingTransition, scorePerformance, SUBMISSION_EFFICIENCY, tierFor, WEIGHTS,
  type Attempt, type ScoreInput
} from "../src/modules/intelligence/rating/engine.js";

let clock = 0;
const attempt = (passed: number, total = 10, extra: Partial<Attempt> = {}): Attempt => ({
  passedTests: passed, totalTests: total, verdict: passed === total ? "ACCEPTED" : "WRONG_ANSWER",
  runtimeMs: null, memoryKb: null, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, clock++)), ...extra
});
const none = { expectedTimeSec: null, runtimeMs: null, memoryKb: null, version: "test-none" };
const score = (attempts: Attempt[], extra: Partial<ScoreInput> = {}) =>
  scorePerformance({ attempts, difficulty: "MEDIUM", language: "python", actualTimeSec: null, benchmarks: none, ...extra });
const full = { expectedTimeSec: 600, runtimeMs: 100, memoryKb: 10_000, version: "test-full" };

describe("formula", () => {
  it("has the approved weights, which sum to 1", () => {
    expect(WEIGHTS).toEqual({ correctness: 0.45, difficulty: 0.15, timeEfficiency: 0.10, submissionEfficiency: 0.10, runtimeEfficiency: 0.08, memoryEfficiency: 0.07, debugging: 0.05 });
    expect(Object.values(WEIGHTS).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    expect(FACTORS).toHaveLength(7);
  });

  it("scores a flawless, fully benchmarked first-try Hard solution as 100", () => {
    const result = score([attempt(10, 10, { runtimeMs: 50, memoryKb: 5000 })], { difficulty: "HARD", actualTimeSec: 300, benchmarks: full });
    // Debugging is not applicable (nothing failed), so the other six weights are scaled to sum to 1.
    expect(result.factors.debugging.status).toBe("not_applicable");
    expect(result.performanceScore).toBe(100);
  });

  it("applies the exact weights when every factor is available", () => {
    // Fail first (50%), then accept; Medium; time = expected; runtime = 2x benchmark; memory = 4x benchmark.
    const result = score([attempt(5), attempt(10, 10, { runtimeMs: 200, memoryKb: 40_000 })], { actualTimeSec: 600, benchmarks: full });
    const f = Object.fromEntries(FACTORS.map((factor) => [factor, result.factors[factor].value]));
    expect(f).toEqual({ correctness: 100, difficulty: 65, timeEfficiency: 100, submissionEfficiency: 85, runtimeEfficiency: 50, memoryEfficiency: 25, debugging: 100 });
    const expected = 0.45 * 100 + 0.15 * 65 + 0.10 * 100 + 0.10 * 85 + 0.08 * 50 + 0.07 * 25 + 0.05 * 100;
    expect(result.performanceScore).toBeCloseTo(expected, 2);
    expect(result.unavailableFactors).toEqual([]);
  });
});

describe("correctness and the difficulty gate", () => {
  it("normalises correctness from the best attempt", () => {
    expect(score([attempt(3), attempt(7), attempt(5)]).factors.correctness.value).toBe(70);
  });

  it("gives difficulty credit only at 70% correctness or more", () => {
    expect(score([attempt(6)], { difficulty: "HARD" }).factors.difficulty.value).toBe(0);
    expect(score([attempt(7)], { difficulty: "HARD" }).factors.difficulty.value).toBe(100);
    expect(score([attempt(7)], { difficulty: "EASY" }).factors.difficulty.value).toBe(30);
    expect(DIFFICULTY_POINTS).toEqual({ EASY: 30, MEDIUM: 65, HARD: 100 });
  });
});

describe("submission efficiency", () => {
  const failures = (n: number) => score([...Array.from({ length: n }, () => attempt(0)), attempt(10)]).factors.submissionEfficiency.value;
  it("maps failed graded submissions before acceptance", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(failures)).toEqual([100, 85, 70, 50, 25, 25, 25]);
    expect(SUBMISSION_EFFICIENCY).toEqual([100, 85, 70, 50, 25]);
  });

  it("does not count failures that come after the first acceptance", () => {
    expect(score([attempt(10), attempt(2), attempt(2)]).factors.submissionEfficiency.value).toBe(100);
  });

  it("gives no credit when the question was never solved", () => {
    const result = score([attempt(8), attempt(9)]);
    expect(result.accepted).toBe(false);
    expect(result.factors.submissionEfficiency.value).toBe(0);
    expect(result.failedBeforeAcceptance).toBeNull();
  });
});

describe("debugging", () => {
  it("measures the share of the initial gap closed", () => {
    expect(score([attempt(2), attempt(6)]).factors.debugging.value).toBe(50);
    expect(score([attempt(0), attempt(5), attempt(10)]).factors.debugging.value).toBe(100);
  });
  it("is zero when attempts do not improve", () => {
    expect(score([attempt(5), attempt(3)]).factors.debugging.value).toBe(0);
  });
  it("is not applicable with one attempt or a first-try solution", () => {
    expect(score([attempt(4)]).factors.debugging.status).toBe("not_applicable");
    expect(score([attempt(10)]).factors.debugging.status).toBe("not_applicable");
  });
});

describe("benchmarks", () => {
  it("excludes factors with no benchmark and renormalises the remaining weights", () => {
    const result = score([attempt(10)]);
    expect(result.unavailableFactors).toEqual(["timeEfficiency", "runtimeEfficiency", "memoryEfficiency"]);
    expect(result.notApplicableFactors).toEqual(["debugging"]);
    const counted = result.factors.correctness.weight + result.factors.difficulty.weight + result.factors.submissionEfficiency.weight;
    expect(result.factors.correctness.effectiveWeight).toBeCloseTo(0.45 / counted, 4);
    expect(Object.values(result.factors).reduce((sum, factor) => sum + factor.effectiveWeight, 0)).toBeCloseTo(1, 3);
    expect(result.factors.debugging.effectiveWeight).toBe(0);
    // Four decimals at most: no floating-point noise in what the API returns.
    for (const factor of Object.values(result.factors)) expect(String(factor.effectiveWeight).length).toBeLessThanOrEqual(6);
    expect(result.performanceScore).toBeCloseTo((0.45 * 100 + 0.15 * 65 + 0.10 * 100) / counted, 2);
    expect(result.factors.runtimeEfficiency).toMatchObject({ status: "unavailable", value: null, contribution: null, effectiveWeight: 0 });
    expect(result.benchmarkVersion).toBe("test-none");
  });

  it("caps efficiency at 100 and scales it inversely with the measurement", () => {
    const fast = score([attempt(10, 10, { runtimeMs: 10, memoryKb: 1000 })], { actualTimeSec: 60, benchmarks: full });
    expect([fast.factors.runtimeEfficiency.value, fast.factors.memoryEfficiency.value, fast.factors.timeEfficiency.value]).toEqual([100, 100, 100]);
    const slow = score([attempt(10, 10, { runtimeMs: 400, memoryKb: 20_000 })], { actualTimeSec: 1200, benchmarks: full });
    expect([slow.factors.runtimeEfficiency.value, slow.factors.memoryEfficiency.value, slow.factors.timeEfficiency.value]).toEqual([25, 50, 50]);
  });

  it("excludes runtime when the benchmark exists but nothing was measured", () => {
    const result = score([attempt(10)], { benchmarks: { ...full, expectedTimeSec: null } });
    expect(result.factors.runtimeEfficiency.status).toBe("unavailable");
    expect(result.factors.runtimeEfficiency.detail).toMatch(/No runtime measurement/);
  });

  it("excludes time efficiency when time spent was not measured, as in practice", () => {
    const result = score([attempt(10)], { actualTimeSec: null, benchmarks: full });
    expect(result.factors.timeEfficiency).toMatchObject({ status: "unavailable" });
  });

  it("scores efficiency factors zero for an unsolved question rather than excluding them", () => {
    const result = score([attempt(5)], { actualTimeSec: 100, benchmarks: full });
    expect([result.factors.timeEfficiency.value, result.factors.runtimeEfficiency.value, result.factors.memoryEfficiency.value]).toEqual([0, 0, 0]);
  });

  it("invents no benchmark: the shipped tables are empty", () => {
    expect(benchmarkFor("expectedTimeSec", "two-sum", "python")).toBeNull();
    expect(benchmarkFor("runtimeMs", "two-sum", "python")).toBeNull();
    expect(benchmarkFor("memoryKb", "two-sum", "javascript")).toBeNull();
  });

  it("looks up a question first, then the language default", () => {
    const tables = { version: "t", expectedTimeSec: { a: 300 }, runtimeMs: { python: { a: 50, "*": 200 } }, memoryKb: {} };
    expect(benchmarkFor("expectedTimeSec", "a", "python", tables)).toBe(300);
    expect(benchmarkFor("runtimeMs", "a", "python", tables)).toBe(50);
    expect(benchmarkFor("runtimeMs", "b", "Python", tables)).toBe(200);
    expect(benchmarkFor("runtimeMs", "b", "javascript", tables)).toBeNull();
  });
});

describe("best attempt", () => {
  it("picks the highest pass rate, then accepted, then faster, then lighter, then earlier", () => {
    expect(bestAttempt([attempt(3), attempt(7), attempt(5)]).passedTests).toBe(7);
    const slow = attempt(10, 10, { runtimeMs: 300, memoryKb: 1 });
    const fast = attempt(10, 10, { runtimeMs: 100, memoryKb: 9 });
    expect(bestAttempt([slow, fast])).toBe(fast);
    const light = attempt(10, 10, { runtimeMs: 100, memoryKb: 2 });
    expect(bestAttempt([fast, light])).toBe(light);
    const first = attempt(6), second = attempt(6);
    expect(bestAttempt([second, first])).toBe(first);
  });
  it("does not let a later bad attempt lower the result", () => {
    expect(score([attempt(10), attempt(0)]).factors.correctness.value).toBe(100);
  });
  it("needs evidence", () => {
    expect(() => score([])).toThrow();
    expect(() => bestAttempt([])).toThrow();
  });
});

describe("elo-v1.0 transition", () => {
  it("moves the rating half as much for practice as for an interview question", () => {
    const input = { userRating: 1200, questionRating: 1200, performanceScore: 100 };
    const interview = ratingTransition(input), practice = ratingTransition({ ...input, practice: true });
    expect([interview.delta, interview.kFactor]).toEqual([16, 32]);
    expect([practice.delta, practice.kFactor]).toEqual([8, 16]);
    expect(ratingTransition({ userRating: 400, questionRating: 3000, performanceScore: 100, practice: true }).delta).toBeLessThanOrEqual(ELO.practiceMaxChange);
  });

  it("expects 0.5 against an equal question and more against an easier one", () => {
    expect(expectedScore(1200, 1200)).toBeCloseTo(0.5, 6);
    expect(expectedScore(1600, 1200)).toBeCloseTo(0.9091, 4);
    expect(expectedScore(1200, 1600)).toBeCloseTo(0.0909, 4);
  });

  it("moves K times the surprise", () => {
    const up = ratingTransition({ userRating: 1200, questionRating: 1200, performanceScore: 100 });
    expect(up).toMatchObject({ expectedScore: 0.5, actualScore: 1, rawChange: 16, delta: 16, ratingAfter: 1216, capped: false });
    const down = ratingTransition({ userRating: 1200, questionRating: 1200, performanceScore: 0 });
    expect(down).toMatchObject({ delta: -16, ratingAfter: 1184 });
    expect(ratingTransition({ userRating: 1200, questionRating: 1200, performanceScore: 50 }).delta).toBe(0);
  });

  it("rewards beating a hard question more than an easy one", () => {
    const hard = ratingTransition({ userRating: 1200, questionRating: 1600, performanceScore: 100 }).delta;
    const easy = ratingTransition({ userRating: 1200, questionRating: 800, performanceScore: 100 }).delta;
    expect(hard).toBe(29);
    expect(easy).toBe(3);
  });

  it("never changes by more than 30 for any input", () => {
    for (const user of [400, 1200, 3000]) for (const question of [0, 400, 1200, 3000, 5000]) for (const p of [0, 25, 50, 75, 100]) {
      expect(Math.abs(ratingTransition({ userRating: user, questionRating: question, performanceScore: p }).delta)).toBeLessThanOrEqual(ELO.maxChange);
    }
  });

  it("applies the cap when the raw change exceeds it", () => {
    // K = 32 can only exceed 30 by rounding at the extremes, so check the arithmetic directly.
    const extreme = ratingTransition({ userRating: 400, questionRating: 3000, performanceScore: 100 });
    expect(extreme.rawChange).toBeCloseTo(32, 0);
    expect(extreme.delta).toBe(30);
    expect(extreme.capped).toBe(true);
  });

  it("respects the 400 and 3000 boundaries and records the real delta", () => {
    const floor = ratingTransition({ userRating: 405, questionRating: 400, performanceScore: 0 });
    expect(floor.ratingAfter).toBe(400);
    expect(floor.delta).toBe(-5);
    const ceiling = ratingTransition({ userRating: 2995, questionRating: 3000, performanceScore: 100 });
    expect(ceiling.ratingAfter).toBe(3000);
    expect(ceiling.delta).toBe(5);
    expect(ratingTransition({ userRating: 400, questionRating: 3000, performanceScore: 0 }).delta).toBe(0);
  });

  it("is deterministic", () => {
    const input = { userRating: 1234, questionRating: 1500, performanceScore: 77.77 };
    expect(ratingTransition(input)).toEqual(ratingTransition(input));
  });
});

describe("tiers", () => {
  it("uses the approved bands", () => {
    const names = (ratings: number[]) => ratings.map((rating) => tierFor(rating).name);
    expect(names([400, 999, 1000, 1399, 1400, 1799, 1800, 2299, 2300, 3000])).toEqual(
      ["Beginner", "Beginner", "Intermediate", "Intermediate", "Advanced", "Advanced", "Expert", "Expert", "Elite", "Elite"]);
  });
  it("starts a new user (1200) in Intermediate and reports the next tier", () => {
    expect(tierFor(ELO.startRating)).toMatchObject({ name: "Intermediate", min: 1000, max: 1399, next: { name: "Advanced", at: 1400, pointsToNext: 200 } });
    expect(tierFor(3000).next).toBeNull();
  });
});

describe("practice-improvement-v1.1", () => {
  /** Replays a chain of practice attempts the way the service does: the first is the baseline, later ones may improve. */
  function chain(baseline: number, scores: number[], userRating = 1200) {
    let rating = userRating, best = baseline, credited = 0;
    const deltas: number[] = [];
    for (const score of scores) {
      const step = practiceImprovement({ userRating: rating, performanceScore: score, referenceScore: best, baselineScore: baseline, previouslyCredited: credited });
      if (!step) continue;
      deltas.push(step.delta); credited += step.delta; rating = step.ratingAfter; best = Math.max(best, score);
    }
    return { deltas, total: deltas.reduce((a, b) => a + b, 0), rating };
  }
  const one = (userRating: number, performanceScore: number, referenceScore: number, baselineScore = referenceScore, previouslyCredited = 0) =>
    practiceImprovement({ userRating, performanceScore, referenceScore, baselineScore, previouslyCredited });

  it("changes nothing unless the score improves by the threshold", () => {
    expect(PRACTICE_IMPROVEMENT.minImprovement).toBe(10);
    expect(one(1200, 84, 84)).toBeNull();
    expect(one(1200, 70, 84)).toBeNull();
    expect(one(1200, 93.99, 84)).toBeNull();
    expect(one(1200, 94, 84)).not.toBeNull();
  });

  it("credits a cumulative total, so three 10-point steps equal one 30-point step", () => {
    // Independent rounding would give round(1.6) x 3 = 6; one 30-point jump gives round(4.8) = 5.
    expect(Math.round(1.6) * 3).toBe(6);
    const steps = chain(0, [10, 20, 30]);
    expect(steps.deltas).toEqual([2, 1, 2]);
    expect(steps.total).toBe(5);
    expect(chain(0, [30]).total).toBe(5);
  });

  it("makes the chain total equal the single-jump credit for any sequence of improvements", () => {
    // Deterministic pseudo-random chains: every step beats the best so far by at least the threshold.
    let seed = 12345;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let run = 0; run < 200; run++) {
      const baseline = Math.round(next() * 30 * 100) / 100;
      const scores: number[] = [];
      let best = baseline;
      while (best + PRACTICE_IMPROVEMENT.minImprovement <= 100 && scores.length < 6) {
        best = Math.min(100, Math.round((best + PRACTICE_IMPROVEMENT.minImprovement + next() * 12) * 100) / 100);
        scores.push(best);
      }
      if (!scores.length) continue;
      const { total, deltas } = chain(baseline, scores);
      expect(deltas.every((delta) => delta > 0)).toBe(true);
      expect(total).toBe(Math.round((ELO.practiceK * (best - baseline)) / 100));
    }
  });

  it("describes each step by what it owes beyond what was credited", () => {
    const step = one(1200, 94, 84, 12, 10)!;
    expect(step).toMatchObject({ kind: "PRACTICE_IMPROVEMENT", baselinePerformanceScore: 12, referencePerformanceScore: 84, improvement: 10, cumulativeImprovement: 82, cumulativeCredit: 13, previouslyCredited: 10, rawChange: 3, delta: 3, ratingAfter: 1203, kFactor: 16 });
  });

  it("owes nothing when the cumulative credit has already been paid", () => {
    expect(one(1200, 50, 40, 0, 8)).toBeNull();       // credit round(8) = 8, already credited 8
  });

  it("is limited to 15 per question and to the rating bounds, and records what was actually credited", () => {
    expect(one(1200, 100, 0)).toMatchObject({ cumulativeCredit: 16, delta: 15, capped: true });
    const nearCeiling = one(2992, 60, 0)!;
    expect(nearCeiling).toMatchObject({ cumulativeCredit: 10, ratingAfter: 3000, delta: 8 });
    // The bounded 8 is what is recorded, so the next improvement is owed only the remainder.
    expect(one(1200, 100, 60, 0, nearCeiling.delta)).toMatchObject({ cumulativeCredit: 16, delta: 8 });
  });

  it("is deterministic", () => {
    expect(one(1500, 80, 40)).toEqual(one(1500, 80, 40));
  });
});
