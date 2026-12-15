/* Pure helpers for Skill DNA. They only rearrange and compare figures the server returned; none of them scores anything. */
import type { Mastery, Signal, Trends } from "../services/intelligence.ts";
import type { TopicNode } from "../services/learning.ts";

export type Axis = { key: string; label: string; value: number | null; n: number; confidence: number; angle: number; point: [number, number] | null; anchor: [number, number] };

/** Axes for the ratio-valued signals. An axis with no measurement has no point and is never drawn as zero. */
export function radarAxes(signals: Signal[], radius = 80, cx = 100, cy = 100): Axis[] {
  const ratios = signals.filter((s) => s.unit === "ratio");
  return ratios.map((s, i) => {
    const angle = (i / ratios.length) * Math.PI * 2 - Math.PI / 2;
    const at = (r: number): [number, number] => [+(cx + Math.cos(angle) * r).toFixed(2), +(cy + Math.sin(angle) * r).toFixed(2)];
    const value = s.status === "measured" && s.value !== null ? Math.max(0, Math.min(1, s.value)) : null;
    return { key: s.key, label: s.label, value, n: s.n, confidence: s.confidence, angle, point: value === null ? null : at(radius * value), anchor: at(radius + 16) };
  });
}
export const radarPath = (axes: Axis[]) => axes.filter((a) => a.point).map((a, i) => `${i ? "L" : "M"}${a.point![0]} ${a.point![1]}`).join("") + (axes.filter((a) => a.point).length > 2 ? "Z" : "");

export type Tile = { slug: string; name: string; count: number; attempted: number; solved: number; mastery: number | null; confidence: number; patterns: Array<{ slug: string; name: string; attempted: number; solved: number; mastery: number | null; confidence: number }> };

/** The bank's topics, each joined to the user's mastery by slug. No attempts means mastery is null, not 0. */
export function mergeMap(tree: TopicNode[], topics: Mastery[], patterns: Mastery[]): Tile[] {
  const t = new Map(topics.map((m) => [m.slug, m])), p = new Map(patterns.map((m) => [m.slug, m]));
  const fold = (m: Mastery | undefined) => ({ attempted: m?.attempted ?? 0, solved: m?.solved ?? 0, mastery: m && m.attempted > 0 ? m.mastery : null, confidence: m?.confidence ?? 0 });
  return tree.map((node) => ({ slug: node.slug, name: node.name, count: node.count, ...fold(t.get(node.slug)), patterns: node.patterns.map((q) => ({ slug: q.slug, name: q.name, ...fold(p.get(q.slug)) })) }));
}

export type Tone = "none" | "weak" | "mid" | "strong";
export function tone(mastery: number | null, weakBelow = 0.6, strongFrom = 0.8): Tone {
  if (mastery === null) return "none";
  const ratio = mastery / 100;
  return ratio < weakBelow ? "weak" : ratio >= strongFrom ? "strong" : "mid";
}

export type Window = { submissions: number; accepted: number; accuracy: number | null; weeks: number };
const sum = (weeks: Trends["weeks"]): Window => {
  const submissions = weeks.reduce((n, w) => n + w.submissions, 0), accepted = weeks.reduce((n, w) => n + w.accepted, 0);
  return { submissions, accepted, accuracy: submissions ? accepted / submissions : null, weeks: weeks.length };
};
/** Compares the latest `size` weeks with the `size` weeks before them, from the server's weekly counts. */
export function compareWindows(weeks: Trends["weeks"], size = 4): { recent: Window; before: Window; change: number | null } {
  const recent = sum(weeks.slice(-size)), before = sum(weeks.slice(-size * 2, -size));
  return { recent, before, change: recent.accuracy !== null && before.accuracy !== null ? recent.accuracy - before.accuracy : null };
}

/** Whole-number percent, or null. */
export const percent = (ratio: number | null | undefined) => (ratio === null || ratio === undefined ? null : Math.round(ratio * 100));
export const duration = (sec: number) => (sec < 90 ? `${Math.round(sec)} s` : sec < 5400 ? `${Math.round(sec / 60)} min` : `${(sec / 3600).toFixed(1)} h`);

/** slug -> display name, for topics, subtopics and patterns. Unknown slugs fall back to the slug itself. */
export function nameMap(tree: TopicNode[]) {
  const names = new Map<string, string>();
  for (const t of tree) { names.set(t.slug, t.name); for (const n of [...t.subtopics, ...t.patterns]) names.set(n.slug, n.name); }
  return (slug: string) => names.get(slug) ?? slug.replaceAll("-", " ");
}
