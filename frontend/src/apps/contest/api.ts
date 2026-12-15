import { api } from "../../api.ts";
import { send } from "../data.ts";
import type { Outcome } from "../../services/learning.ts";
import type { Runner } from "../Workbench.tsx";

export type Phase = "upcoming" | "active" | "ended";
export type ContestInfo = { id: string; slug: string; title: string; description: string; companySlug: string | null; phase: Phase; startsAt: string; endsAt: string; durationSec: number; problemCount: number; participants?: number; policy?: unknown };
export type Attempt = { startedAt: string; endsAt: string; finishedAt: string | null; status: "ACTIVE" | "EXPIRED" | "FINISHED"; remainingSec: number; submissions?: number; problems?: Array<{ position: number; points: number; solved: boolean; wrongAttempts: number }> };
export type Mine = { contest: ContestInfo; registeredAt: string; attempt: Attempt | null; result: { rank?: number; participants?: number; score?: number; solved?: number; disqualified?: boolean } | null };
export type Row = { rank: number; name: string; score: number; solved: number; penaltyMin: number; isYou: boolean };
export type Result = { rank: number; participants: number; score: number; solved: number; penaltyMin: number; problems: Array<{ position: number; questionSlug: string; points: number; solved: boolean; wrongAttempts: number; acceptedAtSec: number | null; penaltyMin: number }>; ratingImpact: string };
type Page<T> = { items: T[]; total: number };

const id = (value: string) => encodeURIComponent(value);
export const listContests = (phase: Phase) => api<Page<ContestInfo>>(`/contests?phase=${phase}&limit=30`);
export const myContests = () => api<Page<Mine>>("/users/me/contests?limit=100");
export const getContest = (value: string) => api<ContestInfo>(`/contests/${id(value)}`);
export const register = (value: string) => send<{ registered: boolean }>(`/contests/${id(value)}/register`);
export const unregister = (value: string) => send<{ registered: boolean }>(`/contests/${id(value)}/register`, undefined, "DELETE");
export const startAttempt = (value: string) => send<Attempt>(`/contests/${id(value)}/start`);
export const getAttempt = (value: string) => api<Attempt>(`/contests/${id(value)}/attempt`);
export const finishAttempt = (value: string) => send<Attempt>(`/contests/${id(value)}/finish`);
export const contestProblems = (value: string) => api<Array<{ position: number; points: number; question: unknown }>>(`/contests/${id(value)}/problems`);
export const leaderboard = (value: string) => api<{ items: Row[]; total: number }>(`/contests/${id(value)}/leaderboard?limit=100`);
export const getResult = (value: string) => api<Result>(`/contests/${id(value)}/result`);

/** Running uses the visible tests only. Submitting goes to the contest, so it is timed, judged on every test and counted. */
export function contestRunner(contestId: string, slug: string): Runner {
  return {
    program: ({ language, sourceCode, stdin }) => send<Outcome>("/execution/run", { language, sourceCode, stdin }),
    tests: ({ language, sourceCode }) => send<Outcome>("/execution/run", { language, sourceCode, questionSlug: slug }),
    submit: ({ language, sourceCode, key }) => send<Outcome>(`/contests/${id(contestId)}/submit`, { questionSlug: slug, language, sourceCode, idempotencyKey: key }),
  };
}

export const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : String(m)}:${String(s % 60).padStart(2, "0")}`;
};
export const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
