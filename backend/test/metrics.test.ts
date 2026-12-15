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

describe("stress timeManagement: stress-v1.1 counts only the questions the candidate reached", () => {
  const v11 = { startedAt: start, durationSec: 1000, configuration: { stress: { metrics: "stress-v1.1" } } };
  const v10 = { startedAt: start, durationSec: 1000 };
  const reached = (position: number, attempts: number, status: string, extra: object = {}) =>
    ({ position, attempts, status, timeSpentSec: 60, startedAt: at(position * 10), submissions: [], ...extra });
  const unreached = (position: number) => ({ position, attempts: 0, status: "PENDING", timeSpentSec: 0, startedAt: null, submissions: [] });
  const tm = (interview: object, questions: any[]) => (stressMetrics(interview as any, questions) as any).timeManagement;

  it("defines each case: solved and submitted count for the candidate, unanswered and skipped-without-trying against, unreached neither", () => {
    const solved = reached(1, 1, "SOLVED");
    const failed = reached(2, 3, "FAILED");
    const skippedAfterTrying = reached(3, 2, "SKIPPED");
    const skippedUntried = reached(4, 0, "SKIPPED");
    const unanswered = reached(5, 0, "IN_PROGRESS");
    expect(tm(v11, [solved])).toMatchObject({ score: 100, numerator: 1, denominator: 1 });
    expect(tm(v11, [failed])).toMatchObject({ score: 100, numerator: 1, denominator: 1 });
    expect(tm(v11, [skippedAfterTrying])).toMatchObject({ score: 100, numerator: 1, denominator: 1 });
    expect(tm(v11, [skippedUntried])).toMatchObject({ score: 0, numerator: 0, denominator: 1 });
    expect(tm(v11, [unanswered])).toMatchObject({ score: 0, numerator: 0, denominator: 1 });
    expect(tm(v11, [unreached(6)])).toMatchObject({ score: null, numerator: 0, denominator: 0 });
    const mixed = tm(v11, [solved, failed, skippedAfterTrying, skippedUntried, unanswered, unreached(6)]);
    expect(mixed).toMatchObject({ score: 60, numerator: 3, denominator: 5, questionsAssigned: 6, questionsReached: 5, questionsWithSubmission: 3, questionsUnanswered: 2 });
    expect(mixed.perQuestion.map((row: any) => row.position)).toEqual([1, 2, 3, 4, 5]);
  });

  it("is not changed by questions that were assigned but never reached, however many", () => {
    const behaviour = [reached(1, 1, "SOLVED"), reached(2, 0, "SKIPPED"), reached(3, 2, "FAILED"), reached(4, 0, "IN_PROGRESS")];
    const base = tm(v11, behaviour);
    expect(base).toMatchObject({ score: 50, numerator: 2, denominator: 4 });
    for (const extra of [1, 3, 10, 40]) {
      const padded = tm(v11, [...behaviour, ...Array.from({ length: extra }, (_, index) => unreached(10 + index))]);
      expect([padded.score, padded.numerator, padded.denominator]).toEqual([base.score, base.numerator, base.denominator]);
      expect(padded.questionsAssigned).toBe(behaviour.length + extra);
    }
    // Neither can it be lifted: a question closed at the end that was never started (status SKIPPED, no attempt) does not count.
    const closedAtEnd = { position: 9, attempts: 0, status: "SKIPPED", timeSpentSec: 0, startedAt: null, submissions: [], finishedAt: at(900) };
    expect(tm(v11, [...behaviour, closedAtEnd]).denominator).toBe(4);
  });

  it("gives equal scores for equal behaviour whatever the order or the extra assignments", () => {
    const a = [reached(1, 1, "SOLVED"), reached(2, 0, "SKIPPED"), unreached(3), unreached(4)];
    const b = [unreached(9), reached(2, 0, "SKIPPED"), reached(1, 1, "SOLVED")];
    expect(tm(v11, a).score).toBe(tm(v11, b).score);
    expect(tm(v11, a).score).toBe(50);
  });

  it("skipping without a submission can only lower the score", () => {
    const before = [reached(1, 1, "SOLVED"), reached(2, 1, "SOLVED"), reached(3, 0, "IN_PROGRESS")];
    const afterSkip = [reached(1, 1, "SOLVED"), reached(2, 1, "SOLVED"), reached(3, 0, "SKIPPED"), reached(4, 0, "IN_PROGRESS")];
    expect(tm(v11, afterSkip).score).toBeLessThanOrEqual(tm(v11, before).score!);
  });

  it("labels the result stress-v1.1, and leaves the other four scores exactly as v1.0 computed them", () => {
    const questions = [
      { position: 1, attempts: 3, timeSpentSec: 400, status: "SOLVED", startedAt: at(1), submissions: [submit(100, "WRONG_ANSWER"), submit(110, "WRONG_ANSWER"), submit(400, "ACCEPTED")] },
      { position: 2, attempts: 1, timeSpentSec: 500, status: "SOLVED", startedAt: at(2), submissions: [submit(900, "ACCEPTED")] }
    ];
    const one = stressMetrics(v11 as any, questions);
    const old = stressMetrics(v10 as any, questions);
    expect(one.policyVersion).toBe("stress-v1.1");
    expect(old.policyVersion).toBe("stress-v1.0");
    for (const key of ["pressureScore", "recoveryScore", "clutchScore", "panicScore"] as const) expect(one[key]).toEqual(old[key]);
  });

  it("keeps every historical interview on stress-v1.0 with its original denominator: the version is never inferred", () => {
    // Created before v1.1: every question was assigned up front, and the whole set is the denominator.
    const legacy = [reached(1, 1, "SOLVED"), { ...unreached(2), status: "SKIPPED" }, { ...unreached(3), status: "SKIPPED" }];
    const original = tm(v10, legacy);
    expect(original).toMatchObject({ score: 33, numerator: 1, denominator: 3 });
    expect(original.questionsReached).toBeUndefined();
    expect(original.definition).toBe("Percent of questions that received an official submission");
    // The same rows read as v1.1 would give a different number; they must not be.
    expect(tm(v11, legacy)).toMatchObject({ score: 100, denominator: 1 });
    for (const configuration of [undefined, null, {}, { stress: {} }, { stress: { metrics: "stress-v1.0" } }, { stress: { policy: "stress-selection-v1.0" } }]) {
      expect((stressMetrics({ ...v10, configuration } as any, legacy) as any).policyVersion).toBe("stress-v1.0");
      expect(tm({ ...v10, configuration }, legacy)).toEqual(original);
    }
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
