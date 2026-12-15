import { useSyncExternalStore } from "react";
import { add, dismiss, markAllRead, markRead, parseNotes, parsePrefs, PREF_DEFAULTS, type LocalNote, type NoteInput, type NotifyPrefs } from "./model.ts";

/* This device's notifications for one account, in this browser only. A write the browser refuses stays in memory. */
const notesKey = (owner: string) => `ibos.inbox.v1:${owner}`;
const prefsKey = (owner: string) => `ibos.notifyprefs.v1:${owner}`;

type Slice = { notes: LocalNote[]; prefs: NotifyPrefs; toasts: LocalNote[] };
const slices = new Map<string, Slice>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const raw = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* keep in memory */ } };
let counter = 0;

function slice(owner: string): Slice {
  let s = slices.get(owner);
  if (!s) slices.set(owner, (s = { notes: parseNotes(raw(notesKey(owner))), prefs: parsePrefs(raw(prefsKey(owner))), toasts: [] }));
  return s;
}
function set(owner: string, patch: Partial<Slice>) {
  const next = { ...slice(owner), ...patch };
  slices.set(owner, next);
  if (patch.notes) save(notesKey(owner), next.notes);
  if (patch.prefs) save(prefsKey(owner), next.prefs);
  emit();
}

const TOAST_MS = 6000;
/** `quiet` is true when the caller knows a pop-up would be unwelcome (focus mode). */
export function pushNote(owner: string, input: NoteInput, quiet = false): LocalNote | null {
  const s = slice(owner);
  const { list, note } = add(s.notes, input, s.prefs, Date.now(), `n${Date.now().toString(36)}${(counter++).toString(36)}`);
  if (!note) return null;
  const popup = s.prefs.toasts && !s.prefs.quiet && !quiet;
  set(owner, { notes: list, ...(popup && { toasts: [...s.toasts, note].slice(-3) }) });
  if (popup) setTimeout(() => dropToast(owner, note.id), TOAST_MS);
  return note;
}
export function dropToast(owner: string, id: string) { const s = slice(owner); if (s.toasts.some((t) => t.id === id)) set(owner, { toasts: s.toasts.filter((t) => t.id !== id) }); }
export const readNote = (owner: string, id: string) => set(owner, { notes: markRead(slice(owner).notes, id) });
export const readAllNotes = (owner: string) => set(owner, { notes: markAllRead(slice(owner).notes) });
export const dismissNote = (owner: string, id: string) => set(owner, { notes: dismiss(slice(owner).notes, id) });
export const clearNotes = (owner: string) => set(owner, { notes: [], toasts: [] });
export const setNotifyPrefs = (owner: string, patch: Partial<Omit<NotifyPrefs, "categories">> & { categories?: Partial<NotifyPrefs["categories"]> }) => {
  const p = slice(owner).prefs;
  set(owner, { prefs: { ...p, ...patch, categories: { ...p.categories, ...patch.categories } } });
};
export const resetNotifyStore = () => { slices.clear(); emit(); };

const EMPTY: Slice = { notes: [], prefs: PREF_DEFAULTS, toasts: [] };
export function useNotifications(owner: string | null): Slice {
  return useSyncExternalStore(subscribe, () => (owner ? slice(owner) : EMPTY));
}
