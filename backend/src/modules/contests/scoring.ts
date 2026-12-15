/*
 * contest-v1.0
 * - A problem is solved by the first ACCEPTED graded submission made during your attempt. Later ones are ignored.
 * - Score is the sum of the points of solved problems.
 * - Penalty (minutes) is, for each solved problem, whole minutes from your start to that acceptance, plus
 *   WRONG_PENALTY_MIN for every earlier graded failure on it. Compilation errors and internal errors are not failures.
 * - Rank: higher score, then lower penalty, then earlier last acceptance, then user id (so the order is stable).
 *   Ranks are positions 1, 2, 3... and there are no shared ranks.
 */
export const CONTEST_POLICY = "contest-v1.0";
export const WRONG_PENALTY_MIN = 5;
const FAILURES = new Set(["WRONG_ANSWER", "RUNTIME_ERROR", "TIME_LIMIT_EXCEEDED", "MEMORY_LIMIT_EXCEEDED"]);

export type ScoredProblem = { position: number; questionSlug: string; points: number };
export type ScoredSubmission = { userId: string; questionSlug: string; status: string; verdict: string | null; createdAt: Date };

export function standings(problems: ScoredProblem[], attempts: Array<{ userId: string; startedAt: Date }>, submissions: ScoredSubmission[]) {
  const rows = attempts.map((attempt) => {
    const mine = submissions.filter((row) => row.userId === attempt.userId && row.status === "COMPLETED").sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const results = problems.map((problem) => {
      let wrong = 0;
      for (const row of mine.filter((item) => item.questionSlug === problem.questionSlug)) {
        if (row.verdict === "ACCEPTED") {
          const acceptedAtSec = Math.max(0, Math.round((row.createdAt.getTime() - attempt.startedAt.getTime()) / 1000));
          return { ...problem, solved: true, wrongAttempts: wrong, acceptedAtSec, penaltyMin: Math.floor(acceptedAtSec / 60) + wrong * WRONG_PENALTY_MIN };
        }
        if (row.verdict && FAILURES.has(row.verdict)) wrong++;
      }
      return { ...problem, solved: false, wrongAttempts: wrong, acceptedAtSec: null as number | null, penaltyMin: 0 };
    });
    const solved = results.filter((result) => result.solved);
    return {
      userId: attempt.userId,
      score: solved.reduce((sum, result) => sum + result.points, 0),
      penaltyMin: solved.reduce((sum, result) => sum + result.penaltyMin, 0),
      lastAcceptedAtSec: solved.length ? Math.max(...solved.map((result) => result.acceptedAtSec!)) : null,
      solved: solved.length,
      problems: results
    };
  });
  rows.sort((a, b) => b.score - a.score || a.penaltyMin - b.penaltyMin || (a.lastAcceptedAtSec ?? Infinity) - (b.lastAcceptedAtSec ?? Infinity) || a.userId.localeCompare(b.userId));
  return rows.map((row, index) => ({ ...row, rank: index + 1 }));
}
