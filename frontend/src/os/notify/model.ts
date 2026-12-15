/*
 * Notifications are of two kinds and are never mixed up. "This device" ones are made by this app and kept in this browser.
 * "Account" ones are rows on the server (GET /notifications). Each carries its origin so the list can say which is which.
 */
export type Level = "info" | "success" | "warning" | "error";
export type Category = "focus" | "practice" | "system" | "data";
export const CATEGORIES: ReadonlyArray<{ id: Category; label: string; about: string }> = [
  { id: "focus", label: "Deep Work", about: "A focus session ends or runs over" },
  { id: "practice", label: "Practice", about: "Results of submissions made in Code Studio" },
  { id: "system", label: "System", about: "Connection and session changes" },
  { id: "data", label: "Your data", about: "Imports, exports and deletions on this device" },
];

export type LocalNote = { id: string; title: string; body: string; level: Level; category: Category; appId: string | null; path: string | null; at: number; read: boolean };
export type NoteInput = { title: string; body?: string; level?: Level; category: Category; appId?: string; path?: string };

export type NotifyPrefs = {
  /** Which kinds of device notification are kept at all. */
  categories: Record<Category, boolean>;
  /** Show a brief pop-up for new ones. */
  toasts: boolean;
  /** Keep quiet: notifications are still stored and counted, but nothing pops up. */
  quiet: boolean;
  /** List account notifications from the server. */
  account: boolean;
};
export const PREF_DEFAULTS: NotifyPrefs = { categories: { focus: true, practice: true, system: true, data: true }, toasts: true, quiet: false, account: true };
export const KEEP = 100;

const flag = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const LEVELS: Level[] = ["info", "success", "warning", "error"];
const CATS = CATEGORIES.map((c) => c.id);

export function parsePrefs(raw: string | null): NotifyPrefs {
  let data: Record<string, any> = {};
  try { data = Object(JSON.parse(raw ?? "{}")); } catch { /* corrupt: defaults */ }
  const c = Object(data.categories);
  return { categories: Object.fromEntries(CATS.map((id) => [id, flag(c[id], true)])) as Record<Category, boolean>, toasts: flag(data.toasts, true), quiet: flag(data.quiet, false), account: flag(data.account, true) };
}

export function parseNotes(raw: string | null): LocalNote[] {
  let data: unknown = [];
  try { data = JSON.parse(raw ?? "[]"); } catch { return []; }
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  return data.flatMap((v): LocalNote[] => {
    const n = Object(v);
    if (typeof n.id !== "string" || typeof n.title !== "string" || typeof n.at !== "number" || seen.has(n.id)) return [];
    seen.add(n.id);
    return [{
      id: n.id, title: n.title.slice(0, 120), body: typeof n.body === "string" ? n.body.slice(0, 400) : "",
      level: LEVELS.includes(n.level) ? n.level : "info", category: CATS.includes(n.category) ? n.category : "system",
      appId: typeof n.appId === "string" ? n.appId : null, path: typeof n.path === "string" && n.path.startsWith("/") ? n.path : null,
      at: n.at, read: n.read === true,
    }];
  }).sort((a, b) => b.at - a.at).slice(0, KEEP);
}

/** Adds a note unless its kind is switched off. An identical note within ten seconds is not repeated. */
export function add(list: LocalNote[], input: NoteInput, prefs: NotifyPrefs, now: number, id: string): { list: LocalNote[]; note: LocalNote | null } {
  if (!prefs.categories[input.category]) return { list, note: null };
  const title = input.title.trim().slice(0, 120);
  if (!title) return { list, note: null };
  const body = (input.body ?? "").trim().slice(0, 400);
  if (list.some((n) => n.title === title && n.body === body && now - n.at < 10_000)) return { list, note: null };
  const note: LocalNote = { id, title, body, level: input.level ?? "info", category: input.category, appId: input.appId ?? null, path: input.path?.startsWith("/") ? input.path : null, at: now, read: false };
  return { list: [note, ...list].slice(0, KEEP), note };
}
export const markRead = (list: LocalNote[], id: string) => list.map((n) => (n.id === id && !n.read ? { ...n, read: true } : n));
export const markAllRead = (list: LocalNote[]) => (list.some((n) => !n.read) ? list.map((n) => (n.read ? n : { ...n, read: true })) : list);
export const dismiss = (list: LocalNote[], id: string) => list.filter((n) => n.id !== id);
export const unread = (list: LocalNote[]) => list.filter((n) => !n.read).length;

/* ---------- account (server) notifications ---------- */
export type ServerNote = { id: string; type: string; title: string; body: string; data: unknown; read: boolean; readAt: string | null; createdAt: string };

/** Where an account notification leads, from what the server says it is about. */
export function serverTarget(note: Pick<ServerNote, "type" | "data">): { appId: string; path: string } | null {
  const data = Object(note.data) as Record<string, unknown>;
  if (typeof data.interviewId === "string" && /^[\w-]+$/.test(data.interviewId)) return { appId: "interview", path: `/interviews/${data.interviewId}` };
  if (note.type === "CONTEST_FINISHED") return { appId: "contest", path: "/contest" };
  if (note.type === "RATING_CHANGED") return { appId: "reports", path: "/reports" };
  return null;
}

/** "5 min ago", "3 h ago", or the date once it is old. */
export function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  if (s < 7 * 86_400) return `${Math.round(s / 86_400)} d ago`;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
