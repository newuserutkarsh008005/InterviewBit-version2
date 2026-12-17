import { api } from "../api.ts";
import { post } from "./learning.ts";

/** A choice answer is option numbers from 0; a numeric answer is the number as typed. */
export type Answer = number[] | string;
export type ItemType = "SINGLE_CHOICE" | "MULTI_CHOICE" | "NUMERIC";
export type ModeCard = { slug: string; name: string; enabled: boolean; rating: number; total: number; attempted: number; correct: number };
export type SkillRow = { slug: string; name: string; section: string; total: number; attempted: number; correct: number };
export type Mode = { slug: string; name: string; enabled: boolean; rating: number; skills: SkillRow[] };
export type Resource = { kind: "VIDEO" | "NOTE" | "ARTICLE"; title: string; creator: string; url: string; language: string };
export type PracticeItem = { id: string; type: ItemType; prompt: string; options: string[]; difficulty: "EASY" | "MEDIUM" | "HARD"; passage: string | null; result: "correct" | "wrong" | null };
export type Skill = { slug: string; name: string; section: string; resources: Resource[]; items: PracticeItem[] };
export type Checked = { correct: boolean; answer: Answer; explanation: string; ratingDelta: number | null; rating: number };
export type Section = { name: string; durationSec: number; questions: number };
export type Paper = { id: string; title: string; company: string; negativeMarking: boolean; sections: Section[]; past: Array<{ id: string; score: number | null; finishedAt: string | null }> };
export type SessionItem = { id: string; type: ItemType; prompt: string; options: string[]; passage: string | null; marks: number; penalty: number; response: Answer | null; marked: boolean };
export type Session = { id: string; status: "ACTIVE" | "COMPLETED"; title: string; track: string; negativeMarking: boolean; sections: Section[]; section: number; secondsLeft: number; items: SessionItem[] };
export type SectionScore = { name: string; questions: number; correct: number; wrong: number; skipped: number; score: number; maxScore: number };
export type Review = { section: string; skill: string; type: ItemType; prompt: string; options: string[]; passage: string | null; answer: Answer; explanation: string; response: Answer | null; correct: boolean | null };
export type Result = { id: string; title: string; track: string; timeSpentSec: number; correct: number; wrong: number; skipped: number; score: number; maxScore: number; sections: SectionScore[]; review: Review[] };

const at = encodeURIComponent;
export const listModes = () => api<ModeCard[]>("/tracks");
export const getMode = (mode: string) => api<Mode>(`/tracks/${at(mode)}`);
export const getSkill = (mode: string, skill: string) => api<Skill>(`/tracks/${at(mode)}/skills/${at(skill)}`);
export const listPapers = (mode: string) => api<{ openSessionId: string | null; papers: Paper[] }>(`/tracks/${at(mode)}/papers`);
export const checkAnswer = (itemId: string, body: { response: Answer; idempotencyKey: string; timeSpentSec: number }) => post<Checked>(`/items/${at(itemId)}/attempts`, body);
export const startTest = (paperId: string) => post<Session>(`/papers/${at(paperId)}/sessions`);
export const getSession = (id: string) => api<Session>(`/paper-sessions/${at(id)}`);
export const saveAnswer = (id: string, itemId: string, body: { response: Answer | null; marked: boolean }) => post(`/paper-sessions/${at(id)}/answers/${at(itemId)}`, body, "PUT");
export const nextSection = (id: string, section: number) => post<Session>(`/paper-sessions/${at(id)}/next-section`, { section });
export const submitTest = (id: string) => post<Session>(`/paper-sessions/${at(id)}/submit`);
export const getResult = (id: string) => api<Result>(`/paper-sessions/${at(id)}/result`);

/* ---------- administrators ---------- */
export type Status = "DRAFT" | "PUBLISHED" | "ARCHIVED";
export type ContentTrack = { slug: string; name: string; enabled: boolean; questions: Record<Status, number>; papers: Record<Status, number> };
export type ContentItem = { id: string; externalId: string; skill: string; type: ItemType; prompt: string; options: string[]; answer: Answer; explanation: string; difficulty: string; status: Status };
export type ContentFiles = { questions?: string; passages?: string; resources?: string; papers?: string };
export type ImportReport = { applied: boolean; errors: Array<{ file: string; row: number; message: string }>; summary: { skills: number; passages: number; newQuestions: number; updatedQuestions: number; resources: number; papers: number } };

export const listContent = () => api<ContentTrack[]>("/admin/content");
export const listContentItems = (mode: string, page: number, status: string, search: string) =>
  api<{ total: number; page: number; limit: number; items: ContentItem[] }>(`/admin/content/${at(mode)}/items?page=${page}&limit=20${status ? `&status=${status}` : ""}${search ? `&search=${at(search)}` : ""}`);
export const importContent = (mode: string, files: ContentFiles, apply: boolean) => post<ImportReport>(`/admin/content/${at(mode)}/import`, { ...files, apply });
export const publishDrafts = (mode: string) => post<{ questions: number; papers: number }>(`/admin/content/${at(mode)}/publish`);
export const setItemStatus = (id: string, status: Status) => post(`/admin/content/items/${at(id)}`, { status }, "PUT");
export const setModeOpen = (mode: string, enabled: boolean) => post(`/admin/content/${at(mode)}`, { enabled }, "PUT");
