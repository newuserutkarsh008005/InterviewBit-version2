/* Pure helpers for the Admin Console: nothing here touches the network or the page. */

/** The backend refuses a reason shorter than 5 or longer than 1000 characters once trimmed; the dialog says so before asking. */
export const REASON_MIN = 5, REASON_MAX = 1000;
export function validateReason(reason: string): { ok: boolean; message: string } {
  const n = reason.trim().length;
  if (n === 0) return { ok: false, message: "A reason is required." };
  if (n < REASON_MIN) return { ok: false, message: `Give at least ${REASON_MIN} characters (${n} so far).` };
  if (n > REASON_MAX) return { ok: false, message: `Keep it under ${REASON_MAX} characters.` };
  return { ok: true, message: "" };
}

export const pageCount = (total: number, limit: number) => Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, limit)));
export const clampPage = (page: number, total: number, limit: number) => Math.min(Math.max(1, page), pageCount(total, limit));
export const showing = (page: number, limit: number, total: number, shown: number) =>
  total === 0 || shown === 0 ? "0 results" : `${(page - 1) * limit + 1}–${(page - 1) * limit + shown} of ${total}`;

/** Change since the previous period, as text. A zero or missing baseline gives no percentage rather than a made-up one. */
export function formatDelta(value: number, previous: number | null | undefined): { text: string; direction: "up" | "down" | "flat" | "none" } {
  if (previous === null || previous === undefined || !Number.isFinite(previous)) return { text: "No earlier period to compare", direction: "none" };
  if (previous === 0) return value === 0 ? { text: "No change", direction: "flat" } : { text: `Up from 0`, direction: "up" };
  const pct = ((value - previous) / Math.abs(previous)) * 100;
  if (Math.abs(pct) < 0.05) return { text: "No change", direction: "flat" };
  return { text: `${pct > 0 ? "+" : "−"}${Math.abs(pct).toFixed(Math.abs(pct) < 10 ? 1 : 0)}% vs previous`, direction: pct > 0 ? "up" : "down" };
}

export const compact = (n: number) => (Math.abs(n) >= 10_000 ? new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n) : new Intl.NumberFormat("en").format(n));
export const seconds = (s: number) => (s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`);
export const percent = (fraction: number) => `${(fraction * 100).toFixed(fraction < 0.1 ? 1 : 0)}%`;

/* ---- before and after ---- */
export type Change = { path: string; kind: "added" | "removed" | "changed"; before?: unknown; after?: unknown };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Every field that differs, as a flat list with dotted paths. Arrays are compared whole, so an edited list shows as one change. */
export function diffJson(before: unknown, after: unknown, path = ""): Change[] {
  if (isObject(before) && isObject(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().flatMap((key) => {
      const at = path ? `${path}.${key}` : key;
      if (!(key in before)) return [{ path: at, kind: "added" as const, after: after[key] }];
      if (!(key in after)) return [{ path: at, kind: "removed" as const, before: before[key] }];
      return diffJson(before[key], after[key], at);
    });
  }
  if (same(before, after)) return [];
  const at = path || "(value)";
  if (before === undefined || before === null) return after === undefined || after === null ? [] : [{ path: at, kind: "added", after }];
  if (after === undefined || after === null) return [{ path: at, kind: "removed", before }];
  return [{ path: at, kind: "changed", before, after }];
}
export const show = (v: unknown) => (v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v));

/* ---- CSV download ---- */
export const csvName = (prefix: string, now = new Date()) => `${prefix}-${now.toISOString().slice(0, 10)}.csv`;

/* ---- sections ---- */
export type SectionId = "overview" | "site" | "contests" | "questions" | "users" | "companies" | "content" | "ai" | "announcements" | "failures" | "audit";
export type Section = { id: SectionId; label: string; group: string; /** What the top-bar search does here, or null when it does nothing. */ search: string | null; /** Whether the date range applies. */ range: boolean };
export const SECTIONS: ReadonlyArray<Section> = [
  { id: "overview", label: "Overview", group: "Monitor", search: null, range: true },
  { id: "site", label: "Site analytics", group: "Monitor", search: null, range: true },
  { id: "contests", label: "Contests", group: "Operate", search: null, range: false },
  { id: "questions", label: "Questions", group: "Operate", search: "Search questions by title or slug", range: false },
  { id: "users", label: "Users", group: "Operate", search: "Search users by name or email", range: false },
  { id: "companies", label: "Companies", group: "Operate", search: "Search companies", range: false },
  { id: "content", label: "Modes content", group: "Operate", search: "Search mode questions", range: false },
  { id: "ai", label: "AI & Voice", group: "Platform", search: null, range: true },
  { id: "announcements", label: "Announcements", group: "Platform", search: null, range: false },
  { id: "failures", label: "Failures", group: "Platform", search: null, range: false },
  { id: "audit", label: "Audit log", group: "Platform", search: "Filter by action, for example user.suspend", range: true },
];
export const GROUPS = [...new Set(SECTIONS.map((s) => s.group))].map((group) => ({ group, sections: SECTIONS.filter((s) => s.group === group) }));
export const sectionOf = (id: string | undefined): Section => SECTIONS.find((s) => s.id === id) ?? SECTIONS[0]!;

/** A date range as the `from` and `to` an API filter takes (UTC). A preset counts back from `now`. */
export function rangeToDates(range: { preset: "24h" | "7d" | "30d" | "90d" } | { from: string; to: string }, now = new Date()): { from: string; to: string } {
  if ("from" in range) return { from: `${range.from}T00:00:00.000Z`, to: `${range.to}T23:59:59.999Z` };
  const hours = { "24h": 24, "7d": 168, "30d": 720, "90d": 2160 }[range.preset];
  return { from: new Date(now.getTime() - hours * 3_600_000).toISOString(), to: now.toISOString() };
}

/* ---- site analytics maths ---- */
/** Each funnel step as a share of the first and of the step before it. A zero before-step gives no percentage. */
export function conversion(steps: ReadonlyArray<{ label: string; count: number }>) {
  return steps.map((s, i) => ({
    label: s.label, count: s.count,
    ofFirst: steps[0] && steps[0].count > 0 ? s.count / steps[0].count : null,
    ofPrevious: i === 0 ? null : steps[i - 1]!.count > 0 ? s.count / steps[i - 1]!.count : null,
  }));
}
/** Retained visitors per week as a share of the cohort. An empty cohort gives nulls, not zeros. */
export const retentionPercent = (c: { size: number; retained: number[] }) => c.retained.map((n) => (c.size > 0 ? n / c.size : null));

export type Alert = { id: string; tone: "bad" | "warn"; text: string };
/** What deserves attention, from real signals only. Each input is optional: a source that is not available simply contributes nothing. */
export function buildAlerts(input: { failures?: number; switchesOff?: string[]; slowRoutes?: Array<{ route: string; p95: number; errorRate: number }> }): Alert[] {
  const out: Alert[] = [];
  if (input.failures && input.failures > 0) out.push({ id: "failures", tone: "bad", text: `${input.failures} recorded failure${input.failures === 1 ? "" : "s"}. See Failures.` });
  for (const name of input.switchesOff ?? []) out.push({ id: `off:${name}`, tone: "warn", text: `Switched off: ${name}.` });
  for (const r of input.slowRoutes ?? []) {
    if (r.errorRate >= 0.05) out.push({ id: `err:${r.route}`, tone: "bad", text: `${r.route} fails ${percent(r.errorRate)} of requests.` });
    else if (r.p95 >= 1500) out.push({ id: `slow:${r.route}`, tone: "warn", text: `${r.route} is slow: p95 ${Math.round(r.p95)} ms.` });
  }
  return out;
}
export const sum = (points: ReadonlyArray<{ value: number }>) => points.reduce((n, p) => n + p.value, 0);
export const VITAL_GOOD: Record<string, [number, number]> = { LCP: [2500, 4000], INP: [200, 500], CLS: [0.1, 0.25], FCP: [1800, 3000], TTFB: [800, 1800] };

/* ---- contests ---- */
export const slugify = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100);
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export type ContestForm = { title: string; slug: string; startsAt: string; endsAt: string; durationMin: number; problemCount?: number };
/** What is wrong with a contest form, or an empty list. The server checks again; this saves a round trip and says it in plain words. */
export function contestProblems(f: ContestForm, now = new Date()): string[] {
  const out: string[] = [];
  const start = new Date(f.startsAt), end = new Date(f.endsAt);
  if (f.title !== undefined && !f.title.trim()) out.push("Add a title.");
  if (f.slug && !SLUG.test(f.slug)) out.push("The slug may use lowercase letters, digits and single hyphens.");
  if (!f.startsAt || Number.isNaN(start.getTime())) out.push("Choose a start time.");
  if (!f.endsAt || Number.isNaN(end.getTime())) out.push("Choose an end time.");
  if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
    if (end <= start) out.push("The end must be after the start.");
    else if (f.durationMin * 60 > (end.getTime() - start.getTime()) / 1000) out.push("The duration cannot be longer than the contest window.");
    if (end <= now) out.push("The window has already passed.");
  }
  if (!Number.isInteger(f.durationMin) || f.durationMin < 5 || f.durationMin > 480) out.push("Duration must be 5 to 480 minutes.");
  if (f.problemCount !== undefined && (!Number.isInteger(f.problemCount) || f.problemCount < 2 || f.problemCount > 10)) out.push("Choose 2 to 10 problems.");
  return out;
}
export type Pick = { questionSlug: string; points: number };
export function movePick<T>(list: ReadonlyArray<T>, index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const copy = [...list]; [copy[index], copy[to]] = [copy[to]!, copy[index]!];
  return copy;
}
export function picksProblem(picks: ReadonlyArray<Pick>): string {
  if (picks.length === 0) return "Add at least one problem.";
  if (picks.length > 20) return "A contest can have at most 20 problems.";
  if (new Set(picks.map((p) => p.questionSlug)).size !== picks.length) return "A question can appear only once.";
  if (picks.some((p) => !Number.isInteger(p.points) || p.points < 1 || p.points > 1000)) return "Points must be whole numbers from 1 to 1000.";
  return "";
}
/** `datetime-local` text to an ISO instant, or "" when it is not a date. */
export const toIso = (local: string) => { const d = new Date(local); return Number.isNaN(d.getTime()) ? "" : d.toISOString(); };

/* ---- test cases ---- */
/** Test input and expected output are typed as JSON; text that is not JSON is kept as a plain string. */
export function parseCaseValue(text: string): { value: unknown; json: boolean } {
  try { return { value: JSON.parse(text), json: true }; } catch { return { value: text, json: false }; }
}
export const caseText = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 2));
