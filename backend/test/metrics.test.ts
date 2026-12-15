import { describe, expect, it } from "vitest";
import { streaks, type Attempt } from "../src/modules/analytics/activity.js";
import { stressMetrics } from "../src/modules/interviews/metrics.js";
import { rankQuestions } from "../src/modules/intelligence/selection.js";

const start = new Date("2026-01-01T10:00:00Z");
const at = (seconds: number) => new Date(start.getTime() + seconds * 1000);
const submit = (seconds: number, verdict: string) => ({ kind: "SUBMIT", status: "COMPLETED", verdict, createdAt: at(seconds) });

describe("stress measures", () => {
  const questions = [
    { position: 1, attempts: 3, timeSpentSec: 400, status: "SOLVED", submissions: [submit(100, "WRONG_ANSWER"), submit(110, "WRONG_ANSWER"), submit(400, "ACCEPTED")] },
    { position: 2, attempts: 1, timeSpentSec: 500, status: "SOLVED", submissions: [submit(900, "ACCEPTED"), { ...submit(901, "WRONG_ANSWER"), kind: "RUN" }] },
    { position: 3, attempts: 0, timeSpentSec: 0, status: "SKIPPED", submissions: [] }
  ];

  it("computes each score from submissions", () => {
    const result = stressMetrics({ startedAt: start, durationSec: 1000 }, questions);
    expect(result.pressureScore).toMatchObject({ score: 100, denominator: 1 });
    expect(result.recoveryScore).toMatchObject({ score: 100, numerator: 1, denominator: 1 });
    expect(result.clutchScore).toMatchObject({ score: 100, numerator: 1, denominator: 1 });
    expect(result.panicScore).toMatchObject({ score: 50, numerator: 1, denominator: 2 });
    expect(result.timeManagement).toMatchObject({ score: 67, timeSpentSec: 900, timeUsedRatio: 0.9 });
  });

  it("does not count paused time against the timer", () => {
    const configuration = { pauses: [{ from: at(200).toISOString(), to: at(700).toISOString() }] };
    const result = stressMetrics({ startedAt: start, durationSec: 1000, configuration }, questions);
    expect([result.pressureScore.score, result.clutchScore.score]).toEqual([null, null]);
  });

  it("reports no score without evidence", () => {
    const result = stressMetrics({ startedAt: null, durationSec: null }, []);
    expect([result.pressureScore.score, result.recoveryScore.score, result.panicScore.score]).toEqual([null, null, null]);
  });
});

describe("streaks", () => {
  const on = (date: string) => ({ kind: "SUBMIT", status: "COMPLETED", createdAt: new Date(`${date}T12:00:00Z`) }) as Attempt;
  it("counts consecutive days and ends after a missed day", () => {
    const rows = [on("2026-01-01"), on("2026-01-02"), on("2026-01-02"), on("2026-01-03"), on("2026-01-06")];
    expect(streaks(rows, new Date("2026-01-07T00:00:00Z"))).toMatchObject({ current: 1, longest: 3, activeDays: 4 });
    expect(streaks(rows, new Date("2026-01-08T00:00:00Z")).current).toBe(0);
  });
});

describe("selection", () => {
  const record = (slug: string, rating: number, pattern = "p") => ({ slug, rating, topic: "t", subtopic: "s", pattern });
  it("prefers unseen, then weak areas, then the closest rating", () => {
    const records = [record("seen-close", 1200), record("far", 1700), record("near", 1300), record("weak-far", 1900, "hard-pattern")];
    const ranked = rankQuestions(records, { targetRating: 1200, seen: new Set(["seen-close"]), weak: new Set(["hard-pattern"]) });
    expect(ranked.map((item) => item.slug)).toEqual(["weak-far", "near", "far", "seen-close"]);
  });
});
