/*
 * Behaviour under a timer, measured from submission times. These are counts about what was submitted and when.
 * They are not a psychological assessment and say nothing about honesty. A score is null when there is no evidence.
 */
/*
 * Versions. An interview is always measured by the version it was created under, so an old report keeps its meaning:
 *   stress-v1.0  every question of the interview is in the timeManagement denominator (all of them were assigned at creation).
 *   stress-v1.1  only questions the candidate actually reached are (Stress questions are now assigned one at a time).
 * The other four scores are identical in both versions. The version of an interview is the `metrics` field of its
 * `configuration.stress`, written at creation; an interview without it is v1.0 and is never re-read as v1.1.
 */
export const STRESS_POLICY = "stress-v1.1";
export const STRESS_POLICY_LEGACY = "stress-v1.0";
export const metricsPolicyOf = (interview: { configuration?: unknown }): typeof STRESS_POLICY | typeof STRESS_POLICY_LEGACY =>
  ((interview.configuration as { stress?: { metrics?: string } } | null)?.stress?.metrics === STRESS_POLICY ? STRESS_POLICY : STRESS_POLICY_LEGACY);

/** A question was reached once it was started, or has an official attempt (so a question closed at the end without ever starting is not). */
export const wasReached = (item: { startedAt?: Date | null; attempts?: number | null }) => Boolean(item.startedAt) || (item.attempts ?? 0) > 0;
export const LATE_FROM = 2 / 3;
export const CLUTCH_FROM = 0.8;
export const RAPID_RETRY_MS = 30_000;

type Pause = { from: string; to: string };

function score(numerator: number, denominator: number, definition: string) {
  return { score: denominator ? Math.round((numerator / denominator) * 100) : null, numerator, denominator, definition };
}

const TIME_MANAGEMENT_V11 = "Percent of the questions you reached that received an official submission. Questions assigned but never reached are not counted; a reached question you skipped or left unanswered counts against you, and a submitted one counts for you whatever its verdict";

/**
 * stress-v1.1 timeManagement = reached questions with an official submission / reached questions.
 *
 *   reached, submitted (solved, failed, or set aside after a submission)   numerator and denominator
 *   reached, no submission (skipped without trying, or left unanswered)    denominator only
 *   not reached (assigned or pending, never started, no attempt)          neither: it cannot change the score
 *
 * The score therefore depends only on what the candidate did with the questions in front of them, not on how many more were assigned.
 * A skip hands over a new question that is reached at once, so skipping without a submission lowers the score and cannot raise it.
 */
function timeManagementV11(interview: { durationSec: number | null }, questions: any[], spent: number) {
  const reached = questions.filter(wasReached);
  const submitted = reached.filter((item) => item.attempts > 0);
  return {
    ...score(submitted.length, reached.length, TIME_MANAGEMENT_V11),
    questionsAssigned: questions.length,
    questionsReached: reached.length,
    questionsWithSubmission: submitted.length,
    questionsUnanswered: reached.length - submitted.length,
    durationSec: interview.durationSec,
    timeSpentSec: spent,
    timeUsedRatio: interview.durationSec ? Math.min(1, spent / interview.durationSec) : null,
    perQuestion: reached.map((item) => ({ position: item.position, timeSpentSec: item.timeSpentSec, attempts: item.attempts, status: item.status }))
  };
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
  const version = metricsPolicyOf(interview);
  return {
    policyVersion: version,
    pressureScore: score(late.filter(accepted).length, late.length, "Percent of official submissions in the final third of the timer that were accepted"),
    recoveryScore: score(recovered.length, struggled.length, "Percent of questions with a failed submission that were later accepted"),
    clutchScore: score(clutch.length, lateTries.length, "Percent of questions tried in the final 20% of the timer, unsolved until then, that were accepted"),
    panicScore: score(rapid, retries, "Percent of retries made within 30 seconds of a failed submission (higher means faster retrying)"),
    timeManagement: version === STRESS_POLICY_LEGACY ? {
      ...score(questions.filter((item) => item.attempts > 0).length, questions.length, "Percent of questions that received an official submission"),
      durationSec: interview.durationSec,
      timeSpentSec: spent,
      timeUsedRatio: interview.durationSec ? Math.min(1, spent / interview.durationSec) : null,
      perQuestion: questions.map((item) => ({ position: item.position, timeSpentSec: item.timeSpentSec, attempts: item.attempts, status: item.status }))
    } : timeManagementV11(interview, questions, spent)
  };
}
