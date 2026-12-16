/*
 * Badges are worked out from what is already stored (rating history, submissions, contests, interviews), never awarded and kept separately,
 * so they cannot disagree with the data behind them. A badge is earned when its rule is met, and keeps the date it was first met.
 */
import { LEAGUES } from "../intelligence/rating/league.js";

export type BadgeCategory = "league" | "streak" | "practice" | "contest" | "interview";
export type Badge = {
  code: string; category: BadgeCategory; name: string; description: string; rarity: "common" | "uncommon" | "rare" | "epic";
  earned: boolean; earnedAt: string | null; progress: { current: number; target: number } | null;
};

/** Everything the rules need. Dates are ISO strings, oldest first. */
export type BadgeFacts = {
  peakRating: number;
  /** When the rating first reached each value, by history row: [ISO date, rating after]. */
  ratingPoints: Array<[string, number]>;
  streakReached: Array<[number, string]>; // [days in a row, the date that length was first reached]
  longestStreak: number;
  solvedDates: string[]; hardSolvedDates: string[]; topicsMastered: number;
  contests: Array<{ endedAt: string; rank: number; participants: number; solved: number; problems: number }>;
  interviewDates: string[]; voiceDates: string[];
};

type Rule = { code: string; category: BadgeCategory; name: string; description: string; rarity: Badge["rarity"]; target: number; value: (f: BadgeFacts) => number; at: (f: BadgeFacts) => string | null };
const nth = (dates: string[], n: number) => dates[n - 1] ?? null;

const rules = (): Rule[] => [
  ...LEAGUES.filter((l) => l.key !== "bronze").map((l, i): Rule => ({
    code: `league-${l.key}`, category: "league", name: `${l.name} league`, description: `Reach a rating of ${l.min} or more.`,
    rarity: (["uncommon", "uncommon", "rare", "epic", "epic"] as const)[i]!, target: l.min,
    value: (f) => f.peakRating, at: (f) => f.ratingPoints.find(([, r]) => r >= l.min)?.[0] ?? null
  })),
  ...[7, 30, 100].map((n, i): Rule => ({
    code: `streak-${n}`, category: "streak", name: `${n}-day streak`, description: `Be active ${n} days in a row.`, rarity: (["common", "uncommon", "epic"] as const)[i]!, target: n,
    value: (f) => f.longestStreak, at: (f) => f.streakReached.find(([len]) => len >= n)?.[1] ?? null
  })),
  ...[[1, "First solve", "Solve your first problem.", "common"], [25, "25 solved", "Solve 25 different problems.", "common"], [100, "100 solved", "Solve 100 different problems.", "rare"]].map(([n, name, description, rarity]): Rule => ({
    code: `solved-${n}`, category: "practice", name: name as string, description: description as string, rarity: rarity as Badge["rarity"], target: n as number,
    value: (f) => f.solvedDates.length, at: (f) => nth(f.solvedDates, n as number)
  })),
  ...[[1, "Hard hitter", "Solve a hard problem.", "uncommon"], [10, "Hard mode", "Solve 10 hard problems.", "rare"]].map(([n, name, description, rarity]): Rule => ({
    code: `hard-${n}`, category: "practice", name: name as string, description: description as string, rarity: rarity as Badge["rarity"], target: n as number,
    value: (f) => f.hardSolvedDates.length, at: (f) => nth(f.hardSolvedDates, n as number)
  })),
  { code: "topic-master", category: "practice", name: "Topic master", description: "Solve at least 80% of the problems you tried in a topic, with 2 or more tried.", rarity: "uncommon", target: 1, value: (f) => f.topicsMastered, at: () => null },
  { code: "contest-first", category: "contest", name: "Contestant", description: "Finish a contest.", rarity: "common", target: 1, value: (f) => f.contests.length, at: (f) => f.contests[0]?.endedAt ?? null },
  { code: "contest-top10", category: "contest", name: "Top 10", description: "Finish in the top 10 of a contest with at least 10 people.", rarity: "uncommon", target: 1, value: (f) => f.contests.some((c) => c.participants >= 10 && c.rank <= 10) ? 1 : 0, at: (f) => f.contests.find((c) => c.participants >= 10 && c.rank <= 10)?.endedAt ?? null },
  { code: "contest-podium", category: "contest", name: "Podium", description: "Finish in the top 3 of a contest with at least 3 people.", rarity: "rare", target: 1, value: (f) => f.contests.some((c) => c.participants >= 3 && c.rank <= 3) ? 1 : 0, at: (f) => f.contests.find((c) => c.participants >= 3 && c.rank <= 3)?.endedAt ?? null },
  { code: "contest-win", category: "contest", name: "Contest winner", description: "Come first in a contest with at least 3 people.", rarity: "epic", target: 1, value: (f) => f.contests.some((c) => c.participants >= 3 && c.rank === 1) ? 1 : 0, at: (f) => f.contests.find((c) => c.participants >= 3 && c.rank === 1)?.endedAt ?? null },
  { code: "contest-perfect", category: "contest", name: "Perfect round", description: "Solve every problem in a contest.", rarity: "rare", target: 1, value: (f) => f.contests.some((c) => c.problems > 0 && c.solved === c.problems) ? 1 : 0, at: (f) => f.contests.find((c) => c.problems > 0 && c.solved === c.problems)?.endedAt ?? null },
  { code: "interview-first", category: "interview", name: "First interview", description: "Complete a mock interview.", rarity: "common", target: 1, value: (f) => f.interviewDates.length, at: (f) => nth(f.interviewDates, 1) },
  { code: "interview-5", category: "interview", name: "Interview regular", description: "Complete 5 mock interviews.", rarity: "uncommon", target: 5, value: (f) => f.interviewDates.length, at: (f) => nth(f.interviewDates, 5) },
  { code: "voice-first", category: "interview", name: "Found my voice", description: "Finish a voice interview.", rarity: "common", target: 1, value: (f) => f.voiceDates.length, at: (f) => nth(f.voiceDates, 1) },
  { code: "voice-5", category: "interview", name: "Voice veteran", description: "Finish 5 voice interviews.", rarity: "uncommon", target: 5, value: (f) => f.voiceDates.length, at: (f) => nth(f.voiceDates, 5) }
];

export function evaluateBadges(facts: BadgeFacts): Badge[] {
  return rules().map((rule) => {
    const current = rule.value(facts);
    const earned = current >= rule.target;
    return {
      code: rule.code, category: rule.category, name: rule.name, description: rule.description, rarity: rule.rarity, earned,
      earnedAt: earned ? rule.at(facts) : null,
      progress: rule.target > 1 ? { current: Math.min(current, rule.target), target: rule.target } : null
    };
  });
}

/** The date each streak length was first reached, from the days with activity (YYYY-MM-DD, any order). */
export function streakDates(days: string[]): { longest: number; reached: Array<[number, string]> } {
  const sorted = [...new Set(days)].sort();
  const reached: Array<[number, string]> = []; let run = 0, previous = 0, longest = 0;
  for (const value of sorted) {
    const time = Date.parse(value);
    run = time - previous === 86_400_000 ? run + 1 : 1; previous = time;
    if (run > longest) { longest = run; reached.push([run, value]); }
  }
  return { longest, reached };
}
