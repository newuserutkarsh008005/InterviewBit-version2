/*
 * Focus sessions kept in this browser. The server also stores sessions (POST /focus/sessions), but it records only the
 * planned and actual length, so what you did inside a session (runs, tests, submissions) is kept here. Where the server
 * cannot store a session, the local record is the only one and the UI says so.
 */
export type FocusKind = "run" | "tests" | "submit";
export type Activity = { runs: number; tests: number; submits: number; accepted: number };
export type FocusRecord = {
  id: string; label: string; questionSlug: string | null; plannedSec: number;
  startedAt: number; endedAt: number | null; status: "active" | "completed" | "abandoned";
  /** The server's id when the server stored this session, so it can be ended there too. */
  serverId: string | null; activity: Activity;
};
export type FocusStore = { active: FocusRecord | null; history: FocusRecord[] };

export const MIN_SEC = 60, MAX_SEC = 14_400, KEEP = 100;
const KEY = "ibos.focus.v1:";
export const focusKey = (owner: string) => `${KEY}${owner}`;
export const emptyActivity = (): Activity => ({ runs: 0, tests: 0, submits: 0, accepted: 0 });

const int = (v: unknown, min: number, max: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback);
function record(raw: any): FocusRecord | null {
  if (!raw || typeof raw.id !== "string" || typeof raw.startedAt !== "number" || !["active", "completed", "abandoned"].includes(raw.status)) return null;
  const a = raw.activity ?? {};
  return {
    id: raw.id, label: String(raw.label ?? "").slice(0, 100), questionSlug: typeof raw.questionSlug === "string" ? raw.questionSlug : null,
    plannedSec: int(raw.plannedSec, MIN_SEC, MAX_SEC, 1500), startedAt: raw.startedAt, endedAt: typeof raw.endedAt === "number" ? raw.endedAt : null, status: raw.status,
    serverId: typeof raw.serverId === "string" ? raw.serverId : null,
    activity: { runs: int(a.runs, 0, 1e6, 0), tests: int(a.tests, 0, 1e6, 0), submits: int(a.submits, 0, 1e6, 0), accepted: int(a.accepted, 0, 1e6, 0) },
  };
}
export function parseStore(text: string | null): FocusStore {
  try {
    const data = JSON.parse(text ?? "null");
    const active = record(data?.active);
    const history = (Array.isArray(data?.history) ? data.history : []).map(record).filter((r: FocusRecord | null): r is FocusRecord => !!r && r.status !== "active").slice(0, KEEP);
    return { active: active && active.status === "active" ? active : null, history };
  } catch { return { active: null, history: [] }; }
}

export function begin(input: { id: string; label: string; questionSlug: string | null; plannedSec: number; serverId?: string | null; startedAt?: number }, now = Date.now()): FocusRecord {
  return { id: input.id, label: input.label.trim().slice(0, 100), questionSlug: input.questionSlug, plannedSec: int(input.plannedSec, MIN_SEC, MAX_SEC, 1500), startedAt: input.startedAt ?? now, endedAt: null, status: "active", serverId: input.serverId ?? null, activity: emptyActivity() };
}
export const elapsedSec = (r: FocusRecord, now = Date.now()) => Math.max(0, Math.round(((r.endedAt ?? now) - r.startedAt) / 1000));
export const remainingSec = (r: FocusRecord, now = Date.now()) => Math.max(0, r.plannedSec - elapsedSec(r, now));
export const progress = (r: FocusRecord, now = Date.now()) => Math.min(1, elapsedSec(r, now) / r.plannedSec);
/** True when the planned time ended long before now, for example because the page was closed. */
export const overran = (r: FocusRecord, now = Date.now(), graceSec = 300) => elapsedSec(r, now) > r.plannedSec + graceSec;

export function finish(r: FocusRecord, status: "completed" | "abandoned", now = Date.now()): FocusRecord {
  return { ...r, status, endedAt: now };
}
export function note(r: FocusRecord, kind: FocusKind, accepted: boolean): FocusRecord {
  const a = r.activity;
  return { ...r, activity: { runs: a.runs + (kind === "run" ? 1 : 0), tests: a.tests + (kind === "tests" ? 1 : 0), submits: a.submits + (kind === "submit" ? 1 : 0), accepted: a.accepted + (kind === "submit" && accepted ? 1 : 0) } };
}
export const push = (store: FocusStore, ended: FocusRecord): FocusStore => ({ active: null, history: [ended, ...store.history.filter((h) => h.id !== ended.id)].slice(0, KEEP) });

export type Totals = { sessions: number; completed: number; abandoned: number; focusedSec: number; averageSec: number | null; completionRate: number | null; activeDays: number };
/** Totals over the last `days` days (UTC days, like the server), from finished sessions only. */
export function totals(history: FocusRecord[], days = 30, now = Date.now()): Totals {
  const since = new Date(now - (days - 1) * 86_400_000); since.setUTCHours(0, 0, 0, 0);
  const inside = history.filter((h) => h.status !== "active" && h.startedAt >= since.getTime());
  const done = inside.filter((h) => h.status === "completed");
  const focusedSec = done.reduce((n, h) => n + elapsedSec(h), 0);
  return { sessions: inside.length, completed: done.length, abandoned: inside.length - done.length, focusedSec, averageSec: done.length ? Math.round(focusedSec / done.length) : null, completionRate: inside.length ? done.length / inside.length : null, activeDays: new Set(done.map((h) => new Date(h.startedAt).toISOString().slice(0, 10))).size };
}
export function load(owner: string): FocusStore { try { return parseStore(localStorage.getItem(focusKey(owner))); } catch { return { active: null, history: [] }; } }
export function save(owner: string, store: FocusStore) { try { localStorage.setItem(focusKey(owner), JSON.stringify(store)); return true; } catch { return false; } }
export const clockText = (sec: number) => { const s = Math.max(0, Math.round(sec)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h ? `${h}:${String(m).padStart(2, "0")}` : String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
