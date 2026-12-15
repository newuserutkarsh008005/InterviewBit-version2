import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { api, csrfToken } from "../api.ts";
import { listInterviews, openInterview, type InterviewMode } from "../services/learning.ts";
import type { Question } from "../pages/types.ts";
import { useShell } from "./context.ts";
import { toQuestion } from "./normalize.ts";
import { trackFeature } from "../telemetry/index.ts";

/*
 * One small cache for server data. Several apps read the same lists, and the backend's rate limits are
 * shared, so reopening a window must not refetch what another just loaded.
 */
type Entry = { data?: unknown; error?: string; at: number; loading: boolean };
const cache = new Map<string, Entry>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const IDLE: Entry = { at: 0, loading: false };

function load(key: string, fetcher: () => Promise<unknown>) {
  const before = cache.get(key);
  if (before?.loading) return;
  cache.set(key, { ...before, at: before?.at ?? 0, loading: true, error: undefined });
  emit();
  fetcher().then(
    (data) => cache.set(key, { data, at: Date.now(), loading: false }),
    (error: Error) => cache.set(key, { data: before?.data, error: error.message, at: Date.now(), loading: false }),
  ).finally(emit);
}

/** `key` null means there is nothing to fetch (for example, signed out). */
export function useResource<T>(key: string | null, fetcher: () => Promise<T>, maxAge = 30_000) {
  const entry = useSyncExternalStore(subscribe, () => (key ? cache.get(key) ?? IDLE : IDLE));
  useEffect(() => {
    if (!key) return;
    const known = cache.get(key);
    if (!known || (!known.loading && (known.error || Date.now() - known.at > maxAge))) load(key, fetcher);
  }, [key]);
  const reload = useCallback(() => { if (key) load(key, fetcher); }, [key, fetcher]);
  return { data: entry.data as T | undefined, error: entry.error, loading: entry.loading, reload };
}

export function forget(prefix: string) {
  for (const key of [...cache.keys()]) if (key.startsWith(prefix)) cache.delete(key);
  emit();
}

async function allQuestions(): Promise<Question[]> {
  // The client drops pagination totals, so ask for a few pages at once and stop at the first short one. Waiting for each page before asking for the next cost one full round trip per page.
  const PAGE = 100, AHEAD = 2;
  const all: Question[] = [];
  for (let first = 1; first <= 20; first += AHEAD) {
    const pages = await Promise.all(Array.from({ length: AHEAD }, (_, i) => api<Question[]>(`/questions?limit=${PAGE}&page=${first + i}`)));
    for (const items of pages) all.push(...items.map(toQuestion));
    if (pages.some((items) => items.length < PAGE)) break;
  }
  return all;
}
export const useQuestions = () => useResource("questions", allQuestions, 5 * 60_000);

export type InterviewRow = {
  id: string;
  status: "CREATED" | "ACTIVE" | "PAUSED" | "COMPLETED" | "ABANDONED" | "EXPIRED";
  mode: string;
  durationSec: number | null;
  createdAt: string;
  completedAt?: string | null;
  questions?: Array<{ id: string; position: number; status: string; attempts?: number; timeSpentSec?: number; finalVerdict?: string | null }>;
};
export type History = { items: InterviewRow[]; total: number };
export const isOpen = (row: InterviewRow) => row.status === "CREATED" || row.status === "ACTIVE" || row.status === "PAUSED";

const fetchHistory = () => api<History>("/interviews?limit=100");
export function useHistory() {
  const { user } = useShell();
  return useResource(user ? `history:${user.id}` : null, fetchHistory);
}

/** POST with the CSRF header the backend requires. */
export async function send<T>(path: string, body?: unknown, method = "POST"): Promise<T> {
  return api<T>(path, { method, headers: { "x-csrf-token": await csrfToken() }, ...(body !== undefined && { body: JSON.stringify(body) }) });
}

/* What an app was showing, kept while its window is closed. Memory only: it is not the user's data. */
const views = new Map<string, unknown>();
export function useViewState<T>(name: string, initial: T) {
  const { owner } = useShell();
  const key = `${owner}:${name}`;
  const [value, setValue] = useState<T>(() => (views.has(key) ? (views.get(key) as T) : initial));
  const set = useCallback((next: T) => { views.set(key, next); setValue(next); }, [key]);
  return [value, set] as const;
}

export const minutes = (seconds: number) => (seconds < 60 ? `${seconds}s` : `${Math.round(seconds / 60)} min`);
export const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** One problem by slug, cached and normalised. */
export const useQuestion = (slug: string | null | undefined) =>
  useResource(slug ? `question:${slug}` : null, async () => toQuestion(await api(`/questions/${slug}`)), 5 * 60_000);

/** Creates an interview, or finds the one already open, and drops cached history so every window sees it. */
export async function beginInterview(body: { mode: InterviewMode; durationSec?: number; companySlug?: string }) {
  const id = await openInterview(body, async () => (await listInterviews()).items.find(isOpen));
  forget("history:");
  trackFeature("interview_started");
  return id;
}
