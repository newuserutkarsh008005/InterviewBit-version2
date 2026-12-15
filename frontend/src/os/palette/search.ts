export type Result = { id: string; label: string; hint: string; keywords?: string };

/** Lower is better; null means no match. Every typed word must appear somewhere. */
export function score(entry: Result, query: string): number | null {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const label = entry.label.toLowerCase();
  const all = `${label} ${entry.hint} ${entry.keywords ?? ""}`.toLowerCase();
  if (!words.every((word) => all.includes(word))) return null;
  const q = words.join(" ");
  if (!q || label.startsWith(q)) return 0;
  if (label.split(" ").some((part) => part.startsWith(words[0]!))) return 1;
  return words.every((word) => label.includes(word)) ? 2 : 3;
}

export function rank<T extends Result>(entries: T[], query: string, limit = 30): T[] {
  return entries
    .map((entry, order) => ({ entry, order, points: score(entry, query) }))
    .filter((item) => item.points !== null)
    .sort((a, b) => a.points! - b.points! || a.order - b.order)
    .slice(0, limit)
    .map((item) => item.entry);
}
