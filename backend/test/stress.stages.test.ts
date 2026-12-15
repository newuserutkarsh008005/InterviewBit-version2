import { describe, expect, it } from "vitest";
import { chooseForStage, elapsedFraction, STRESS_SELECTION_POLICY, STRESS_STAGES, stageAt } from "../src/modules/interviews/stages.js";

const q = (slug: string, difficulty: string, rating: number) => ({ slug, difficulty, rating });
const bank = [q("e2", "Easy", 900), q("e1", "EASY", 800), q("m1", "MEDIUM", 1200), q("m3", "Medium", 1400), q("m2", "MEDIUM", 1300)];
const none = new Set<string>();

describe("stages", () => {
  it("splits the timer 20 / 40 / 40", () => {
    expect(STRESS_STAGES.map((stage) => [stage.from, Math.round((stage.to - stage.from) * 100) / 100])).toEqual([[0, 0.2], [0.2, 0.4], [0.6, 0.4]]);
    expect([0, 0.19, 0.2, 0.59, 0.6, 0.99, 1].map((fraction) => stageAt(fraction).number)).toEqual([1, 1, 2, 2, 3, 3, 3]);
    expect([-1, Number.NaN, 5].map((fraction) => stageAt(fraction).number)).toEqual([1, 1, 3]);
  });

  it("measures elapsed time against the duration, with pauses and grants already in the deadline", () => {
    const now = new Date("2026-01-01T00:10:00Z");
    expect(elapsedFraction({ durationSec: 1000, expiresAt: new Date(now.getTime() + 400_000) }, now)).toBeCloseTo(0.6);
    // A 60 s grant moves the deadline later but is added back, so the boundary does not move.
    expect(elapsedFraction({ durationSec: 1000, expiresAt: new Date(now.getTime() + 460_000), extensionSec: 60 }, now)).toBeCloseTo(0.6);
    expect(elapsedFraction({ durationSec: 1000, expiresAt: new Date(now.getTime() - 1000) }, now)).toBe(1);
    expect(elapsedFraction({ durationSec: null, expiresAt: null }, now)).toBe(0);
  });
});

describe("chooseForStage (stress-selection-v1.1)", () => {
  const SEED = "interview-1";
  const pick = (stage: number, used: string[] = [], records: any[] = bank, extra: { seed?: string; servedBefore?: string[] } = {}) =>
    chooseForStage(records, { stage: STRESS_STAGES[stage - 1]!, used: new Set(used), elapsedFraction: 0.1, seed: extra.seed ?? SEED, servedBefore: new Set(extra.servedBefore ?? []) });
  const slugs = (records: any[]) => records.map((record) => record.slug).sort();

  it("serves the difficulty each stage requires", () => {
    expect(["e1", "e2"]).toContain(pick(1)!.record.slug);
    expect(["m1", "m2", "m3"]).toContain(pick(2)!.record.slug);
    expect(pick(1)!.reason).toMatchObject({ policy: "stress-selection-v1.1", difficulty: "EASY", fallback: null });
  });

  it("serves a labelled Medium fallback for the Hard stage when no Hard question exists", () => {
    const first = pick(3)!;
    expect(["m1", "m2", "m3"]).toContain(first.record.slug);
    expect(first.reason).toMatchObject({
      policy: STRESS_SELECTION_POLICY, mode: "STRESS", difficulty: "MEDIUM", independentOfCandidate: true,
      stage: { number: 3, name: "PEAK", targetDifficulty: "HARD" },
      fallback: { requested: "HARD", used: "MEDIUM", reason: "No unused active HARD question is available" }
    });
    expect(first.reason.fallback!.label).toBe("Medium fallback for a hard stage");
  });

  it("prefers a real Hard question and records no fallback; the fallback returns once Hard is used up", () => {
    const withHard = [...bank, q("h1", "HARD", 1700), q("h2", "Hard", 1900)];
    const first = pick(3, [], withHard)!;
    expect(["h1", "h2"]).toContain(first.record.slug);
    expect(first.reason.fallback).toBeNull();
    expect(pick(3, ["h1", "h2"], withHard)!.reason.fallback).not.toBeNull();
  });

  it("never serves a used question, and falls to the next difficulty when a stage is exhausted, saying so", () => {
    const choice = pick(1, ["e1", "e2"])!;
    expect(["m1", "m2", "m3"]).toContain(choice.record.slug);
    expect(choice.reason.fallback).toMatchObject({ requested: "EASY", used: "MEDIUM" });
    expect(pick(1, bank.map((item) => item.slug))).toBeNull();
    const seen: string[] = [];
    for (let step = 0; step < 3; step++) seen.push(pick(2, seen)!.record.slug);
    expect(slugs(seen.map((slug) => ({ slug })))).toEqual(["m1", "m2", "m3"]);
  });

  it("is reproducible for one interview and varies between interviews", () => {
    const many = Array.from({ length: 12 }, (_, index) => q(`med-${index}`, "MEDIUM", 1200 + index));
    const orderFor = (seed: string) => { const used: string[] = []; for (let n = 0; n < 12; n++) used.push(pick(2, used, many, { seed })!.record.slug); return used; };
    expect(orderFor("a")).toEqual(orderFor("a"));
    expect(orderFor("a")).not.toEqual(orderFor("b"));
    expect(orderFor("a")).not.toEqual(many.map((record) => record.slug));
    expect(slugs(orderFor("a").map((slug) => ({ slug })))).toEqual(slugs(many));
    // Across many interviews every question gets served first sometimes: no question is starved or always first.
    const firsts = new Set(Array.from({ length: 60 }, (_, index) => pick(2, [], many, { seed: `s${index}` })!.record.slug));
    expect(firsts.size).toBeGreaterThanOrEqual(6);
  });

  it("prefers questions the candidate was not served in an earlier Stress session, then falls back to them", () => {
    const many = Array.from({ length: 6 }, (_, index) => q(`med-${index}`, "MEDIUM", 1200));
    const served = ["med-0", "med-1", "med-2", "med-3"];
    for (let index = 0; index < 20; index++) expect(["med-4", "med-5"]).toContain(pick(2, [], many, { seed: `s${index}`, servedBefore: served })!.record.slug);
    const choice = pick(2, ["med-4", "med-5"], many, { servedBefore: served })!;
    expect(served).toContain(choice.record.slug);
    expect(choice.reason.servedInEarlierStressSession).toBe(true);
  });

  it("does not look at the candidate, and the difficulty rule is unchanged by the ordering", () => {
    expect(pick(2)).toEqual(pick(2));
    expect(Object.keys(pick(2)!.reason).sort()).toEqual(["difficulty", "fallback", "independentOfCandidate", "mode", "ordering", "policy", "servedInEarlierStressSession", "stage"]);
    for (let index = 0; index < 30; index++) expect(pick(1, [], bank, { seed: `x${index}` })!.reason.difficulty).toBe("EASY");
  });
});
