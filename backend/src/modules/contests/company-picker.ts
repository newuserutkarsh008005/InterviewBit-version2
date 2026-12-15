/*
 * Choosing the problems of a company contest from the stored company data. Deterministic: the same data and the same count always give
 * the same contest. A mix of easy, medium and hard, each tier filled from the questions the company asks most often (most recent first
 * when equally frequent), ordered easy to hard.
 */
import { difficultyOf, testsFromRecord, type QuestionRecord } from "../questions/bank.js";

export const POINTS = { EASY: 100, MEDIUM: 200, HARD: 300 } as const;
const TIERS = ["EASY", "MEDIUM", "HARD"] as const;
const RECENT = ["LAST_30_DAYS", "LAST_3_MONTHS", "LAST_6_MONTHS", "OLDER"];

export type Pick = { slug: string; title: string; difficulty: (typeof TIERS)[number]; points: number; frequency: number | null; recency: string };

/** How many of each tier for `count` problems: about 40% easy, 20% hard (at least one once there are four), the rest medium. */
export function tierCounts(count: number) {
  const hard = Math.max(count >= 4 ? 1 : 0, Math.round(count * 0.2));
  const easy = Math.round(count * 0.4);
  return { EASY: easy, MEDIUM: count - easy - hard, HARD: hard };
}

export function pickProblems(records: QuestionRecord[], companySlug: string, count: number): Pick[] {
  const seenProblems = new Set<string>();
  const candidates = records
    .filter((record) => testsFromRecord(record).length > 0)
    .map((record) => ({ record, link: record.companyDetails?.find((item) => item.slug === companySlug) }))
    .filter((item): item is { record: QuestionRecord; link: NonNullable<typeof item.link> } => !!item.link)
    .sort((a, b) =>
      (b.link.frequency ?? 0) - (a.link.frequency ?? 0)
      || RECENT.indexOf(a.link.recency) - RECENT.indexOf(b.link.recency)
      || a.record.slug.localeCompare(b.record.slug))
    // The bank can hold one LeetCode problem under two topics; a contest should not contain the same problem twice.
    .filter(({ record }) => { const key = record.sourceUrl ?? record.slug; if (seenProblems.has(key)) return false; seenProblems.add(key); return true; });

  const tier = (item: (typeof candidates)[number]) => (TIERS as readonly string[]).includes(difficultyOf(item.record)) ? difficultyOf(item.record) as (typeof TIERS)[number] : "MEDIUM";
  const chosen = new Set<(typeof candidates)[number]>();
  const wanted = tierCounts(count);
  for (const name of TIERS) candidates.filter((item) => tier(item) === name).slice(0, wanted[name]).forEach((item) => chosen.add(item));
  // A tier with too few questions is made up from the company's other most-asked questions.
  for (const item of candidates) { if (chosen.size >= count) break; chosen.add(item); }

  return [...chosen]
    .sort((a, b) => TIERS.indexOf(tier(a)) - TIERS.indexOf(tier(b)) || candidates.indexOf(a) - candidates.indexOf(b)) // candidates are already in most-asked, most-recent, then name order
    .map((item) => ({ slug: item.record.slug, title: item.record.title, difficulty: tier(item), points: POINTS[tier(item)], frequency: item.link.frequency, recency: item.link.recency }));
}
