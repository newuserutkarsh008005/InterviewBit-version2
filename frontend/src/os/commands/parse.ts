export type Parsed = { ok: true; tokens: string[] } | { ok: false; error: string };

/** Splits a line into words. Quotes group words and a backslash escapes the next character. Nothing else is interpreted. */
export function tokenize(line: string): Parsed {
  const tokens: string[] = [];
  let current = "";
  let started = false;
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === "\\" && i + 1 < line.length) { current += line[++i]; started = true; continue; }
    if (quote) { if (ch === quote) quote = null; else current += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; started = true; continue; }
    if (/\s/.test(ch)) { if (started) { tokens.push(current); current = ""; started = false; } continue; }
    current += ch; started = true;
  }
  if (quote) return { ok: false, error: `Unclosed ${quote === '"' ? "double" : "single"} quote` };
  if (started) tokens.push(current);
  return { ok: true, tokens };
}

/** Edit distance, capped so long strings stay cheap. */
export function distance(a: string, b: string, cap = 3): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

export type Match<T> = { found: T } | { found: null; ambiguous: T[] } | { found: null; ambiguous: []; near: T[] };

/**
 * Finds one item by what was typed: exact name, then a unique prefix, then a unique word-prefix.
 * When nothing matches, `near` lists close spellings so the error can say what was probably meant.
 */
export function resolve<T>(items: ReadonlyArray<T>, input: string, names: (item: T) => string[]): Match<T> {
  const q = input.trim().toLowerCase();
  const lower = (item: T) => names(item).map((n) => n.toLowerCase());
  const exact = items.filter((item) => lower(item).includes(q));
  if (exact.length === 1) return { found: exact[0]! };
  if (exact.length > 1) return { found: null, ambiguous: exact };
  const prefix = items.filter((item) => lower(item).some((n) => n.startsWith(q)));
  if (prefix.length === 1) return { found: prefix[0]! };
  if (prefix.length > 1) return { found: null, ambiguous: prefix };
  const word = items.filter((item) => lower(item).some((n) => n.split(/[\s-]+/).some((w) => w.startsWith(q))));
  if (word.length === 1) return { found: word[0]! };
  if (word.length > 1) return { found: null, ambiguous: word };
  const near = items
    .map((item) => ({ item, d: Math.min(...lower(item).map((n) => distance(q, n))) }))
    .filter((x) => x.d <= Math.max(1, Math.ceil(q.length / 3)))
    .sort((a, b) => a.d - b.d)
    .slice(0, 3)
    .map((x) => x.item);
  return { found: null, ambiguous: [], near };
}

export const commonPrefix = (words: string[]) => words.reduce((a, b) => { let i = 0; while (i < a.length && i < b.length && a[i]!.toLowerCase() === b[i]!.toLowerCase()) i++; return a.slice(0, i); });
