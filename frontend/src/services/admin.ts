import { api, ApiError } from "../api.ts";
import { asList, post, query } from "./learning.ts";

/*
 * Typed calls for the Admin Console. Every call goes to the real API; nothing here fabricates data.
 *
 * Status of each group is in apps/admin/CONTRACTS.md:
 *  - "live": the route exists in the backend and its shape is read from the code.
 *  - "planned": the path comes from docs/admin-and-site-analytics-plan.md and the shape is what the screen expects. Until the backend
 *    serves it the screen shows an honest "not available yet" state (see `classify`).
 */

export type Paged<T> = { items: T[]; page: number; limit: number; total: number };
const paged = <T>(value: unknown): Paged<T> => {
  const v = (value ?? {}) as Partial<Paged<T>>;
  const items = asList<T>(v.items);
  return { items, page: Number(v.page) || 1, limit: Number(v.limit) || items.length || 20, total: Number(v.total) || items.length };
};

/* ---------- how a failure is shown ---------- */
export type Failure = { kind: "unavailable" | "denied" | "signedOut" | "invalid" | "conflict" | "error"; message: string; code?: string; status?: number };
/** Turns any thrown error into the state a screen should show. An unknown route (404 NOT_FOUND) means the backend has not shipped it yet. */
export function classify(error: unknown): Failure {
  if (error instanceof ApiError) {
    const base = { code: error.code, status: error.status };
    if (error.status === 404 && (error.code === "NOT_FOUND" || !error.code)) return { kind: "unavailable", message: "The server does not offer this yet.", ...base };
    if (error.status === 405 || error.status === 501) return { kind: "unavailable", message: "The server does not offer this yet.", ...base };
    if (error.status === 401) return { kind: "signedOut", message: "Sign in again to continue.", ...base };
    if (error.status === 403) return { kind: "denied", message: error.message || "You do not have access to this.", ...base };
    if (error.status === 409) return { kind: "conflict", message: error.message, ...base };
    if (error.status === 400 || error.status === 422) return { kind: "invalid", message: error.message, ...base };
    return { kind: "error", message: error.message, ...base };
  }
  return { kind: "error", message: error instanceof Error ? error.message : "Something went wrong." };
}

/* ---------- date range ---------- */
export type Preset = "24h" | "7d" | "30d" | "90d";
export type Range = { preset: Preset } | { from: string; to: string };
export const PRESETS: ReadonlyArray<{ value: Preset; label: string }> = [{ value: "24h", label: "24 hours" }, { value: "7d", label: "7 days" }, { value: "30d", label: "30 days" }, { value: "90d", label: "90 days" }];
/** `range` as sent to the server: a preset name, or `YYYY-MM-DD..YYYY-MM-DD`. */
export const rangeParam = (r: Range) => ("preset" in r ? r.preset : `${r.from}..${r.to}`);
export const validRange = (r: Range) => "preset" in r || (/^\d{4}-\d{2}-\d{2}$/.test(r.from) && /^\d{4}-\d{2}-\d{2}$/.test(r.to) && r.from <= r.to);

const A = "/admin";
const send = async <T>(path: string, body?: unknown, method = "POST") => post<T>(path, body, method);

/* ============================ LIVE ============================ */

/* ---- audit log ---- */
export type AuditEntry = { id: string; actorId: string | null; actorLabel: string; action: string; targetType: string; targetId: string | null; summary: string; before: unknown; after: unknown; reason: string | null; createdAt: string };
export type AuditFilter = { actor?: string; action?: string; targetType?: string; targetId?: string; from?: string; to?: string; page?: number; limit?: number };
export const listAudit = async (f: AuditFilter) => paged<AuditEntry>(await api(`${A}/audit${query(f)}`));
/** The CSV text of the filtered log. Fetched with the session cookie, never put in a URL the user could share. */
export async function exportAudit(f: Omit<AuditFilter, "page" | "limit">): Promise<string> {
  const response = await fetch(`/api/v1${A}/audit/export${query(f)}`, { credentials: "include" });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(body?.error?.message || `Export failed (${response.status})`, response.status, body?.error?.code);
  }
  return response.text();
}

/* ---- users ---- */
export const ROLES = ["CANDIDATE", "ADMIN", "INSTITUTION", "EMPLOYER"] as const;
export type Role = (typeof ROLES)[number];
export type UserStatus = "ACTIVE" | "SUSPENDED";
export type AdminUser = { id: string; email: string | null; name: string | null; role: Role; status: UserStatus; rating: number; createdAt: string; lastLoginAt: string | null };
export type UserDetail = AdminUser & {
  bio: string | null;
  counts: { practiceSubmissions: number; interviews: number; voiceInterviews: number; contestAttempts: number };
  activeSessions: Array<{ createdAt: string; expiresAt: string }>;
  recentSubmissions: Array<{ questionSlug: string; kind: string; language: string; verdict: string | null; createdAt: string }>;
  adminHistory: AuditEntry[];
};
export type UserFilter = { search?: string; role?: Role; status?: UserStatus; sort?: "createdAt" | "lastLoginAt" | "rating"; page?: number; limit?: number };
export const listUsers = async (f: UserFilter) => paged<AdminUser>(await api(`${A}/users${query(f)}`));
export const getUser = (id: string) => api<UserDetail>(`${A}/users/${encodeURIComponent(id)}`);
export const setUserRole = (id: string, role: Role, reason: string) => send<AdminUser>(`${A}/users/${encodeURIComponent(id)}/role`, { role, reason }, "PATCH");
export const suspendUser = (id: string, reason: string) => send<AdminUser & { sessionsRevoked: number }>(`${A}/users/${encodeURIComponent(id)}/suspend`, { reason });
export const restoreUser = (id: string, reason: string) => send<AdminUser & { sessionsRevoked: number }>(`${A}/users/${encodeURIComponent(id)}/restore`, { reason });

/* ---- runtime switches ---- */
export type SettingRow = { key: string; description: string; value: boolean; source: "override" | "environment"; updatedAt?: string | null };
export const listSettings = async () => asList<SettingRow>(await api(`${A}/settings`));
export const putSetting = (key: string, value: boolean, reason?: string) => send<SettingRow>(`${A}/settings/${encodeURIComponent(key)}`, { value, ...(reason ? { reason } : {}) }, "PUT");

/* ---- read-only configuration, AI evaluations ---- */
export type AiConfig = {
  readOnly: boolean; changeProcess: string;
  provider: { name: string; model: string | null; host: string | null; apiKeyConfigured: boolean; available: boolean };
  versions: Record<string, string>; enabled: boolean;
  budget: { perUserPerDay: number; globalPerDay: number; maxInputChars: number };
  retries: { maxAttempts: number; maxManualRetries: number };
  timing: { requestTimeoutMs: number; leaseSeconds: number; backgroundWorker: boolean; pollIntervalMs: number };
  usage: unknown;
};
export const getAiConfig = () => api<AiConfig>(`${A}/ai/config`);
export const getStressConfig = () => api<Record<string, unknown>>(`${A}/stress/config`);
export const getEvaluation = (id: string) => api<Record<string, unknown>>(`${A}/evaluations/${encodeURIComponent(id)}`);
export const retryEvaluation = (id: string) => send<Record<string, unknown>>(`${A}/evaluations/${encodeURIComponent(id)}/retry`);

/* ---- contests: the routes that exist today (/contests, not /admin/contests) ---- */
export type ContestRow = { id: string; slug: string; title: string; description: string; companySlug: string | null; status: "DRAFT" | "PUBLISHED" | "CANCELLED" | string; phase: "upcoming" | "active" | "ended" | string; startsAt: string; endsAt: string; durationSec: number; problemCount: number; participants?: number };
export type ContestPick = { position: number; slug: string; points: number; [more: string]: unknown };
export type FromCompany = { companySlug: string; title?: string; slug?: string; startsAt: string; endsAt: string; durationSec: number; problemCount: number; publish: boolean };
/** Creates a contest from a company's questions (a draft unless `publish`). */
export const createFromCompany = (body: FromCompany) => send<ContestRow & { selection?: ContestPick[] }>("/contests/from-company", body);
export const createContest = (body: { slug: string; title: string; description?: string; companySlug?: string; startsAt: string; endsAt: string; durationSec: number; problems: Array<{ questionSlug: string; points: number }> }) => send<ContestRow>("/contests", body);
export const publishContest = (id: string) => send<ContestRow>(`/contests/${encodeURIComponent(id)}/publish`);
export const getContest = (id: string) => api<ContestRow & { policy?: unknown }>(`/contests/${encodeURIComponent(id)}`);
export type BoardRow = { rank: number; name: string | null; score: number; solved: number; penaltyMin: number; lastAcceptedAtSec: number | null; isYou?: boolean };
export const contestLeaderboard = async (id: string, page = 1, limit = 50) => paged<BoardRow>(await api(`/contests/${encodeURIComponent(id)}/leaderboard${query({ page, limit })}`));

/* ============================ PLANNED ============================ */

/* ---- contests (admin) ---- */
export const listAdminContests = async (f: { status?: string; page?: number; limit?: number }) => paged<ContestRow>(await api(`${A}/contests${query(f)}`));
export type ContestDetail = ContestRow & { problems: Array<{ position: number; questionSlug: string; title?: string; points: number }>; registrations?: number };
export const getAdminContest = (id: string) => api<ContestDetail>(`${A}/contests/${encodeURIComponent(id)}`);
/** The same body as createFromCompany with `dryRun`: the server returns the selection without creating anything. */
export const previewFromCompany = (body: Omit<FromCompany, "publish">) => send<{ selection: ContestPick[]; title?: string; slug?: string }>("/contests/from-company", { ...body, publish: false, dryRun: true });
export const updateContest = (id: string, body: { title?: string; description?: string; startsAt?: string; endsAt?: string }) => send<ContestRow>(`${A}/contests/${encodeURIComponent(id)}`, body, "PATCH");
export const setContestProblems = (id: string, problems: Array<{ questionSlug: string; points: number }>) => send<ContestDetail>(`${A}/contests/${encodeURIComponent(id)}/problems`, { problems }, "PUT");
export const deleteDraftContest = (id: string) => send<unknown>(`${A}/contests/${encodeURIComponent(id)}`, undefined, "DELETE");
export const cancelContest = (id: string, reason: string) => send<ContestRow>(`${A}/contests/${encodeURIComponent(id)}/cancel`, { reason });
export type Registration = { userId: string; name: string | null; registeredAt: string };
export const contestRegistrations = async (id: string, page = 1) => paged<Registration>(await api(`${A}/contests/${encodeURIComponent(id)}/registrations${query({ page, limit: 50 })}`));
export type Flag = { userId: string; name: string | null; kind: string; detail: string };
export const contestFlags = async (id: string) => asList<Flag>(await api(`${A}/contests/${encodeURIComponent(id)}/flags`));
export const disqualify = (id: string, userId: string, reason: string) => send<unknown>(`${A}/contests/${encodeURIComponent(id)}/disqualify`, { userId, reason });

/* ---- questions ---- */
export type QStatus = "DRAFT" | "ACTIVE" | "ARCHIVED" | string;
export type AdminQuestion = { slug: string; title: string; difficulty: string; status: QStatus; topic?: string | null; submissions?: number; solves?: number; companies?: number; hasHiddenTests?: boolean };
export type QuestionFilter = { search?: string; topic?: string; difficulty?: string; status?: string; hasCompanies?: boolean; neverSolved?: boolean; page?: number; limit?: number };
export const listAdminQuestions = async (f: QuestionFilter) => paged<AdminQuestion>(await api(`${A}/questions${query(f as Record<string, string | number | undefined>)}`));
export type TestCaseRow = { id: string; position: number; hidden: boolean; input: unknown; expected: unknown; weight?: number };
export type QuestionDetail = AdminQuestion & { statement: string; constraints?: unknown; rating?: number | null; subtopic?: string | null; pattern?: string | null; testCases: TestCaseRow[]; referenceSolution?: string | null; companies?: string[] };
export const getAdminQuestion = (slug: string) => api<QuestionDetail>(`${A}/questions/${encodeURIComponent(slug)}`);
export const updateQuestion = (slug: string, body: Partial<Pick<QuestionDetail, "title" | "statement" | "difficulty" | "rating" | "topic" | "subtopic" | "pattern">> & { reason?: string }) => send<QuestionDetail>(`${A}/questions/${encodeURIComponent(slug)}`, body, "PATCH");
export const setQuestionStatus = (slug: string, action: "publish" | "unpublish" | "archive", reason?: string) => send<QuestionDetail>(`${A}/questions/${encodeURIComponent(slug)}/${action}`, reason ? { reason } : undefined);
export const addTestCase = (slug: string, body: Omit<TestCaseRow, "id" | "position">) => send<TestCaseRow>(`${A}/questions/${encodeURIComponent(slug)}/tests`, body);
export const updateTestCase = (slug: string, id: string, body: Partial<Pick<TestCaseRow, "hidden" | "input" | "expected" | "weight">>) => send<TestCaseRow>(`${A}/questions/${encodeURIComponent(slug)}/tests/${encodeURIComponent(id)}`, body, "PATCH");
export type ValidationResult = { passed: boolean; languages: Array<{ language: string; results: Array<{ testId: string; position: number; passed: boolean; message?: string | null }> }> };
export const validateQuestion = (slug: string) => send<ValidationResult>(`${A}/questions/${encodeURIComponent(slug)}/validate`);

/* ---- companies ---- */
export type ImportInfo = { kind: string; startedBy: string; folderName: string; companies: number; links: number; ignoredRows: number; startedAt: string; finishedAt: string | null };
/** `lastImport` is the newest import run that touched this company, when the server includes it. */
export type AdminCompany = { slug: string; name: string; questionCount: number; lastImport?: ImportInfo | null };
export const listAdminCompanies = async () => asList<AdminCompany>(await api(`${A}/companies`));
export const renameCompany = (slug: string, name: string) => send<AdminCompany>(`${A}/companies/${encodeURIComponent(slug)}`, { name }, "PATCH");
export const adminCompanyQuestions = async (slug: string) => asList<AdminQuestion>(await api(`${A}/companies/${encodeURIComponent(slug)}/questions`));

/* ---- AI & voice ---- */
export type AiUsage = {
  days: Array<{ day: string; calls: number; failures: number }>;
  features: Array<{ feature: string; calls: number; failures: number; avgMs: number; p95Ms: number }>;
  failuresByCode: Array<{ code: string; count: number }>;
  voice: { started: number; finished: number };
};
export const aiUsage = (range: Range) => api<AiUsage>(`${A}/ai/usage${query({ range: rangeParam(range) })}`);

/* ---- announcements ---- */
export type Audience = { kind: "everyone" } | { kind: "users"; userIds: string[] } | { kind: "company"; companySlug: string } | { kind: "contest"; contestId: string };
export type Announcement = { id: string; title: string; body: string; audience: Audience; recipients: number; createdAt: string };
export const listAnnouncements = async (page = 1) => paged<Announcement>(await api(`${A}/announcements${query({ page, limit: 20 })}`));
/** Counts the people the announcement would reach and sends nothing. */
export const previewAnnouncement = (body: { title: string; body: string; audience: Audience }) => send<{ recipients: number }>(`${A}/announcements`, { ...body, dryRun: true });
export const sendAnnouncement = (body: { title: string; body: string; audience: Audience; expectedRecipients: number }) => send<Announcement>(`${A}/announcements`, body);

/* ---- failures ---- */
export type FailureRow = { id: string; kind: string; summary: string; at: string; retry?: { path: string; label: string } | null; ref?: string | null };
export const listFailures = async (page = 1) => paged<FailureRow>(await api(`${A}/failures${query({ page, limit: 25 })}`));
/** Retries only through a path the server itself named on the row, and only for the evaluation retry the console knows. */
export const retryFailure = (row: FailureRow) => (row.kind === "ai_evaluation" && row.ref ? retryEvaluation(row.ref) : Promise.reject(new Error("This kind of failure has no retry.")));

/* ---- site analytics ---- */
const S = `${A}/site`;
const withRange = (r: Range, extra: Record<string, string | number | undefined> = {}) => query({ range: rangeParam(r), ...extra });
export type Delta = { value: number; previous: number | null };
export type SiteOverview = { visitors: Delta; sessions: Delta; pageViews: Delta; pagesPerSession: Delta; avgDurationSec: Delta; bounceRate: Delta; newVisitors?: number; returningVisitors?: number };
export type Series = { metric: string; interval: string; points: Array<{ t: string; value: number }> };
export type TableRow = Record<string, string | number | null>;
export const SERIES_METRICS = ["visitors", "pageViews", "sessions", "signups", "submissions", "interviews", "errors"] as const;
export type SeriesMetric = (typeof SERIES_METRICS)[number];
export const siteOverview = (r: Range) => api<SiteOverview>(`${S}/overview${withRange(r)}`);
export const siteSeries = (metric: SeriesMetric, r: Range, interval: "hour" | "day" = "day") => api<Series>(`${S}/timeseries${withRange(r, { metric, interval })}`);
const table = async (path: string, r: Range) => asList<TableRow>(await api(`${S}/${path}${withRange(r)}`));
export const sitePages = (r: Range) => table("pages", r);
export const siteApps = (r: Range) => table("apps", r);
export const siteReferrers = (r: Range) => table("referrers", r);
export const siteGeo = (r: Range) => table("geo", r);
export const siteDevices = (r: Range) => table("devices", r);
export const siteRealtime = () => api<{ active: number; pages: Array<{ route: string; visitors: number }> }>(`${S}/realtime`);
export type Funnel = { key: string; label: string; steps: Array<{ label: string; count: number }> };
export const siteFunnels = async (r: Range) => asList<Funnel>(await api(`${S}/funnels${withRange(r)}`));
export type Cohort = { week: string; size: number; retained: number[] };
export const siteRetention = async (r: Range) => asList<Cohort>(await api(`${S}/retention${withRange(r)}`));
export type VitalRow = { route: string; metric: string; p75: number; samples: number; rating: "good" | "needs-improvement" | "poor" };
export const sitePerformance = async (r: Range) => asList<VitalRow>(await api(`${S}/performance${withRange(r)}`));
export type ApiRow = { route: string; method?: string; count: number; errorRate: number; p50: number; p95: number; p99: number };
export const siteApiLatency = async (r: Range) => asList<ApiRow>(await api(`${S}/performance/api${withRange(r)}`));
export type ErrorGroup = { hash: string; message: string; route: string | null; count: number; firstSeen: string; lastSeen: string };
export const siteErrors = async (r: Range) => asList<ErrorGroup>(await api(`${S}/errors${withRange(r)}`));
export const siteError = (hash: string) => api<ErrorGroup & { samples?: unknown[] }>(`${S}/errors/${encodeURIComponent(hash)}`);
export type JourneyStep = { at: string; type: string; route?: string | null; app?: string | null; name?: string | null };
export const userJourney = async (id: string) => asList<JourneyStep>(await api(`${A}/users/${encodeURIComponent(id)}/journey`));


/* ---- email to users ---- */
export type EmailSend = { id: string; createdAt: string; subject: string; recipients: number; delivered: number };
export type EmailStatus = { configured: boolean; dailyLimit: number; remaining: number; history: EmailSend[] };
export type EmailInput = { id: string; subject: string; message: string; audience: Audience; test?: boolean; dryRun?: boolean; expectedRecipients?: number };
export const emailStatus = () => api<EmailStatus>(`${A}/email`);
export const postEmail = (body: EmailInput) => send<{ recipients: number; remaining?: number }>(`${A}/email`, body);
