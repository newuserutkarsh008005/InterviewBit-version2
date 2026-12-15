/*
 * Intelligence, AI and focus calls, in one place. Types follow what the server's route code returns today.
 * Nothing here scores, ranks or writes advice: every figure and sentence shown comes from the server or from the
 * user's own data, and a field the server leaves out stays absent.
 */
import { api } from "../api.ts";
import { asList, post, query, type Difficulty, type Group, type Page, type Recommendations, type Submission } from "./learning.ts";

/* ---------- AI assistant (POST /ai/explain, POST /ai/review) ---------- */
export type ExplainKind = "compiler" | "runtime" | "wrong-answer" | "complexity" | "concept" | "hint";
export type ExplainRequest = { kind: ExplainKind; context: string; question: string };
export const explain = (body: ExplainRequest) => post<{ kind: ExplainKind; explanation: string; deterministicVerdict: boolean }>("/ai/explain", body);
export type ReviewLanguage = "c" | "cpp" | "java" | "python" | "javascript";
export const review = (body: { language: ReviewLanguage; sourceCode: string; statement: string }) => post<{ review: string; verdictSource: string }>("/ai/review", body);

/* ---------- Skill DNA (GET /intelligence/*) ---------- */
export type SignalStatus = "measured" | "insufficient" | "not_measured";
export type Signal = { key: string; label: string; status: SignalStatus; value: number | null; unit: string | null; n: number; confidence: number; definition: string };
export type SkillModel = { version: string; mastery: string; confidence: string; strengthFrom: number; weaknessBelow: number; minimumQuestions: number };
export type Mastery = { slug: string; attempted: number; solved: number; mastery: number; confidence: number };
export type Profile = { model: SkillModel; rating: number; questionsSolved: number; questionsAttempted: number; streak: { current: number; longest: number; activeDays: number; timezone: string }; signalsMeasured: number; signalsTotal: number; overallConfidence: number };
export type Trends = { timezone: string; weeks: Array<{ weekStarting: string; submissions: number; accepted: number; accuracy: number | null }>; rating: Array<{ at: string; rating: number }> };
export type ServerInsight = { type: string; message: string; evidence: Record<string, unknown> };
export type Evidenced = Mastery & { level: "topic" | "pattern" };

export const getSignals = async () => asList<Signal>((await api<{ signals: Signal[] }>("/intelligence/skill-dna")).signals);
export const getProfile = () => api<Profile>("/intelligence/profile");
export const getMastery = async (level: "topics" | "patterns") => asList<Mastery>((await api<{ items: Mastery[] }>(`/intelligence/${level}`)).items);
export const getWeaknesses = async () => asList<Evidenced>((await api<{ items: Evidenced[] }>("/intelligence/weaknesses")).items);
export const getStrengths = async () => asList<Evidenced>((await api<{ items: Evidenced[] }>("/intelligence/strengths")).items);
export const getTrends = async (weeks = 12): Promise<Trends> => {
  const t = await api<Trends>(`/intelligence/trends${query({ weeks })}`);
  return { ...t, weeks: asList(t.weeks), rating: asList(t.rating) };
};
export const getServerInsights = async () => asList<ServerInsight>((await api<{ insights: ServerInsight[] }>("/intelligence/insights")).insights);

/* ---------- recommendations (GET /recommendations) ---------- */
export type FocusArea = { level: string; name: string; evidence: string };
export type RecommendationSet = Recommendations & { focusAreas: FocusArea[] };
export const getRecommendations = async (): Promise<RecommendationSet> => {
  const r = await api<RecommendationSet>("/recommendations");
  return { ...r, questions: asList(r.questions), focusAreas: asList(r.focusAreas) };
};
/** The server's own explanation of why a problem was chosen, as flags and a distance. */
export type Reason = { seenBefore?: boolean; targetsWeakArea?: boolean; ratingDistance?: number };
export function reasonParts(reason: unknown, targetRating?: number): string[] {
  const r = (reason ?? {}) as Reason;
  const parts: string[] = [];
  if (r.seenBefore === false) parts.push("You have not seen it before");
  if (r.seenBefore === true) parts.push("You have seen it before");
  if (r.targetsWeakArea) parts.push("It targets a topic or pattern you solve less than 60% of the time");
  if (typeof r.ratingDistance === "number") parts.push(`Its rating is ${r.ratingDistance} point${r.ratingDistance === 1 ? "" : "s"} from your target${targetRating ? ` of ${targetRating}` : ""}`);
  return parts;
}

/* ---------- focus sessions (/focus/*) ---------- */
export type FocusStatus = "ACTIVE" | "COMPLETED" | "ABANDONED";
export type FocusSession = { id: string; status: FocusStatus; plannedSec: number; label: string | null; questionSlug: string | null; startedAt: string; endedAt: string | null; elapsedSec: number };
export type FocusAnalytics = { windowDays: number; timezone: string; completed: number; abandoned: number; completionRate: number | null; focusedSec: number; averageSessionSec: number | null; days: Array<{ date: string; sessions: number; focusedSec: number }> };
export const listFocusSessions = (limit = 50) => api<Page<FocusSession>>(`/focus/sessions${query({ limit })}`);
export const startFocusSession = (body: { plannedSec: number; label?: string; questionSlug?: string }) => post<FocusSession>("/focus/sessions", body);
export const endFocusSession = (id: string, action: "complete" | "abandon") => post<FocusSession>(`/focus/sessions/${id}/${action}`);
export const getFocusAnalytics = async (days = 30): Promise<FocusAnalytics> => {
  const a = await api<FocusAnalytics>(`/focus/analytics${query({ days })}`);
  return { ...a, days: asList(a.days) };
};

export type { Difficulty, Group };

/* ---------- recent graded activity, for habits and mistakes ---------- */
export type Activity = { rows: Submission[]; practiceTotal: number | null; interviewTotal: number | null; notes: string[] };
/** The latest 100 practice rows and the latest 100 interview rows. A source the server cannot serve is reported, not guessed at. */
export async function getActivity(): Promise<Activity> {
  const [practice, interview] = await Promise.allSettled([api<Page<Submission>>("/practice/submissions?limit=100"), api<Page<Submission>>("/submissions?limit=100")]);
  const notes: string[] = [];
  if (practice.status === "rejected") notes.push(`Practice submissions could not be loaded: ${(practice.reason as Error).message}`);
  if (interview.status === "rejected") notes.push(`Interview submissions could not be loaded: ${(interview.reason as Error).message}`);
  if (practice.status === "rejected" && interview.status === "rejected") throw new Error(notes.join(" "));
  const take = (r: PromiseSettledResult<Page<Submission>>, source: "practice" | "interview") => (r.status === "fulfilled" ? asList<Submission>(r.value.items).map((row) => ({ ...row, source })) : []);
  return { rows: [...take(practice, "practice"), ...take(interview, "interview")], practiceTotal: practice.status === "fulfilled" ? practice.value.total : null, interviewTotal: interview.status === "fulfilled" ? interview.value.total : null, notes };
}

/* ---------- spaced revision (GET /practice/revision, POST /practice/revision/:slug) ---------- */
export type RevisionItem = { slug: string; title: string; revisions: number; lastActivityAt: string; dueAt: string; overdueDays: number };
export type Revision = { policy: string; intervalsDays: number[]; due: RevisionItem[]; upcoming: RevisionItem[] };
export const getRevision = async (): Promise<Revision> => {
  const r = await api<Revision>("/practice/revision");
  return { ...r, intervalsDays: asList(r.intervalsDays), due: asList(r.due), upcoming: asList(r.upcoming) };
};
export const markRevised = (slug: string) => post<{ slug: string; revisions: number; lastRevisedAt: string }>(`/practice/revision/${encodeURIComponent(slug)}`);

/* ---------- learning path (GET /knowledge-graph/path) ---------- */
export type PathStatus = "weak" | "new" | "progressing";
export type PathStep = { order: number; status: PathStatus; pattern: { id: string; slug: string; name: string }; topic: string; evidence: string; remaining: number; nextQuestions: Array<{ slug: string; title: string; difficulty: Difficulty; rating: number | null; topic: { slug: string; name: string }; reason: unknown }> };
export type LearningPath = { policy: string; order: string; steps: PathStep[] };
export const getPath = async (): Promise<LearningPath> => {
  const p = await api<LearningPath>("/knowledge-graph/path");
  return { ...p, steps: asList<PathStep>(p.steps).map((s) => ({ ...s, nextQuestions: asList(s.nextQuestions) })) };
};

/* ---------- account statistics (GET /users/me/statistics) ---------- */
export type AccountStatistics = { rating: number; memberSince: string; questionsAttempted: number; questionsSolved: number; officialSubmissions: number; accuracy: number | null; interviews: Record<string, number>; streak: { current: number; longest: number; activeDays: number; timezone: string } };
export const getAccountStatistics = async (): Promise<AccountStatistics> => { const s = await api<AccountStatistics>("/users/me/statistics"); return { ...s, interviews: s.interviews ?? {} }; };
