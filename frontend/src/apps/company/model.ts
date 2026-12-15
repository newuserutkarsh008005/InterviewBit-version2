import type { Submission } from "../../services/learning.ts";

/*
 * Pure logic for Company Lab. Nothing here invents data: names are the API's `name` (or the slug) tidied for reading, counts and
 * scores are whatever the API returned, and question status comes only from submissions the account actually made.
 */

export type CompanyItem = { slug: string; name?: string; questionCount: number };
export type CompanySort = "name" | "count";

/** "accenture54" -> "Accenture", "tcs" -> "TCS", "goldman-sachs" -> "Goldman Sachs". Names that already have capitals are kept as they are. */
export function displayName(raw: string | undefined, slug = ""): string {
  const source = (raw ?? "").trim() || slug;
  const spaced = source.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  // A database suffix such as "accenture54": digits stuck to the end of a word of at least three letters.
  const stripped = spaced.replace(/^(.*?[a-z]{3,})\d+$/i, "$1").trim() || spaced;
  if (/[A-Z]/.test(stripped)) return stripped;
  const words = stripped.split(" ");
  return words.map((w) => (words.length === 1 && w.length <= 3 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");
}

export const searchText = (c: CompanyItem) => `${displayName(c.name, c.slug)} ${c.slug}`.toLowerCase();

export function visibleCompanies(rows: ReadonlyArray<CompanyItem>, needle: string, sort: CompanySort): CompanyItem[] {
  const q = needle.trim().toLowerCase();
  const byName = (a: CompanyItem, b: CompanyItem) => displayName(a.name, a.slug).localeCompare(displayName(b.name, b.slug), undefined, { sensitivity: "base" });
  return rows.filter((c) => !q || searchText(c).includes(q)).sort(sort === "count" ? (a, b) => b.questionCount - a.questionCount || byName(a, b) : byName);
}

/** The first letter to file a company under, for the A-Z grouping. */
export const initialOf = (c: CompanyItem) => (displayName(c.name, c.slug).charAt(0) || "#").toUpperCase();

export type SolveStatus = { solved: Set<string>; attempted: Set<string>; /** False when only part of the history was read. */ complete: boolean; read: number };

/** Official means a SUBMIT. Accepted means solved; any other graded submit means attempted. */
export function statusFrom(rows: ReadonlyArray<Pick<Submission, "kind" | "verdict" | "status" | "questionSlug">>, complete: boolean): SolveStatus {
  const solved = new Set<string>(), attempted = new Set<string>();
  for (const r of rows) {
    if (r.kind !== "SUBMIT" || !r.questionSlug || (r.status && r.status !== "COMPLETED")) continue;
    attempted.add(r.questionSlug);
    if (r.verdict === "ACCEPTED") solved.add(r.questionSlug);
  }
  return { solved, attempted, complete, read: rows.length };
}

export type QuestionState = "solved" | "attempted" | "new" | "unknown";
/** Solved and attempted are always right. "new" is only claimed when the whole history was read, otherwise it is "unknown". */
export const stateOf = (status: SolveStatus | undefined, slug: string): QuestionState =>
  !status ? "unknown" : status.solved.has(slug) ? "solved" : status.attempted.has(slug) ? "attempted" : status.complete ? "new" : "unknown";

/** Reads pages until the server's total is reached or `maxPages` is hit. */
export async function readHistory<T>(page: (n: number) => Promise<{ items: T[]; total: number }>, maxPages = 6): Promise<{ rows: T[]; complete: boolean }> {
  const rows: T[] = [];
  for (let n = 1; n <= maxPages; n++) {
    const got = await page(n);
    rows.push(...got.items);
    if (!got.items.length || rows.length >= got.total) return { rows, complete: true };
  }
  return { rows, complete: false };
}

export type Item = { slug: string; difficulty: string };
/** Where "Practice questions" goes: the first problem not yet solved, else the first one. */
export const nextToPractice = <T extends { slug: string }>(list: ReadonlyArray<T>, status: SolveStatus | undefined): T | undefined =>
  list.find((q) => stateOf(status, q.slug) !== "solved") ?? list[0];

export const DIFFICULTY_ORDER = ["EASY", "MEDIUM", "HARD"] as const;
/** Difficulty counts in a fixed order, only for levels the API reported. */
export const difficultyMix = (counts: Record<string, number>) =>
  [...DIFFICULTY_ORDER.filter((k) => counts[k] !== undefined), ...Object.keys(counts).filter((k) => !(DIFFICULTY_ORDER as readonly string[]).includes(k))].map((k) => ({ level: k, count: counts[k]! }));

export type StatusFilter = "all" | "solved" | "attempted" | "new";
export function filterQuestions<T extends { slug: string; difficulty: string }>(list: ReadonlyArray<T>, level: string, state: StatusFilter, status: SolveStatus | undefined): T[] {
  return list.filter((q) => (level === "all" || q.difficulty === level) && (state === "all" || stateOf(status, q.slug) === state));
}

export const topicName = (topics: ReadonlyArray<{ slug: string; name: string }> | undefined, slug: string) => topics?.find((t) => t.slug === slug)?.name ?? slug;
