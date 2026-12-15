import { useSyncExternalStore } from "react";

/*
 * What the editor and the code runner have actually done since this page opened. Counted at the moment it happens, by the
 * code that does it; nothing here is estimated. Nothing is kept across a reload.
 */
export type RunKind = "run" | "tests" | "submit";
export type LastRun = { kind: RunKind; verdict: string | null; ok: boolean; ms: number; at: number; slug: string | null };
export type Activity = {
  /** Code editors currently open. */
  editors: number;
  /** Edits made in any editor. */
  edits: number;
  lastEditAt: number | null;
  inFlight: number;
  runs: Record<RunKind, number>;
  failed: number;
  last: LastRun | null;
  since: number;
};

const fresh = (): Activity => ({ editors: 0, edits: 0, lastEditAt: null, inFlight: 0, runs: { run: 0, tests: 0, submit: 0 }, failed: 0, last: null, since: Date.now() });
let state: Activity = fresh();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const update = (next: Activity) => { state = next; emit(); };

export const editorOpened = () => update({ ...state, editors: state.editors + 1 });
export const editorClosed = () => update({ ...state, editors: Math.max(0, state.editors - 1) });

/** Edits arrive one per keystroke, so they are folded in at most four times a second. */
let pending = 0;
let flush: ReturnType<typeof setTimeout> | undefined;
export function editorChanged() {
  pending++;
  flush ??= setTimeout(() => { flush = undefined; const n = pending; pending = 0; update({ ...state, edits: state.edits + n, lastEditAt: Date.now() }); }, 250);
}

export const runStarted = () => update({ ...state, inFlight: state.inFlight + 1 });
export function runEnded(kind: RunKind, result: { verdict: string | null; ok: boolean; ms: number; slug?: string | null; failed?: boolean }) {
  update({
    ...state, inFlight: Math.max(0, state.inFlight - 1), runs: { ...state.runs, [kind]: state.runs[kind] + 1 },
    failed: state.failed + (result.failed ? 1 : 0),
    last: { kind, verdict: result.verdict, ok: result.ok, ms: Math.max(0, Math.round(result.ms)), at: Date.now(), slug: result.slug ?? null },
  });
}

/** Times a run and records it, whatever way it ends. */
export async function tracked<T extends { verdict?: string | null }>(kind: RunKind, slug: string | null | undefined, work: () => Promise<T>): Promise<T> {
  const began = performance.now();
  runStarted();
  try {
    const result = await work();
    runEnded(kind, { verdict: result.verdict ?? null, ok: kind === "run" ? true : result.verdict === "ACCEPTED", ms: performance.now() - began, slug });
    return result;
  } catch (error) {
    runEnded(kind, { verdict: null, ok: false, ms: performance.now() - began, slug, failed: true });
    throw error;
  }
}

export const resetActivity = () => update(fresh());
export const snapshot = () => state;
export const useActivity = () => useSyncExternalStore(subscribe, () => state);
