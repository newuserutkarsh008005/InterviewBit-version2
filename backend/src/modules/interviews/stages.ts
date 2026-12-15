import { createHash } from "node:crypto";

/*
 * stress-selection-v1.1: which question a Stress interview serves next.
 *
 * The timer is split 20% / 40% / 40% into three stages. Questions are assigned one at a time, when the candidate needs the
 * next one, from the stage the (pause-adjusted) clock is in. Navigation never changes the stage: only elapsed time does.
 * Selection depends on the question's difficulty and on nothing about the candidate's ability: not their weak topics, not their rating.
 *
 *   stage 1 (0-20%)    Easy
 *   stage 2 (20-60%)   Medium
 *   stage 3 (60-100%)  Hard; with no active Hard question, a Medium one stands in
 *
 * Within the difficulty a stage calls for, the order is controlled so that sessions do not repeat the same sequence by accident:
 *   1. questions this candidate was not served in an earlier Stress session come first;
 *   2. then a fixed order that is derived from the interview id and the question slug.
 * The order is therefore the same every time for one interview (reproducible and testable) and differs between interviews. It is not
 * random and it is not a difficulty rule: it only chooses among questions of the difficulty the stage already requires.
 * A fallback is always recorded in the selection reason, so a report can say a Medium question stood in for a Hard one.
 */
export const STRESS_SELECTION_POLICY = "stress-selection-v1.1";
/** Every skip in a Stress interview brings in a new question; this many may be set aside (open) at once. */
export const STRESS_MAX_SET_ASIDE = 3;

export type StressDifficulty = "EASY" | "MEDIUM" | "HARD";

export const STRESS_STAGES = [
  { number: 1, name: "WARM_UP", difficulty: "EASY", from: 0, to: 0.2 },
  { number: 2, name: "CORE", difficulty: "MEDIUM", from: 0.2, to: 0.6 },
  { number: 3, name: "PEAK", difficulty: "HARD", from: 0.6, to: 1 }
] as const satisfies ReadonlyArray<{ number: number; name: string; difficulty: StressDifficulty; from: number; to: number }>;

export type StressStage = (typeof STRESS_STAGES)[number];

/** What serves a stage when its own difficulty has no unused active question, in order. The first entry is the stage's own. */
const PREFERENCE: Record<StressDifficulty, StressDifficulty[]> = {
  EASY: ["EASY", "MEDIUM", "HARD"],
  MEDIUM: ["MEDIUM", "HARD", "EASY"],
  HARD: ["HARD", "MEDIUM", "EASY"]
};

/** The stage a fraction (0..1) of the session's own duration falls in. */
export function stageAt(fraction: number): StressStage {
  const value = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  return STRESS_STAGES.find((stage) => value < stage.to) ?? STRESS_STAGES[STRESS_STAGES.length - 1]!;
}

/**
 * Share of the session already used. `expiresAt` already includes pauses and granted extensions, so the running time left is
 * measured against it, and extensions are added back so that a grant does not move the stage boundaries backwards.
 */
export function elapsedFraction(input: { durationSec: number | null; expiresAt: Date | null; extensionSec?: number }, now: Date): number {
  if (!input.durationSec || !input.expiresAt) return 0;
  const remaining = Math.max(0, (input.expiresAt.getTime() - now.getTime()) / 1000);
  const elapsed = input.durationSec + (input.extensionSec ?? 0) - remaining;
  return Math.min(1, Math.max(0, elapsed / input.durationSec));
}

const difficultyOf = (record: { difficulty?: unknown }) => String(record.difficulty ?? "MEDIUM").toUpperCase() as StressDifficulty;

export type StressChoice<T> = {
  record: T;
  reason: {
    mode: "STRESS";
    policy: typeof STRESS_SELECTION_POLICY;
    stage: { number: number; name: string; targetDifficulty: StressDifficulty; elapsedFraction: number };
    difficulty: StressDifficulty;
    fallback: null | { requested: StressDifficulty; used: StressDifficulty; label: string; reason: string };
    ordering: string;
    servedInEarlierStressSession: boolean;
    independentOfCandidate: true;
  };
};

/** A stable, well-spread number for (interview, question): the same inputs always give the same order. */
export const orderKey = (seed: string, slug: string) => createHash("sha256").update(`${seed}:${slug}`).digest("hex");

/** Picks the next question for the stage, or null when nothing unused is left. Deterministic: no randomness. */
export function chooseForStage<T extends { slug: string; difficulty?: unknown; rating?: number }>(
  records: T[], input: {
    stage: StressStage; used: ReadonlySet<string>; elapsedFraction: number;
    /** The interview's id: gives each interview its own fixed order. */
    seed: string;
    /** Slugs this candidate was served in earlier Stress sessions. */
    servedBefore?: ReadonlySet<string>;
  }
): StressChoice<T> | null {
  const unused = records.filter((record) => !input.used.has(record.slug));
  const requested = input.stage.difficulty;
  const served = input.servedBefore ?? new Set<string>();
  for (const difficulty of PREFERENCE[requested]) {
    const pool = unused.filter((record) => difficultyOf(record) === difficulty)
      .sort((a, b) => Number(served.has(a.slug)) - Number(served.has(b.slug))
        || orderKey(input.seed, a.slug).localeCompare(orderKey(input.seed, b.slug))
        || a.slug.localeCompare(b.slug));
    const record = pool[0];
    if (!record) continue;
    const fallback = difficulty === requested ? null : {
      requested, used: difficulty,
      label: `${difficulty === "MEDIUM" ? "Medium" : difficulty === "EASY" ? "Easy" : "Hard"} fallback for a ${requested.toLowerCase()} stage`,
      reason: `No unused active ${requested} question is available`
    };
    return {
      record,
      reason: {
        mode: "STRESS", policy: STRESS_SELECTION_POLICY,
        stage: { number: input.stage.number, name: input.stage.name, targetDifficulty: requested, elapsedFraction: Math.round(input.elapsedFraction * 1000) / 1000 },
        difficulty, fallback, ordering: "not served in an earlier Stress session first, then a fixed order per interview",
        servedInEarlierStressSession: served.has(record.slug), independentOfCandidate: true
      }
    };
  }
  return null;
}
