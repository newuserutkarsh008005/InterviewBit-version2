/*
 * stress-v2.0: the five independent Stress scores. Pure: no database and no clock.
 *
 * Pressure, Recovery, Clutch and Panic are exactly the timing-based counts of stress-v1.1 (see interviews/metrics.ts), so a figure here
 * equals the same figure in GET /interviews/{id}/stress. Focus is the Phase 3 focus-v1.0 score of the client-reported browser events.
 * Every score is 0 to 100, or null when there was no evidence. They are never combined into one number.
 *
 * What they are not: they describe submission timing and browser signals. They are not a psychological assessment, not proof of
 * misconduct, and they never affect the coding rating.
 */
import { CLUTCH_FROM, LATE_FROM, RAPID_RETRY_MS, stressMetrics } from "../interviews/metrics.js";

export const STRESS_SCORING_VERSION = "stress-v2.0";

export type Direction = "HIGHER_IS_BETTER" | "LOWER_IS_BETTER";
export const DIRECTION = { pressure: "HIGHER_IS_BETTER", panic: "LOWER_IS_BETTER", recovery: "HIGHER_IS_BETTER", clutch: "HIGHER_IS_BETTER", focus: "HIGHER_IS_BETTER" } as const satisfies Record<string, Direction>;

export const LIMITATIONS = [
  "Scores describe submission timing and browser events the client reported. They are not a psychological or medical assessment.",
  "Browser focus and fullscreen events are client-reported and can be incomplete or wrong. They are not proof of misconduct.",
  "The five scores are independent: there is no combined Stress Index, and none of them affects the coding rating.",
  "A score is null when there was not enough evidence to calculate it.",
  "The Focus Score uses provisional constants that have not been calibrated against real sessions."
] as const;

type Focus = { score: number | null; policy: string; provisional: boolean; evaluatedAt: Date | string | null; reason: string | null; evidence: unknown };
type Behaviour = { monitored: boolean; counts: Record<string, number>; warnings: unknown[] };

export function scoreStress(
  interview: { startedAt: Date | null; durationSec: number | null; configuration?: unknown },
  questions: any[],
  focus: Focus,
  behaviour: Behaviour
) {
  const timing = stressMetrics(interview, questions);
  const measure = (key: keyof typeof DIRECTION, source: { score: number | null; numerator: number; denominator: number; definition: string }) => ({
    score: source.score, direction: DIRECTION[key], numerator: source.numerator, denominator: source.denominator, definition: source.definition
  });
  const scores = {
    pressureScore: timing.pressureScore.score, panicScore: timing.panicScore.score, recoveryScore: timing.recoveryScore.score,
    clutchScore: timing.clutchScore.score, focusScore: focus.score
  };
  const evidenceSummary = {
    scoringVersion: STRESS_SCORING_VERSION,
    metrics: {
      pressure: measure("pressure", timing.pressureScore),
      panic: measure("panic", timing.panicScore),
      recovery: measure("recovery", timing.recoveryScore),
      clutch: measure("clutch", timing.clutchScore),
      focus: {
        score: focus.score, direction: DIRECTION.focus, policy: focus.policy, provisional: focus.provisional, evaluatedAt: focus.evaluatedAt,
        reason: focus.reason, evidence: focus.evidence,
        definition: "100 minus time-weighted deductions for tab switches, fullscreen exits and window blurs the browser reported; recent violations count more and sustained focus reduces the effect of earlier ones. Inactivity is never counted."
      }
    },
    parameters: { lateFromFraction: Math.round(LATE_FROM * 1000) / 1000, clutchFromFraction: CLUTCH_FROM, rapidRetryMs: RAPID_RETRY_MS, timingScoresMatch: timing.policyVersion },
    behaviour: { monitored: behaviour.monitored, counts: behaviour.counts, warningsIssued: behaviour.warnings.length },
    context: { timeManagement: timing.timeManagement }
  };
  return { scores, evidenceSummary };
}

/** The shape every endpoint returns for the scores themselves: the blueprint's flat integers, plus what they rest on. */
export const publicScores = (row: {
  interviewId: string; scoringVersion: string; pressureScore: number | null; panicScore: number | null; recoveryScore: number | null;
  clutchScore: number | null; focusScore: number | null; calculatedAt: Date; evidenceSummary: unknown
}, status: string, persisted: boolean) => ({
  interviewId: row.interviewId, mode: "STRESS" as const, status, scoringVersion: row.scoringVersion,
  pressureScore: row.pressureScore, panicScore: row.panicScore, recoveryScore: row.recoveryScore, clutchScore: row.clutchScore, focusScore: row.focusScore,
  calculatedAt: row.calculatedAt, persisted, evidence: row.evidenceSummary, limitations: LIMITATIONS
});
