/*
 * rating-v1.0: the official coding-performance score and the cumulative rating transition.
 * Pure functions only: no database, no clock, no randomness. Every output is explained by its own breakdown.
 *
 *   P = 0.45 C + 0.15 D + 0.10 T + 0.10 A + 0.08 R + 0.07 M + 0.05 G        (each factor 0 to 100)
 *
 * The Performance Score P is about one finished question. The User Rating is a separate running number that P moves
 * through the Elo-style transition below. AI output and behavioural signals never enter either calculation.
 */
export const FORMULA_VERSION = "rating-v1.0";
export const TRANSITION_VERSION = "elo-v1.0";

export const FACTORS = ["correctness", "difficulty", "timeEfficiency", "submissionEfficiency", "runtimeEfficiency", "memoryEfficiency", "debugging"] as const;
export type Factor = (typeof FACTORS)[number];

export const WEIGHTS: Record<Factor, number> = {
  correctness: 0.45, difficulty: 0.15, timeEfficiency: 0.10, submissionEfficiency: 0.10, runtimeEfficiency: 0.08, memoryEfficiency: 0.07, debugging: 0.05
};
export const DIFFICULTY_POINTS = { EASY: 30, MEDIUM: 65, HARD: 100 } as const;
/** Difficulty contributes only when the best attempt passed at least this share of the tests. */
export const DIFFICULTY_GATE = 0.7;
/** Index = failed graded submissions before the first acceptance, capped at 4. */
export const SUBMISSION_EFFICIENCY = [100, 85, 70, 50, 25] as const;

/** Elo parameters. 400 is the standard logistic scale; K = 32 is the conventional K-factor. K is to be calibrated. */
export const ELO = {
  scale: 400, k: 32, maxChange: 30, minRating: 400, maxRating: 3000, startRating: 1200,
  /** Practice is unrated-pressure, repeatable and untimed, so it moves the rating half as much as an interview question. */
  practiceK: 16, practiceMaxChange: 15
} as const;

export const TIERS = [
  { name: "Beginner", min: 400, max: 999 },
  { name: "Intermediate", min: 1000, max: 1399 },
  { name: "Advanced", min: 1400, max: 1799 },
  { name: "Expert", min: 1800, max: 2299 },
  { name: "Elite", min: 2300, max: 3000 }
] as const;

/** A graded SUBMIT. Runs and internal errors are never passed in: they are not attempts. */
export type Attempt = {
  passedTests: number;
  totalTests: number;
  verdict: string;
  runtimeMs: number | null;
  memoryKb: number | null;
  createdAt: Date;
};

export type FactorResult = {
  /** scored: counted. unavailable: no benchmark or evidence, left out. not_applicable: the factor cannot apply to this question. */
  status: "scored" | "unavailable" | "not_applicable";
  value: number | null;
  weight: number;
  /** Weight after unavailable and not-applicable factors are removed and the rest scaled to sum to 1. */
  effectiveWeight: number;
  contribution: number | null;
  detail: string;
};

export type ScoreInput = {
  attempts: Attempt[];
  difficulty: keyof typeof DIFFICULTY_POINTS;
  language: string;
  /** Seconds spent on the question, or null when it was not measured (practice has no timer). */
  actualTimeSec: number | null;
  /** Resolved benchmark values; null when none exists. */
  benchmarks: { expectedTimeSec: number | null; runtimeMs: number | null; memoryKb: number | null; version: string };
};

export type PerformanceScore = {
  formulaVersion: string;
  benchmarkVersion: string;
  /** 0 to 100, two decimals. */
  performanceScore: number;
  accepted: boolean;
  bestAttempt: { passedTests: number; totalTests: number; verdict: string; runtimeMs: number | null; memoryKb: number | null; createdAt: string };
  gradedSubmissions: number;
  failedBeforeAcceptance: number | null;
  factors: Record<Factor, FactorResult>;
  unavailableFactors: Factor[];
  notApplicableFactors: Factor[];
};

const rate = (attempt: Attempt) => (attempt.totalTests > 0 ? attempt.passedTests / attempt.totalTests : 0);
const isAccepted = (attempt: Attempt) => attempt.verdict === "ACCEPTED" && attempt.totalTests > 0 && attempt.passedTests === attempt.totalTests;
const round2 = (value: number) => Math.round(value * 100) / 100;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * The best result across attempts, deterministically: highest pass rate; then an accepted attempt; then the lower runtime
 * (unmeasured last); then the lower memory (unmeasured last); then the earlier submission.
 */
export function bestAttempt(attempts: Attempt[]): Attempt {
  if (!attempts.length) throw new Error("bestAttempt needs at least one attempt");
  const last = Number.POSITIVE_INFINITY;
  return [...attempts].sort((a, b) =>
    rate(b) - rate(a)
    || Number(isAccepted(b)) - Number(isAccepted(a))
    || (a.runtimeMs ?? last) - (b.runtimeMs ?? last)
    || (a.memoryKb ?? last) - (b.memoryKb ?? last)
    || a.createdAt.getTime() - b.createdAt.getTime()
  )[0]!;
}

export function scorePerformance(input: ScoreInput): PerformanceScore {
  const attempts = input.attempts.filter((attempt) => attempt.totalTests > 0)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  if (!attempts.length) throw new Error("A score needs at least one graded submission");

  const best = bestAttempt(attempts);
  const firstAccepted = attempts.findIndex(isAccepted);
  const accepted = firstAccepted !== -1;
  const correctness = rate(best) * 100;
  const failedBefore = accepted ? attempts.slice(0, firstAccepted).length : null;

  type Raw = Omit<FactorResult, "weight" | "effectiveWeight" | "contribution">;
  const raw: Record<Factor, Raw> = {
    correctness: { status: "scored", value: correctness, detail: `${best.passedTests} of ${best.totalTests} tests passed by the best attempt` },

    difficulty: rate(best) >= DIFFICULTY_GATE
      ? { status: "scored", value: DIFFICULTY_POINTS[input.difficulty], detail: `${input.difficulty} question, best attempt passed at least 70% of tests` }
      : { status: "scored", value: 0, detail: `${input.difficulty} question, but the best attempt passed under 70% of tests` },

    timeEfficiency: (() => {
      if (input.benchmarks.expectedTimeSec === null) return { status: "unavailable" as const, value: null, detail: "No expected-time benchmark exists for this question" };
      if (input.actualTimeSec === null || input.actualTimeSec <= 0) return { status: "unavailable" as const, value: null, detail: "Time spent was not measured" };
      if (!accepted) return { status: "scored" as const, value: 0, detail: "The question was not solved" };
      return { status: "scored" as const, value: round2(Math.min(100, (input.benchmarks.expectedTimeSec / input.actualTimeSec) * 100)), detail: `Expected ${input.benchmarks.expectedTimeSec}s, took ${input.actualTimeSec}s` };
    })(),

    submissionEfficiency: accepted
      ? { status: "scored", value: SUBMISSION_EFFICIENCY[Math.min(failedBefore!, SUBMISSION_EFFICIENCY.length - 1)]!, detail: `${failedBefore} failed graded submission${failedBefore === 1 ? "" : "s"} before the first acceptance` }
      : { status: "scored", value: 0, detail: "The question was not solved, so there is no accepted submission to measure" },

    runtimeEfficiency: efficiency("runtime", input.benchmarks.runtimeMs, accepted, (attempt) => attempt.runtimeMs, "ms"),
    memoryEfficiency: efficiency("memory", input.benchmarks.memoryKb, accepted, (attempt) => attempt.memoryKb, "KB"),

    debugging: (() => {
      const firstFailed = attempts.findIndex((attempt) => !isAccepted(attempt));
      if (firstFailed === -1) return { status: "not_applicable" as const, value: null, detail: "Solved on the first graded submission, so there was nothing to debug" };
      const later = attempts.slice(firstFailed + 1);
      if (!later.length) return { status: "not_applicable" as const, value: null, detail: "Only one graded submission, so improvement cannot be measured" };
      const start = rate(attempts[firstFailed]!);
      const peak = Math.max(...later.map(rate));
      const closed = clamp((peak - start) / (1 - start), 0, 1);
      return { status: "scored" as const, value: round2(closed * 100), detail: `Pass rate went from ${round2(start * 100)}% on the first failed attempt to ${round2(peak * 100)}% at best afterwards: ${round2(closed * 100)}% of the initial gap closed` };
    })()
  };

  const counted = FACTORS.filter((factor) => raw[factor].status === "scored");
  const totalWeight = counted.reduce((sum, factor) => sum + WEIGHTS[factor], 0);
  const factors = {} as Record<Factor, FactorResult>;
  let score = 0;
  for (const factor of FACTORS) {
    const item = raw[factor];
    const effectiveWeight = item.status === "scored" ? WEIGHTS[factor] / totalWeight : 0;
    const contribution = item.status === "scored" ? item.value! * effectiveWeight : null;
    if (contribution !== null) score += contribution;
    factors[factor] = { ...item, weight: WEIGHTS[factor], effectiveWeight: Math.round(effectiveWeight * 10000) / 10000, contribution: contribution === null ? null : round2(contribution) };
  }

  return {
    formulaVersion: FORMULA_VERSION,
    benchmarkVersion: input.benchmarks.version,
    performanceScore: round2(clamp(score, 0, 100)),
    accepted,
    bestAttempt: { passedTests: best.passedTests, totalTests: best.totalTests, verdict: best.verdict, runtimeMs: best.runtimeMs, memoryKb: best.memoryKb, createdAt: best.createdAt.toISOString() },
    gradedSubmissions: attempts.length,
    failedBeforeAcceptance: failedBefore,
    factors,
    unavailableFactors: FACTORS.filter((factor) => raw[factor].status === "unavailable"),
    notApplicableFactors: FACTORS.filter((factor) => raw[factor].status === "not_applicable")
  };

  function efficiency(name: string, benchmark: number | null, solved: boolean, measure: (attempt: Attempt) => number | null, unit: string): Raw {
    if (benchmark === null) return { status: "unavailable", value: null, detail: `No ${name} benchmark exists for ${input.language} on this question` };
    // The efficiency of a working solution: use the accepted attempt that was measured.
    const used = solved ? attempts.filter(isAccepted).map(measure).filter((value): value is number => value !== null && value > 0) : [];
    if (solved && !used.length) return { status: "unavailable", value: null, detail: `No ${name} measurement was recorded` };
    if (!solved) return { status: "scored", value: 0, detail: "The question was not solved" };
    const actual = Math.min(...used);
    return { status: "scored", value: round2(Math.min(100, (benchmark / actual) * 100)), detail: `Benchmark ${benchmark}${unit}, best accepted attempt ${actual}${unit}` };
  }
}

/* ---------------------------------------------------------------------------------------------------------------
 * elo-v1.0: how a Performance Score moves the cumulative User Rating.
 *
 *   E     = 1 / (1 + 10 ^ ((questionRating - userRating) / 400))      expected score against this question
 *   S     = P / 100                                                    actual score
 *   raw   = K (S - E),   K = 32
 *   delta = round(raw) limited to -30 .. +30
 *   after = userRating + delta limited to 400 .. 3000;  the recorded delta is after - before
 * ------------------------------------------------------------------------------------------------------------- */
export type Transition = {
  transitionVersion: string;
  userRating: number;
  questionRating: number;
  expectedScore: number;
  actualScore: number;
  rawChange: number;
  delta: number;
  ratingAfter: number;
  capped: boolean;
  /** The K used: 32 for interviews, 16 for practice. */
  kFactor: number;
};

export function expectedScore(userRating: number, questionRating: number): number {
  return 1 / (1 + 10 ** ((questionRating - userRating) / ELO.scale));
}

export function ratingTransition(input: { userRating: number; questionRating: number; performanceScore: number; /** Practice questions use the smaller K and cap. */ practice?: boolean }): Transition {
  const k = input.practice ? ELO.practiceK : ELO.k, cap = input.practice ? ELO.practiceMaxChange : ELO.maxChange;
  const expected = expectedScore(input.userRating, input.questionRating);
  const actual = clamp(input.performanceScore, 0, 100) / 100;
  const raw = k * (actual - expected);
  const limited = clamp(Math.round(raw), -cap, cap);
  const after = clamp(input.userRating + limited, ELO.minRating, ELO.maxRating);
  return {
    transitionVersion: TRANSITION_VERSION,
    userRating: input.userRating, questionRating: input.questionRating,
    expectedScore: Math.round(expected * 10000) / 10000, actualScore: round2(actual), rawChange: Math.round(raw * 100) / 100,
    delta: after - input.userRating, ratingAfter: after,
    capped: Math.abs(Math.round(raw)) > cap, kFactor: k
  };
}

/* ---------------------------------------------------------------------------------------------------------------
 * practice-improvement-v1.1: repeating a practice question.
 *
 * The first finished practice attempt of a question sets its baseline P0 and is rated by elo-v1.0 above. A later attempt
 * changes the rating only if its Performance Score beats the best one already rated for that question by at least
 * `minImprovement` points. It then credits only the improvement, because the expectation was settled at the baseline.
 *
 * Rounding happens once, on the cumulative credit, never on each step, so many small improvements add up to exactly
 * what one jump to the same score would have earned:
 *
 *   credit = round(K (P_new - P0) / 100)       K is the practice K, 16              cumulative credit owed at the new score
 *   delta  = credit - credited_so_far                 credited_so_far = sum of the improvement deltas already recorded
 *   delta limited to +-15 per finished practice question; after limited to 400..3000; the recorded delta is after - before
 *
 * Because credited_so_far is what was actually recorded, a step that was limited by the cap or a rating bound is made up
 * the next time, and nothing is credited twice.
 * ------------------------------------------------------------------------------------------------------------- */
export const PRACTICE_IMPROVEMENT = { version: "practice-improvement-v1.1", minImprovement: 10 } as const;

export type ImprovementTransition = {
  kind: "PRACTICE_IMPROVEMENT";
  version: string;
  minImprovement: number;
  baselinePerformanceScore: number;
  /** The best score already rated for this question. */
  referencePerformanceScore: number;
  /** P_new minus the best before it: what must reach the threshold. */
  improvement: number;
  /** P_new minus the baseline. */
  cumulativeImprovement: number;
  /** round(K x cumulativeImprovement / 100): the total credit owed at P_new. */
  cumulativeCredit: number;
  /** Improvement credit already recorded for this question. */
  previouslyCredited: number;
  rawChange: number;
  userRating: number;
  delta: number;
  ratingAfter: number;
  capped: boolean;
  kFactor: number;
};

/** Returns null when the attempt did not improve enough, or when nothing further is owed. */
export function practiceImprovement(input: {
  userRating: number; performanceScore: number;
  /** Highest Performance Score already rated for this question. */
  referenceScore: number;
  /** Performance Score of the question's baseline (its first rated attempt). */
  baselineScore: number;
  /** Sum of the improvement deltas already recorded for this question. */
  previouslyCredited: number;
}): ImprovementTransition | null {
  const improvement = round2(input.performanceScore - input.referenceScore);
  if (improvement < PRACTICE_IMPROVEMENT.minImprovement) return null;
  const cumulativeImprovement = round2(input.performanceScore - input.baselineScore);
  const cumulativeCredit = Math.round((ELO.practiceK * cumulativeImprovement) / 100);
  const owed = cumulativeCredit - input.previouslyCredited;
  if (owed <= 0) return null;
  const limited = clamp(owed, -ELO.practiceMaxChange, ELO.practiceMaxChange);
  const after = clamp(input.userRating + limited, ELO.minRating, ELO.maxRating);
  return {
    kind: "PRACTICE_IMPROVEMENT", version: PRACTICE_IMPROVEMENT.version, minImprovement: PRACTICE_IMPROVEMENT.minImprovement,
    baselinePerformanceScore: input.baselineScore, referencePerformanceScore: input.referenceScore, improvement, cumulativeImprovement,
    cumulativeCredit, previouslyCredited: input.previouslyCredited, rawChange: owed,
    userRating: input.userRating, delta: after - input.userRating, ratingAfter: after, capped: owed > ELO.practiceMaxChange, kFactor: ELO.practiceK
  };
}

export function tierFor(rating: number) {
  const value = clamp(Math.round(rating), ELO.minRating, ELO.maxRating);
  const index = TIERS.findIndex((tier) => value >= tier.min && value <= tier.max);
  const tier = TIERS[index]!;
  const next = TIERS[index + 1] ?? null;
  return { name: tier.name, min: tier.min, max: tier.max, next: next ? { name: next.name, at: next.min, pointsToNext: next.min - value } : null };
}
