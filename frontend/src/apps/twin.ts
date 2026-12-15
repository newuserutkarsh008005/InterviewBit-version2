/* Habit and mistake figures counted from the user's own graded submissions. Counting only: nothing here is predicted or scored. */
import type { Submission } from "../services/learning.ts";

/** A graded attempt: a submission with a verdict. Runs are practice, and an internal error is the platform's fault, not a mistake. */
export const graded = (rows: Submission[]) => rows.filter((r) => r.kind === "SUBMIT" && !!r.verdict && r.verdict !== "INTERNAL_ERROR");
const accepted = (r: Submission) => r.verdict === "ACCEPTED";
const time = (r: Submission) => Date.parse(r.createdAt);

export type Failure = { verdict: string; count: number; share: number };
/** Every non-accepted verdict with its count and its share of all failures. */
export function failureBreakdown(rows: Submission[]): Failure[] {
  const fails = graded(rows).filter((r) => !accepted(r));
  const counts = new Map<string, number>();
  for (const r of fails) counts.set(r.verdict!, (counts.get(r.verdict!) ?? 0) + 1);
  return [...counts].map(([verdict, count]) => ({ verdict, count, share: count / fails.length })).sort((a, b) => b.count - a.count || a.verdict.localeCompare(b.verdict));
}
/** A mistake "recurs" when the same verdict shows up at least `min` times. The threshold is shown to the user. */
export const recurring = (breakdown: Failure[], min = 3) => breakdown.filter((f) => f.count >= min);

export type Stuck = { slug: string; failures: number; solved: boolean };
/** Problems (practice rows only: interview rows carry no slug) with at least `min` failed graded attempts. */
export function repeatedFailures(rows: Submission[], min = 3): Stuck[] {
  const by = new Map<string, { failures: number; solved: boolean }>();
  for (const r of graded(rows)) {
    if (!r.questionSlug) continue;
    const e = by.get(r.questionSlug) ?? { failures: 0, solved: false };
    if (accepted(r)) e.solved = true; else e.failures++;
    by.set(r.questionSlug, e);
  }
  return [...by].map(([slug, e]) => ({ slug, ...e })).filter((e) => e.failures >= min).sort((a, b) => b.failures - a.failures || a.slug.localeCompare(b.slug));
}

export type Hour = { hour: number; submissions: number; accepted: number };
export function hourHistogram(rows: Submission[], hourOf: (d: Date) => number = (d) => d.getHours()): Hour[] {
  const bins: Hour[] = Array.from({ length: 24 }, (_, hour) => ({ hour, submissions: 0, accepted: 0 }));
  for (const r of graded(rows)) { const t = time(r); if (!Number.isFinite(t)) continue; const bin = bins[hourOf(new Date(t))]!; bin.submissions++; if (accepted(r)) bin.accepted++; }
  return bins;
}
/** The busiest `width` consecutive hours (wrapping past midnight). Null when there are too few submissions to call it a habit. */
export function peakWindow(bins: Hour[], width = 3, minTotal = 10): { from: number; to: number; submissions: number; total: number } | null {
  const total = bins.reduce((n, b) => n + b.submissions, 0);
  if (total < minTotal) return null;
  let best = { from: 0, submissions: -1 };
  for (let from = 0; from < 24; from++) { let n = 0; for (let k = 0; k < width; k++) n += bins[(from + k) % 24]!.submissions; if (n > best.submissions) best = { from, submissions: n }; }
  return { from: best.from, to: (best.from + width) % 24, submissions: best.submissions, total };
}

export function languageShare(rows: Submission[]) {
  const g = graded(rows); const counts = new Map<string, number>();
  for (const r of g) counts.set(r.language.toLowerCase(), (counts.get(r.language.toLowerCase()) ?? 0) + 1);
  return [...counts].map(([language, count]) => ({ language, count, share: count / g.length })).sort((a, b) => b.count - a.count || a.language.localeCompare(b.language));
}

/** For problems solved in the rows (practice only), how many graded attempts came before the first accepted one. */
export function attemptsBeforeSolve(rows: Submission[]) {
  const by = new Map<string, Submission[]>();
  for (const r of graded(rows)) if (r.questionSlug) by.set(r.questionSlug, [...(by.get(r.questionSlug) ?? []), r]);
  const tries: number[] = [];
  for (const list of by.values()) { const ordered = list.sort((a, b) => time(a) - time(b)); const at = ordered.findIndex(accepted); if (at >= 0) tries.push(at + 1); }
  return { solved: tries.length, firstTry: tries.filter((n) => n === 1).length, mean: tries.length ? tries.reduce((a, b) => a + b, 0) / tries.length : null };
}
export const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;
