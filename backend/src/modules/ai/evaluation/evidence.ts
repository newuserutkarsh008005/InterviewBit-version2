/*
 * The controlled evidence package sent to the AI (blueprint section 10.2). Built from an explicit whitelist: a field is sent because it is
 * listed here, never because it exists on a row. Never included: hidden or visible test data, expected outputs, reference solutions,
 * program output (stdout, stderr, compiler output, diagnostics, which can echo test data), the user's identity, email or id, or any secret.
 */
export type Clip = (code: string) => string;

const seconds = (from: Date | null | undefined, to: Date | null | undefined) => (from && to ? Math.round((to.getTime() - from.getTime()) / 1000) : null);

const questionFacts = (question: any) => ({
  title: question.title,
  difficulty: question.difficulty,
  statement: question.statement,
  constraints: question.constraints,
  expectedTimeComplexity: question.expectedTimeComplexity,
  expectedSpaceComplexity: question.expectedSpaceComplexity,
  acceptableApproaches: question.acceptableApproaches,
  commonMistakes: question.commonMistakes
});

const judge = (row: any, startedAt: Date | null | undefined, clip: Clip) => ({
  secondsIntoInterview: startedAt ? seconds(startedAt, row.createdAt) : null,
  language: row.language,
  verdict: row.verdict ?? null,
  passedTests: row.passedTests ?? null,
  totalTests: row.totalTests ?? null,
  runtimeMs: row.runtimeMs ?? row.executionTime ?? null,
  memoryKb: row.memoryKb ?? row.memoryUsed ?? null,
  code: clip(row.sourceCode)
});

/** Graded, completed submissions only, oldest first, keeping the first and the most recent ones when there are many. */
const graded = (rows: any[], keep: number) => {
  const done = rows.filter((row) => row.kind === "SUBMIT" && row.status === "COMPLETED").sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return done.length <= keep ? done : [done[0], ...done.slice(done.length - (keep - 1))];
};

export function interviewEvidence(input: {
  interview: { mode: string; status: string; durationSec: number | null; startedAt: Date | null };
  questions: any[];
  stress: null | { scores: Record<string, number | null>; behaviour: { monitored: boolean; counts: Record<string, number> } | null };
  clip: Clip;
  perQuestionSubmissions: number;
}) {
  const { interview, questions, stress, clip } = input;
  return {
    interview: { mode: interview.mode, endedBy: interview.status === "COMPLETED" ? "COMPLETED" : "TIMEOUT", durationSec: interview.durationSec, questionsAssigned: questions.length },
    questions: questions.filter((item) => item.startedAt || item.attempts > 0).map((item) => ({
      position: item.position,
      ...questionFacts(item.question),
      progress: { status: item.status, attempts: item.attempts, timeSpentSec: item.timeSpentSec, finalVerdict: item.finalVerdict ?? null },
      gradedSubmissions: graded(item.submissions, input.perQuestionSubmissions).map((row) => judge(row, interview.startedAt, clip))
    })),
    stress: stress && {
      scores: stress.scores,
      scoreNotes: "Timing-based scores and a client-reported focus score. A null score means there was not enough evidence.",
      behaviour: stress.behaviour && { monitored: stress.behaviour.monitored, eventCounts: stress.behaviour.counts, source: "client-reported, unverified" }
    }
  };
}

export function practiceEvidence(input: { question: any; submission: any; earlier: any[]; clip: Clip }) {
  const { question, submission, earlier, clip } = input;
  return {
    question: questionFacts(question),
    submission: judge(submission, null, clip),
    earlierGradedAttempts: earlier.map((row) => ({ verdict: row.verdict ?? null, passedTests: row.passedTests ?? null, totalTests: row.totalTests ?? null }))
  };
}
