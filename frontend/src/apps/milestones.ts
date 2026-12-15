/*
 * Milestones are calculated here from statistics the server already returns. The server stores no badges, XP or
 * achievement history, so nothing is "awarded": a milestone reads as earned exactly when the current figure meets its
 * stated target, and no earned date is shown because none is recorded.
 */
export type Facts = {
  solved: number; hardSolved: number; acceptedSubmissions: number; currentStreak: number; bestStreak: number;
  interviews: number; ratedInterviews: number; topicsMastered: number; topicsExplored: number; focusSessions: number; stressSessions: number;
};
export type Ladder = { id: keyof Facts; title: string; unit: string; tiers: number[]; rule: string };

export const LADDERS: Ladder[] = [
  { id: "solved", title: "Problems solved", unit: "problems", tiers: [1, 5, 10, 25, 50, 100], rule: "Distinct problems with an accepted graded submission" },
  { id: "hardSolved", title: "Hard problems solved", unit: "problems", tiers: [1, 5, 10], rule: "Distinct hard problems with an accepted graded submission" },
  { id: "acceptedSubmissions", title: "Accepted submissions", unit: "submissions", tiers: [10, 50, 100, 250], rule: "Graded submissions the judge accepted, over all difficulties" },
  { id: "bestStreak", title: "Longest streak", unit: "days", tiers: [3, 7, 14, 30], rule: "Consecutive UTC days with a graded submission" },
  { id: "interviews", title: "Interviews completed", unit: "interviews", tiers: [1, 5, 10, 25], rule: "Interviews that reached a completed report" },
  { id: "ratedInterviews", title: "Rating changes", unit: "changes", tiers: [1, 5, 10], rule: "Rating changes recorded in your rating history" },
  { id: "topicsExplored", title: "Topics explored", unit: "topics", tiers: [3, 5, 10], rule: "Topics where you have attempted at least one problem" },
  { id: "topicsMastered", title: "Topics mastered", unit: "topics", tiers: [1, 3, 5], rule: "Topics with at least 2 attempted problems and an 80% solve rate" },
  { id: "focusSessions", title: "Focus sessions", unit: "sessions", tiers: [1, 5, 25], rule: "Completed Deep Work sessions" },
  { id: "stressSessions", title: "Stress sessions", unit: "sessions", tiers: [1, 5], rule: "Finished stress interviews" },
];

export type Evaluated = { id: keyof Facts; title: string; unit: string; rule: string; value: number; tiers: Array<{ target: number; earned: boolean }>; earned: number; next: number | null; progress: number };
export function evaluate(facts: Facts, ladders = LADDERS): Evaluated[] {
  return ladders.map((l) => {
    const value = Math.max(0, facts[l.id] ?? 0);
    const tiers = l.tiers.map((target) => ({ target, earned: value >= target }));
    const next = tiers.find((t) => !t.earned)?.target ?? null;
    const prev = [...tiers].reverse().find((t) => t.earned)?.target ?? 0;
    return { id: l.id, title: l.title, unit: l.unit, rule: l.rule, value, tiers, earned: tiers.filter((t) => t.earned).length, next, progress: next === null ? 1 : (value - prev) / (next - prev) };
  });
}
export const totalEarned = (rows: Evaluated[]) => ({ earned: rows.reduce((n, r) => n + r.earned, 0), total: rows.reduce((n, r) => n + r.tiers.length, 0) });

/** The last `count` UTC days ending at `today`, oldest first, each marked active if it is in `active` (YYYY-MM-DD). */
export function lastDays(count: number, active: Set<string>, today = new Date()): Array<{ date: string; active: boolean }> {
  const end = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Array.from({ length: count }, (_, i) => { const date = new Date(end - (count - 1 - i) * 86_400_000).toISOString().slice(0, 10); return { date, active: active.has(date) }; });
}
