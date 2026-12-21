/*
 * Every call the learning apps make, in one place. Types follow what the server actually returns today
 * (read from its route code); nothing here invents a field. Hidden tests never appear in these payloads.
 */
import { api, ApiError, csrfToken } from "../api.ts";
import { toQuestion } from "../apps/normalize.ts";
import type { Question } from "../pages/types.ts";

export const post = async <T>(path: string, body?: unknown, method = "POST") =>
  api<T>(path, { method, headers: { "x-csrf-token": await csrfToken() }, ...(body !== undefined && { body: JSON.stringify(body) }) });
export const asList = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
export const query = (params: Record<string, string | number | undefined>) => {
  const text = new URLSearchParams(Object.entries(params).flatMap(([k, v]) => (v === undefined || v === "" ? [] : [[k, String(v)]]))).toString();
  return text ? `?${text}` : "";
};

/* ---------- questions ---------- */
export type Difficulty = "EASY" | "MEDIUM" | "HARD";
export type QuestionFilters = { topic?: string; subtopic?: string; pattern?: string; company?: string; difficulty?: Difficulty; search?: string; sort?: "default" | "title" | "rating" | "difficulty"; order?: "asc" | "desc" };
export type Node = { slug: string; name: string; count: number };
export type TopicNode = Node & { subtopics: Node[]; patterns: Node[] };
export type Metadata = { total: number; difficulties: Record<Difficulty, number>; rating: { min: number; max: number } | null; topics: Node[]; companies: string[]; languages: string[]; sortFields: string[] };
export type QuestionStats = { slug: string; submissions: number; verdicts: Record<string, number>; acceptanceRate: number | null; testCases: { total: number; visible: number } };

/** The list endpoint pages; this follows pages until a short one so filters apply to the whole bank. */
export async function fetchQuestions(filters: QuestionFilters = {}): Promise<Question[]> {
  const all: Question[] = [];
  for (let page = 1; page <= 20; page++) {
    const items = await api<Question[]>(`/questions${query({ ...filters, limit: 100, page })}`);
    all.push(...items.map(toQuestion));
    if (items.length < 100) break;
  }
  return all;
}
export const getTopics = async () => asList<TopicNode>(await api("/questions/topics"));
export const getMetadata = () => api<Metadata>("/questions/metadata");
export const getQuestionStats = (slug: string) => api<QuestionStats>(`/questions/${encodeURIComponent(slug)}/statistics`);

export type Submission = {
  id: string; kind: "RUN" | "SUBMIT"; language: string; sourceCode: string; status: string; verdict: string | null;
  passedTests: number | null; totalTests: number | null; runtimeMs: number | null; memoryKb: number | null; createdAt: string;
  stdout: string | null; stderr: string | null; compileOutput: string | null;
  questionSlug?: string; sessionId?: string | null; interviewQuestionId?: string | null; source?: "interview" | "practice";
};
export type Page<T> = { items: T[]; page: number; limit: number; total: number };
export const getAttempts = (slug: string, page = 1) => api<Page<Submission>>(`/questions/${encodeURIComponent(slug)}/attempts${query({ page, limit: 50 })}`);

/* ---------- running and submitting ---------- */
/** What a run or submission returns, from any of the three submission endpoints. */
export type Outcome = Partial<Submission> & { verdict?: string | null; tests?: Array<{ position: number; verdict: string; actual?: unknown }>; exception?: string;
  /** Graded practice submissions only: the first test that failed, even a hidden one. */
  failedTest?: { position: number; verdict: string; input: unknown; expected: unknown; actual?: unknown; error?: string } | null };
export type CodeJob = { language: string; sourceCode: string; kind: "RUN" | "SUBMIT"; idempotencyKey: string };

export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

/* ---------- practice ---------- */
export type Recommendation = { slug: string; title: string; difficulty: Difficulty; rating: number; topic: { slug: string; name: string }; reason: unknown };
export type Recommendations = { policy: string; targetRating: number; questions: Recommendation[] };
export type PracticeSession = { id: string; status: "ACTIVE" | "ENDED"; filters: QuestionFilters | null; createdAt: string; endedAt: string | null; submissions?: Submission[] };
export const nextPractice = (filters: QuestionFilters, limit = 5) => api<Recommendations>(`/practice/next${query({ ...filters, limit })}`);
export const createPracticeSession = (filters: QuestionFilters) => post<PracticeSession & { recommendation: Recommendations }>("/practice/sessions", filters);
export const listPracticeSessions = () => api<Page<PracticeSession>>("/practice/sessions?limit=20");
export const getPracticeSession = (id: string) => api<PracticeSession>(`/practice/sessions/${id}`);
export const endPracticeSession = (id: string) => post<PracticeSession>(`/practice/sessions/${id}/end`);
export const practiceSubmit = (questionSlug: string, sessionId: string | undefined, job: CodeJob) => post<Outcome>("/practice/submissions", { questionSlug, sessionId, ...job });
export const practiceSubmissions = (params: { questionSlug?: string; sessionId?: string; kind?: "RUN" | "SUBMIT"; limit?: number }) => api<Page<Submission>>(`/practice/submissions${query({ limit: 50, ...params })}`);
export const practiceStatistics = () => api<{ runs: number; officialSubmissions: number; questionsAttempted: number; questionsSolved: number; accuracy: number | null; streak: Streak }>("/practice/statistics");

/* ---------- interviews ---------- */
export type InterviewMode = "ADAPTIVE" | "COMPANY" | "STRESS";
export type InterviewStatus = "CREATED" | "ACTIVE" | "PAUSED" | "COMPLETED" | "ABANDONED" | "EXPIRED";
export type InterviewItem = {
  id: string; position: number; status: "PENDING" | "IN_PROGRESS" | "SOLVED" | "FAILED" | "SKIPPED" | string; startedAt: string | null; finishedAt: string | null;
  attempts: number; timeSpentSec: number; finalVerdict: string | null; question?: Question; submissions?: Submission[];
};
export type Interview = {
  id: string; status: InterviewStatus; mode: InterviewMode; durationSec: number | null; remainingSec: number | null; createdAt: string;
  startedAt: string | null; expiresAt: string | null; completedAt: string | null; abandonedAt: string | null; companySlug: string | null; questions: InterviewItem[];
};
export const normalizeInterview = (row: Interview): Interview => ({ ...row, questions: (row.questions ?? []).map((item) => ({ ...item, ...(item.question && { question: toQuestion(item.question) }) })) });
export const createInterview = (body: { mode: InterviewMode; durationSec?: number; companySlug?: string }) => post<Interview>("/interviews", body);
export const listInterviews = (filter: { mode?: InterviewMode; status?: InterviewStatus; limit?: number } = {}) => api<Page<Interview>>(`/interviews${query({ limit: 100, ...filter })}`);
export const getInterview = async (id: string) => normalizeInterview(await api<Interview>(`/interviews/${id}`));
/** Starts an interview. One already open resolves to that one, because the server allows a single open session. */
export async function openInterview(body: Parameters<typeof createInterview>[0], findOpen: () => Promise<{ id: string } | undefined>): Promise<string> {
  try { return (await createInterview(body)).id; }
  catch (error) {
    if (!(error instanceof ApiError) || error.code !== "ACTIVE_INTERVIEW_EXISTS") throw error;
    const open = await findOpen();
    if (!open) throw error;
    return open.id;
  }
}
export const interviewAction = async (id: string, action: "start" | "pause" | "resume" | "next" | "complete" | "abandon") => normalizeInterview(await post<Interview>(`/interviews/${id}/${action}`));
export const interviewSubmissions = (interviewQuestionId: string) => api<Page<Submission>>(`/submissions${query({ interviewQuestionId, limit: 50 })}`);
export const interviewSubmit = (interviewQuestionId: string, job: CodeJob) => post<Outcome>("/submissions", { interviewQuestionId, ...job });

export type Totals = { questions: number; solved: number; failed: number; skipped: number };
export type ReportSummary = {
  status: string; mode: string; totals: Totals; accuracy: number; attempts: number; submissions: number; timeSpentSec: number; verdicts: Record<string, number>;
  topics: Array<{ topic: string; questions: number; solved: number; attempts: number; timeSpentSec: number }>;
  rating: { before: number | null; after: number | null; delta: number };
  questions: Array<{ position: number; slug: string; title: string; difficulty: string; status: string; attempts: number; timeSpentSec: number; finalVerdict: string | null }>;
};
export type DetailedReport = { interviewId: string; policyVersion: string; createdAt: string; summary: ReportSummary; timeDistribution: Array<{ position: number; slug: string; timeSpentSec: number; share: number }>; recommendations: Array<{ action: string; evidence: string }> };
export const getReport = (id: string) => api<DetailedReport>(`/interviews/${id}/report`);
export type InterviewSummary = { interviewId: string; mode: string; status: string; questions: Array<{ position: number; question: { slug: string; title: string; difficulty: string } | null; selection: { policy: string; ratingAtSelection: number | null; candidateRating: number | null; targetsWeakArea: boolean | null; seenBefore: boolean | null }; status: string; attempts: number; timeSpentSec: number; ratingDelta: number | null }> };
export const getSummary = (id: string) => api<InterviewSummary>(`/interviews/${id}/summary`);

/* ---------- stress ---------- */
export type StressScore = { score: number | null; numerator: number; denominator: number; definition: string };
export type StressMeasures = {
  interviewId: string; mode: string; status: string; policyVersion: string;
  pressureScore: StressScore; recoveryScore: StressScore; clutchScore: StressScore; panicScore: StressScore;
  timeManagement: StressScore & { durationSec: number | null; timeSpentSec: number; timeUsedRatio: number | null; perQuestion: Array<{ position: number; timeSpentSec: number; attempts: number; status: string }> };
};
export const getStress = (id: string) => api<StressMeasures>(`/interviews/${id}/stress`);
export type StressConfig = { policyVersion: string; durationSec: { default: number; min: number; max: number }; questionsPerSession: number; selection: string; metrics: Array<{ key: string; definition: string }>; notMeasured: string[] };
export const getStressConfig = () => api<StressConfig>("/stress/config");
type Mean = { mean: number | null; sessions: number };
export type StressAnalytics = {
  policyVersion: string; window: string; sessions: number;
  averages: Record<"pressureScore" | "recoveryScore" | "clutchScore" | "panicScore" | "timeManagement", Mean>;
  history: Array<{ interviewId: string; createdAt: string; status: string; pressureScore: number | null; recoveryScore: number | null; clutchScore: number | null; panicScore: number | null; timeManagement: number | null }>;
};
export const getStressAnalytics = () => api<StressAnalytics>("/stress/analytics");

/* ---------- analytics and reports ---------- */
export type Streak = { current: number; longest: number; activeDays: number; timezone: string };
export type Group = { name: string; attempted: number; solved: number; submissions: number; accepted: number; solveRate: number };
export type Dashboard = {
  rating: number; ratingProgression: Array<{ createdAt: string; rating: number; delta: number }>; questionsAttempted: number; questionsSolved: number; officialSubmissions: number;
  accuracy: number | null; streak: Streak; topics: Group[]; difficulties: Group[]; interviews: { total: number; recent: Array<{ id: string; mode: string; status: string; createdAt: string; completedAt: string | null }> };
  recentSubmissions: Array<{ id: string; source: string; slug: string; title: string; kind: string; language: string; status: string; verdict: string | null; passedTests: number | null; totalTests: number | null; createdAt: string }>;
  weakAreas: Group[];
};
/** Lists the server omits come back empty, so a changing backend cannot take the dashboard down. */
export const getDashboard = async (): Promise<Dashboard> => {
  const d = await api<Dashboard>("/analytics/dashboard");
  return { ...d, ratingProgression: d.ratingProgression ?? [], topics: d.topics ?? [], difficulties: d.difficulties ?? [], recentSubmissions: d.recentSubmissions ?? [], weakAreas: d.weakAreas ?? [], streak: d.streak ?? { current: 0, longest: 0, activeDays: 0, timezone: "UTC" }, interviews: d.interviews ?? { total: 0, recent: [] } };
};
export type DayPoint = { date: string; submissions: number; accepted: number; rating: number | null };
export const getProgress = (days: number) => api<{ timezone: string; days: DayPoint[] }>(`/analytics/progress?days=${days}`);
export type DifficultyRow = { difficulty: Difficulty; available: number; attempted: number; solved: number; submissions: number; accepted: number };
export const getDifficulty = async () => asList<DifficultyRow>(await api("/analytics/difficulty"));
export const getTopicGroups = () => api<{ topics: Group[]; subtopics: Group[]; patterns: Group[] }>("/analytics/topics");
export type RatingChange = { createdAt: string; ratingBefore: number; ratingAfter: number; delta: number; policyVersion: string; interviewId: string; question: { slug: string; title: string; difficulty: string } };
export const getRatingHistory = () => api<Page<RatingChange>>("/ratings/history?limit=100");
export type Insights = { criteria: { strengthFrom: number; weaknessBelow: number; minimumQuestions: number }; strengths: Array<Group & { level: string }>; weaknesses: Array<Group & { level: string }>; revision: Array<Group & { level: string }> };
export const getInsights = () => api<Insights>("/mastery/insights");
export type ReportRow = { interviewId: string; mode: string; status: string; createdAt: string; completedAt: string | null; generated: boolean; totals: Totals | null; accuracy: number | null; ratingDelta: number | null };
export const listReports = () => api<Page<ReportRow>>("/reports?limit=50");
export const listSubmissions = (source: "interview" | "practice", page = 1) =>
  api<Page<Submission>>(source === "practice" ? `/practice/submissions?limit=25&page=${page}` : `/submissions?limit=25&page=${page}`);

/* ---------- companies ---------- */
/** `name` is what the server stores for display; older servers may omit it. */
export type CompanyRow = { slug: string; name?: string; questionCount: number };
export type CompanyProfile = { slug: string; name?: string; questionCount: number; difficulties: Record<string, number>; topics: Node[] };
export type Readiness = { slug: string; definition: string; total: number; attempted: number; solved: number; score: number; topics: Array<{ topic: string; total: number; attempted: number; solved: number; score: number }> };
export const listCompanies = async () => asList<CompanyRow>(await api("/companies"));
export const getCompany = (slug: string) => api<CompanyProfile>(`/companies/${encodeURIComponent(slug)}`);
export const getReadiness = (slug: string) => api<Readiness>(`/companies/${encodeURIComponent(slug)}/readiness`);
export const getCompanyHistory = (slug: string) => api<Array<{ interviewId: string; status: string; createdAt: string; questions: number; solved: number }>>(`/companies/${encodeURIComponent(slug)}/history`);
