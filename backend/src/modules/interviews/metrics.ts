/*
 * Behaviour under a timer, measured from submission times. These are counts about what was submitted and when.
 * They are not a psychological assessment and say nothing about honesty. A score is null when there is no evidence.
 */
export const STRESS_POLICY = "stress-v1.0";
const LATE_FROM = 2 / 3;
const CLUTCH_FROM = 0.8;
const RAPID_RETRY_MS = 30_000;

type Pause = { from: string; to: string };

function score(numerator: number, denominator: number, definition: string) {
  return { score: denominator ? Math.round((numerator / denominator) * 100) : null, numerator, denominator, definition };
}

export function stressMetrics(interview: { startedAt: Date | null; durationSec: number | null; configuration?: unknown }, questions: any[]) {
  const pauses = ((interview.configuration as { pauses?: Pause[] } | null)?.pauses ?? []).map((pause) => [Date.parse(pause.from), Date.parse(pause.to)] as const);
  const start = interview.startedAt?.getTime();
  /** Share of the timer already used when something happened, not counting pauses. */
  const fraction = (at: Date) => {
    if (start === undefined || !interview.durationSec) return 0;
    const paused = pauses.reduce((sum, [from, to]) => sum + Math.max(0, Math.min(to, at.getTime()) - Math.max(from, start)), 0);
    return Math.min(1, Math.max(0, at.getTime() - start - paused) / (interview.durationSec * 1000));
  };

  const perQuestion = questions.map((item) => (item.submissions ?? [])
    .filter((row: any) => row.kind === "SUBMIT" && row.status === "COMPLETED")
    .sort((a: any, b: any) => a.createdAt.getTime() - b.createdAt.getTime()));
  const all = perQuestion.flat();
  const accepted = (row: any) => row.verdict === "ACCEPTED";

  const late = all.filter((row) => fraction(row.createdAt) >= LATE_FROM);
  const struggled = perQuestion.filter((rows) => rows.some((row: any) => !accepted(row)));
  const recovered = struggled.filter((rows) => rows.findIndex((row: any) => !accepted(row)) < rows.findLastIndex(accepted));
  // Questions still unsolved at the 80% mark that received a submission after it.
  const lateTries = perQuestion.filter((rows) => rows.some((row: any) => fraction(row.createdAt) >= CLUTCH_FROM)
    && !rows.some((row: any) => accepted(row) && fraction(row.createdAt) < CLUTCH_FROM));
  const clutch = lateTries.filter((rows) => rows.some(accepted));
  let retries = 0, rapid = 0;
  for (const rows of perQuestion) {
    for (let i = 0; i + 1 < rows.length; i++) {
      if (accepted(rows[i])) continue;
      retries++;
      if (rows[i + 1].createdAt.getTime() - rows[i].createdAt.getTime() < RAPID_RETRY_MS) rapid++;
    }
  }

  const spent = questions.reduce((sum, item) => sum + (item.timeSpentSec ?? 0), 0);
  return {
    policyVersion: STRESS_POLICY,
    pressureScore: score(late.filter(accepted).length, late.length, "Percent of official submissions in the final third of the timer that were accepted"),
    recoveryScore: score(recovered.length, struggled.length, "Percent of questions with a failed submission that were later accepted"),
    clutchScore: score(clutch.length, lateTries.length, "Percent of questions tried in the final 20% of the timer, unsolved until then, that were accepted"),
    panicScore: score(rapid, retries, "Percent of retries made within 30 seconds of a failed submission (higher means faster retrying)"),
    timeManagement: {
      ...score(questions.filter((item) => item.attempts > 0).length, questions.length, "Percent of questions that received an official submission"),
      durationSec: interview.durationSec,
      timeSpentSec: spent,
      timeUsedRatio: interview.durationSec ? Math.min(1, spent / interview.durationSec) : null,
      perQuestion: questions.map((item) => ({ position: item.position, timeSpentSec: item.timeSpentSec, attempts: item.attempts, status: item.status }))
    }
  };
}
