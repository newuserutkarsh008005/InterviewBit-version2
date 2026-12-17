/*
 * The single description of the API. openapi.yaml, the /docs page and API_CATALOG.md are generated from it
 * (npm run docs), and the tests check that it lists every route and that real responses match its schemas.
 */
type Schema = Record<string, any>;

const str = (example = "string"): Schema => ({ type: "string", example });
const int = (example = 1): Schema => ({ type: "integer", example });
const num = (example = 0.5): Schema => ({ type: "number", example });
const bool = (example = true): Schema => ({ type: "boolean", example });
const uuid = (): Schema => ({ type: "string", format: "uuid", example: "8b1f6c1e-3d0a-4a54-9a43-2f0f0b6f6c11" });
const time = (): Schema => ({ type: "string", format: "date-time", example: "2026-01-15T10:30:00.000Z" });
const one = (...values: string[]): Schema => ({ type: "string", enum: values, example: values[0] });
const arr = (items: Schema): Schema => ({ type: "array", items });
const nil = (schema: Schema): Schema => schema.$ref ? { anyOf: [schema, { type: "null" }] } : { ...schema, type: [schema.type, "null"], ...(schema.enum && { enum: [...schema.enum, null] }) };
const any = (description?: string): Schema => ({ ...(description && { description }) });
const map = (values: Schema): Schema => ({ type: "object", additionalProperties: values });
const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` });
/** Every property is required unless its name ends in "?"; nothing else is allowed. */
function obj(shape: Record<string, Schema>): Schema {
  const properties: Record<string, Schema> = {};
  const required: string[] = [];
  for (const [key, value] of Object.entries(shape)) {
    const name = key.replace(/\?$/, "");
    properties[name] = value;
    if (!key.endsWith("?")) required.push(name);
  }
  return { type: "object", properties, ...(required.length && { required }), additionalProperties: false };
}
const paged = (item: Schema) => obj({ items: arr(item), page: int(), limit: int(20), total: int() });

const DIFFICULTY = ["EASY", "MEDIUM", "HARD"];
const LANGUAGE = ["python", "javascript", "c", "cpp", "java"];
const STORED_LANGUAGE = ["PYTHON", "JAVASCRIPT", "C", "CPP", "JAVA"];
const VERDICT = ["ACCEPTED", "WRONG_ANSWER", "COMPILATION_ERROR", "RUNTIME_ERROR", "TIME_LIMIT_EXCEEDED", "MEMORY_LIMIT_EXCEEDED", "INTERNAL_ERROR"];
const STATUS = ["CREATED", "ACTIVE", "PAUSED", "COMPLETED", "ABANDONED", "EXPIRED"];
const ITEM_STATUS = ["PENDING", "IN_PROGRESS", "SOLVED", "FAILED", "SKIPPED"];
const MODE = ["ADAPTIVE", "COMPANY", "STRESS"];
const slugName = obj({ slug: str("linked-list"), name: str("Linked List") });
const rate = nil(num(0.75));

const submissionShape = {
  id: uuid(), kind: one("SUBMIT", "RUN"), language: one(...STORED_LANGUAGE), sourceCode: str("def f(a):\n    return a"),
  status: one("COMPLETED", "PENDING", "RUNNING", "FAILED"), verdict: nil(one(...VERDICT)), passedTests: nil(int(8)), totalTests: nil(int(8)),
  runtimeMs: nil(int(12)), memoryKb: nil(int(9000)), createdAt: time(), evaluatedAt: nil(time()),
  stdout: nil(str("Passed 8 of 8 tests")), stderr: nil(str("")), compileOutput: nil(str("")),
  "tests?": arr(obj({ position: int(), verdict: str("Accepted"), "actual?": any("RUN only: the value your function returned") }))
};
const group = obj({ name: str("linked-list"), attempted: int(4), solved: int(3), submissions: int(6), accepted: int(3), solveRate: num(0.75) });
const streak = obj({ current: int(2), longest: int(5), activeDays: int(9), timezone: str("UTC") });
const recommendation = obj({
  policy: str("selection-v2"), targetRating: int(1200),
  questions: arr(obj({ slug: str("reverse-linked-list"), title: str("Reverse Linked List"), difficulty: str("Easy"), rating: int(1400), topic: slugName, reason: obj({ seenBefore: bool(false), targetsWeakArea: bool(false), ratingDistance: int(200) }) })),
  "focusAreas?": arr(obj({ level: str("topic"), name: str("linked-list"), evidence: str("1 of 3 attempted questions solved") }))
});
const measure = obj({ score: nil(int(50)), numerator: int(1), denominator: int(2), definition: str("How this number is computed") });
const change = obj({ createdAt: time(), ratingBefore: int(1200), ratingAfter: int(1212), delta: int(12), policyVersion: str("rating-v1.0"), reasons: map(any()), source: one("INTERVIEW_QUESTION", "PRACTICE_QUESTION", "CONTEST"), performanceScore: nil(num(84.5)), interviewId: nil(uuid()), question: nil(obj({ slug: str(), "title?": str(), "difficulty?": one(...DIFFICULTY) })) });
const factor = obj({ status: one("scored", "unavailable", "not_applicable"), value: nil(num(85)), weight: num(0.1), effectiveWeight: num(0.14), contribution: nil(num(11.9)), detail: str("1 failed graded submission before the first acceptance") });
const tier = obj({ name: one("Beginner", "Intermediate", "Advanced", "Expert", "Elite"), min: int(1000), max: int(1399), next: nil(obj({ name: str("Advanced"), at: int(1400), pointsToNext: int(188) })) });
const league = obj({ key: str("bronze"), name: str("Bronze"), division: nil(str("I")), label: str("Bronze I"), rank: int(), min: int(), max: int(), divisionMin: int(), divisionMax: int(), progress: num(0.4), next: nil(obj({ label: str("Silver III"), at: int(1300), pointsToNext: int(100) })) });
const user = obj({ id: uuid(), email: nil(str("a@example.com")), name: nil(str("Asha")), avatarUrl: nil(str("https://example.com/a.png")), bio: nil(str("Backend developer")), role: one("CANDIDATE", "ADMIN", "INSTITUTION", "EMPLOYER"), status: str("ACTIVE"), rating: int(1200), createdAt: time(), lastLoginAt: nil(time()) });
const preferences = obj({ language: one(...LANGUAGE), theme: one("system", "light", "dark"), editorFontSize: int(14), defaultDurationSec: int(3600), weeklyGoal: int(5), emailContestReminders: bool(true), emailStreakReminders: bool(true), emailAnnouncements: bool(true) });

export const schemas: Record<string, Schema> = {
  Error: obj({ error: obj({ code: str("INVALID_REQUEST"), message: str("Invalid request"), "details?": any("Validation issues"), "requestId?": str(), "interviewId?": uuid() }) }),
  User: user,
  Preferences: preferences,
  Question: obj({
    slug: str("reverse-linked-list"), title: str("Reverse Linked List"), difficulty: str("Easy"), rating: int(1400), rarity: any("Provisional rarity tag"),
    topic: slugName, subtopic: slugName, statement: str("Reverse the list."), constraints: arr(any()), signature: any("Parameter description"),
    parameters: arr(str("values")), returns: nil(str("number[]")), inputFormat: nil(str("The function takes 2 parameters, in this order: values, k.")),
    starterCode: map(str()), generatedStarters: arr(str("cpp")),
    "company?": obj({ frequency: nil({ type: "number", example: 75 }), recency: nil(one("LAST_30_DAYS", "LAST_3_MONTHS", "LAST_6_MONTHS", "OLDER")) }),
    "visibleTests?": arr(obj({ position: int(), "category?": str("NORMAL"), stdin: str("[[1,2,3]]"), input: any("Sample input by parameter name, or null"), expected: any("Expected output of this visible sample, or null") }))
  }),
  VoiceReport: obj({
    version: str("voice-report-v1"), status: one("COMPLETED", "PARTIAL"), summary: str(),
    scores: obj({ communication: nil(int(4)), technicalKnowledge: nil(int(3)), problemSolving: nil(int(4)), coding: nil(int(5)), overall: nil({ type: "number", example: 4 }) }),
    assessments: nil(obj({ communication: str(), technicalReasoning: str() })), strengths: arr(str()), concerns: arr(str()), resumeObservations: arr(str()),
    evidenceQuality: obj({ level: one("SUFFICIENT", "LIMITED", "INSUFFICIENT"), notes: arr(str()) }),
    codingResults: obj({ question: nil(any()), attempts: arr(any()) }), candidateTurns: int(),
    transcript: arr(obj({ position: int(), speaker: one("AI", "CANDIDATE"), stage: str(), text: str(), at: time() }))
  }),
  Submission: obj({
    ...submissionShape, interviewQuestionId: uuid(), "source?": one("interview", "practice"),
    // Only on a graded official submission (kind SUBMIT) that was counted. closed: this question is now finished (accepted).
    // advanced / nextInterviewQuestionId: the next question was started in the same step. allQuestionsClosed: nothing is left to
    // work on. completed: that was the final question, nothing further can be assigned and no skipped question is still open, so the
    // interview completed itself (status COMPLETED, rated). skippedInterviewQuestionIds: questions still open that were skipped.
    "advance?": obj({ closed: bool(), advanced: bool(), nextInterviewQuestionId: nil(uuid()), allQuestionsClosed: bool(), completed: bool(), skippedInterviewQuestionIds: arr(uuid()) })
  }),
  PracticeSubmission: obj({ ...submissionShape, questionSlug: str("reverse-linked-list"), sessionId: nil(uuid()), "source?": one("interview", "practice") }),
  AnySubmission: obj({ ...submissionShape, "interviewQuestionId?": uuid(), "questionSlug?": str(), "sessionId?": nil(uuid()), source: one("interview", "practice") }),
  Interview: obj({
    id: uuid(), status: one(...STATUS), mode: one(...MODE), durationSec: nil(int(3600)), remainingSec: nil(int(3500)),
    createdAt: time(), startedAt: nil(time()), expiresAt: nil(time()), completedAt: nil(time()), abandonedAt: nil(time()), companySlug: nil(str("acme")),
    // After the timer ran out: SETTLED once the last saved snapshot was judged (outcome SUBMITTED) or there was nothing to judge.
    "timeout?": obj({ state: nil(one("PENDING", "SETTLED")), outcome: nil(one("NO_QUESTION", "NO_SNAPSHOT", "UNSUPPORTED_LANGUAGE", "NOT_JUDGEABLE", "SUBMITTED", "PROVIDER_FAILURE")), submissionId: nil(uuid()) }),
    // STRESS only: time given back for failures of the execution platform.
    "extensions?": obj({ policy: str("interruption-v1.1"), perInterruptionMaxSec: int(60), perSessionMaxSec: int(120), grantedSec: int(0), events: arr(obj({ at: time(), kind: one("EXECUTION_PROVIDER_FAILURE", "QUESTION_NOT_JUDGEABLE"), grantedSec: int() })) }),
    // STRESS only: the focus-monitoring disclosure must be acknowledged before the interview can start.
    "monitoring?": obj({ required: bool(true), disclosureVersion: nil(str("monitoring-disclosure-v1.0")), acknowledged: bool(), acknowledgedAt: nil(time()) }),
    questions: arr(ref("InterviewQuestion"))
  }),
  InterviewQuestion: obj({
    id: uuid(), position: int(), status: one(...ITEM_STATUS), startedAt: nil(time()), finishedAt: nil(time()), attempts: int(0), timeSpentSec: int(0),
    finalVerdict: nil(str("ACCEPTED")), "question?": ref("Question"), "submissions?": arr(ref("Submission"))
  }),
  PracticeSession: obj({ id: uuid(), status: one("ACTIVE", "ENDED", "ABANDONED"), filters: map(str()), createdAt: time(), endedAt: nil(time()), "submissions?": arr(ref("PracticeSubmission")), "recommendation?": recommendation }),
  Report: obj({
    interviewId: uuid(), policyVersion: str("report-v1.0"), createdAt: time(),
    summary: obj({
      status: one("COMPLETED", "EXPIRED"), mode: one(...MODE), totals: obj({ questions: int(3), solved: int(1), failed: int(1), skipped: int(1) }),
      accuracy: num(0.33), attempts: int(3), submissions: int(3), timeSpentSec: int(900), verdicts: map(int()),
      topics: arr(obj({ topic: str("Linked List"), questions: int(3), solved: int(1), attempts: int(3), timeSpentSec: int(900) })),
      rating: obj({ before: nil(int(1200)), after: nil(int(1215)), delta: int(15) }),
      questions: arr(obj({ position: int(), slug: str(), title: str(), difficulty: one(...DIFFICULTY), status: one(...ITEM_STATUS), attempts: int(), timeSpentSec: int(), finalVerdict: nil(str("ACCEPTED")),
        // STRESS only: the stage the question was served in, and a labelled fallback when another difficulty stood in for the stage's own.
        "selection?": obj({ stage: obj({ number: int(), name: str(), targetDifficulty: one("EASY", "MEDIUM", "HARD"), elapsedFraction: num() }), servedDifficulty: nil(one("EASY", "MEDIUM", "HARD")), fallback: nil(obj({ requested: str(), used: str(), label: str(), reason: str() })) }) })),
      "timeout?": obj({ outcome: nil(str("SUBMITTED")) }),
      "interruptions?": obj({ policy: str("interruption-v1.1"), grantedSec: int(), events: arr(obj({ at: time(), kind: str(), grantedSec: int() })) })
    }),
    timeDistribution: arr(obj({ position: int(), slug: str(), timeSpentSec: int(300), share: num(0.33) })),
    recommendations: arr(obj({ action: str("Retry Reverse Linked List"), evidence: str("Not solved after 2 official submission(s)") }))
  })
};

/** A question as the practice page gets it: the shared shape plus the video, which interviews and contests never receive. */
schemas.QuestionDetail = {
  ...schemas.Question,
  properties: { ...schemas.Question!.properties, videoSolution: nil(obj({ url: str("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), title: str("Two Sum"), creator: str("take U forward"), language: nil(str("English")) })) },
  required: [...(schemas.Question!.required ?? []), "videoSolution"]
};

type Operation = {
  method: "get" | "post" | "patch" | "put" | "delete"; path: string; tag: string; summary: string; description?: string;
  auth?: boolean; csrf?: boolean; query?: Record<string, Schema>; body?: Schema; data?: Schema; status?: number;
  errors?: number[]; raw?: string; paginated?: boolean; alsoOk?: number[];
};

const pageParams = { page: int(1), limit: int(20) };
const questionFilters = { topic: str("linked-list"), subtopic: str("reverse-linked-list"), pattern: str("two-pointers"), company: str("acme"), difficulty: one(...DIFFICULTY) };
const source = { language: one(...LANGUAGE), sourceCode: str("def reverseList(values):\n    return values[::-1]") };
const listOf = (name: string) => paged(ref(name));
const get = (path: string, tag: string, summary: string, data: Schema, extra: Partial<Operation> = {}): Operation => ({ method: "get", path, tag, summary, data, ...extra });
const mine = (path: string, tag: string, summary: string, data: Schema, extra: Partial<Operation> = {}) => get(path, tag, summary, data, { auth: true, ...extra });
const write = (method: "post" | "patch" | "put" | "delete", path: string, tag: string, summary: string, data: Schema, extra: Partial<Operation> = {}): Operation => ({ method, path, tag, summary, data, auth: true, csrf: true, ...extra });
const health = obj({ status: str("ok") });
const leaderboardPreference = obj({
  visible: bool(), leaderboardName: nil(str("Ada L")), shownAs: str("Candidate-1a2b3c"), anonymous: bool(), listedNow: bool(),
  ratedActivities: int(), minimumRatedActivities: int(), nameRules: map(any()), privacy: str()
});
const adminEvaluation = obj({
  id: uuid(), kind: one("INTERVIEW", "PRACTICE"), status: one("PENDING", "PROCESSING", "COMPLETED", "FAILED"), userId: uuid(), interviewId: nil(uuid()), practiceSubmissionId: nil(uuid()),
  questionSlug: nil(str()), evaluationVersion: str(), promptVersion: str(), provider: nil(str()), model: nil(str()), attempts: int(), maxAttempts: int(), manualRetries: int(),
  runAfter: time(), lockedUntil: nil(time()), failureCode: nil(str()), inputTokens: nil(int()), outputTokens: nil(int()), resultStored: bool(),
  requestedAt: time(), startedAt: nil(time()), completedAt: nil(time())
});
const aiEvaluation = obj({
  id: uuid(), kind: one("INTERVIEW", "PRACTICE"), status: one("PENDING", "PROCESSING", "COMPLETED", "FAILED"),
  evaluationVersion: str("ai-interview-v1.0"), promptVersion: str("ai-prompt-v1.0"), provider: nil(str("gemini")), model: nil(str()),
  requestedAt: time(), completedAt: nil(time()),
  result: nil(map(any())), failure: nil(obj({ code: str("PROVIDER_UNAVAILABLE"), message: str() })), retrying: bool(), notes: arr(str())
});
const stressScoreLine = obj({ score: nil(int(76)), direction: one("HIGHER_IS_BETTER", "LOWER_IS_BETTER"), numerator: int(3), denominator: int(4), definition: str() });
const stressScores = obj({
  interviewId: uuid(), mode: str("STRESS"), status: one("COMPLETED", "EXPIRED"), scoringVersion: str("stress-v2.0"),
  pressureScore: nil(int(76)), panicScore: nil(int(28)), recoveryScore: nil(int(82)), clutchScore: nil(int(71)), focusScore: nil(int(88)),
  calculatedAt: time(), persisted: bool(true),
  evidence: obj({
    scoringVersion: str("stress-v2.0"),
    metrics: obj({
      pressure: stressScoreLine, panic: stressScoreLine, recovery: stressScoreLine, clutch: stressScoreLine,
      focus: obj({ score: nil(int(88)), direction: str("HIGHER_IS_BETTER"), policy: str("focus-v1.0"), provisional: bool(true), evaluatedAt: nil(time()), reason: nil(str()), evidence: nil(map(any())), definition: str() })
    }),
    parameters: map(any()), behaviour: map(any()), context: map(any())
  }),
  limitations: arr(str())
});

export const operations: Operation[] = [
  get("/health", "System", "API and database health", obj({ status: str("ok"), database: str("ok") }), { errors: [503] }),
  get("/health/database", "System", "Database health", health, { errors: [503] }),
  get("/health/execution", "System", "Execution provider health", obj({ status: one("reachable", "disabled", "unconfigured", "unavailable") }), { description: "Reads the provider's public compiler list, cached for five minutes. Uses no execution quota.", errors: [503] }),
  get("/languages", "System", "Supported languages", arr(obj({ id: one(...LANGUAGE), rawRun: bool(), questionJudging: bool() }))),
  get("/config", "System", "Public platform configuration", obj({ features: obj({ googleLogin: bool(), codeExecution: bool(), ai: bool(false) }), interview: map(any()), limits: map(any()) })),
  get("/version", "System", "API version", obj({ api: str("v1"), version: str("1.0.0") })),
  get("/openapi.json", "System", "This specification as JSON", any(), { raw: "application/json" }),
  get("/openapi.yaml", "System", "This specification as YAML", any(), { raw: "application/yaml" }),
  get("/docs", "System", "Readable endpoint list", any(), { raw: "text/html" }),
  get("/email/unsubscribe", "Email", "Confirm unsubscribing from a reminder", any(), { raw: "text/html", query: { token: str("userId.streak.signature") }, description: "Opening the link changes nothing.", errors: [400] }),
  { method: "post", path: "/email/unsubscribe", tag: "Email", summary: "Switch one reminder off", data: any(), raw: "text/html", query: { token: str("userId.streak.signature") }, description: "No sign-in: the signed token from the email is the permission.", errors: [400] },

  get("/auth/csrf", "Authentication", "Issue a CSRF token", obj({ csrfToken: str("nonce.signature") }), { description: "Also sets the csrf_token cookie. Send the value in the x-csrf-token header on every POST, PATCH and DELETE." }),
  get("/auth/google", "Authentication", "Start Google sign-in", any(), { status: 302, raw: "text/html", errors: [503] }),
  get("/auth/google/callback", "Authentication", "Google sign-in callback", any(), { status: 302, raw: "text/html", query: { state: str(), code: str() }, description: "Sets the access_token and refresh_token cookies and redirects to the frontend.", errors: [400, 401] }),
  write("post", "/auth/refresh", "Authentication", "Rotate the refresh token", obj({ expiresIn: int(900) }), { auth: false, errors: [401, 403, 429, 503] }),
  write("post", "/auth/logout", "Authentication", "Sign out and revoke tokens", obj({ loggedOut: bool() }), { auth: false, errors: [403, 429] }),
  mine("/auth/me", "Authentication", "Current user", ref("User")),
  mine("/auth/users/me", "Authentication", "Current user (same as /auth/me)", ref("User")),
  mine("/auth/sessions", "Authentication", "Active sign-in sessions", arr(obj({ id: uuid(), familyId: str(), ipAddress: nil(str("203.0.113.5")), userAgent: nil(str("Mozilla/5.0")), createdAt: time(), expiresAt: time() }))),
  write("delete", "/auth/sessions/{sessionId}", "Authentication", "Revoke one session", obj({ revoked: bool() }), { errors: [404] }),
  write("post", "/auth/sessions/revoke-all", "Authentication", "Revoke every session", obj({ revokedAll: bool() })),
  write("patch", "/auth/users/{id}/role", "Authentication", "Change a user's role (ADMIN)", obj({ id: uuid(), role: str("ADMIN") }), { body: obj({ role: one("CANDIDATE", "ADMIN", "INSTITUTION", "EMPLOYER") }), errors: [400, 403, 404] }),
  mine("/auth/users/{id}", "Authentication", "A user's profile (own, or any for ADMIN)", ref("User"), { errors: [403, 404] }),

  mine("/users/me", "Users", "Profile", ref("User")),
  write("patch", "/users/me", "Users", "Update profile", ref("User"), { description: "Google sign-in replaces name and avatar with the Google profile on the next login.", body: obj({ "name?": str("Asha"), "bio?": nil(str("Backend developer")), "avatarUrl?": nil(str("https://example.com/a.png")) }), errors: [400] }),
  mine("/users/me/preferences", "Users", "Preferences", ref("Preferences"), { errors: [503] }),
  write("patch", "/users/me/preferences", "Users", "Update preferences", ref("Preferences"), { body: obj({ "language?": one(...LANGUAGE), "theme?": one("system", "light", "dark"), "editorFontSize?": int(14), "defaultDurationSec?": int(3600), "weeklyGoal?": int(5), "emailContestReminders?": bool(true), "emailStreakReminders?": bool(true), "emailAnnouncements?": bool(true) }), errors: [400, 503] }),
  mine("/users/me/statistics", "Users", "Account statistics", obj({ rating: int(1200), memberSince: time(), questionsAttempted: int(4), questionsSolved: int(3), officialSubmissions: int(6), accuracy: rate, interviews: map(int()), streak })),

  get("/questions", "Question bank", "List, search, filter and sort questions", arr(ref("Question")), { paginated: true, query: { ...questionFilters, status: one("solved", "attempted", "unsolved"), search: str("linked"), sort: one("default", "title", "rating", "difficulty"), order: one("asc", "desc"), ...pageParams }, errors: [400] }),
  get("/questions/topics", "Question bank", "Topic hierarchy", arr(obj({ slug: str(), name: str(), count: int(20), subtopics: arr(obj({ slug: str(), name: str(), count: int() })), patterns: arr(obj({ slug: str(), name: str(), count: int() })) }))),
  get("/questions/subtopics", "Question bank", "Subtopics", arr(obj({ slug: str(), name: str(), count: int(), topic: str("linked-list") })), { query: { topic: str("linked-list") } }),
  get("/questions/patterns", "Question bank", "Patterns", arr(obj({ slug: str(), name: str(), count: int(), topic: str("linked-list") })), { query: { topic: str("linked-list") } }),
  get("/questions/metadata", "Question bank", "Counts and filter values", obj({ total: int(20), difficulties: map(int()), rating: nil(obj({ min: int(800), max: int(1800) })), topics: arr(obj({ slug: str(), name: str(), count: int() })), subtopics: arr(obj({ slug: str(), name: str(), count: int(), topic: str() })), patterns: arr(obj({ slug: str(), name: str(), count: int(), topic: str() })), statuses: arr(str("solved")), unsupported: arr(str("tags")), companies: arr(str()), languages: arr(str("python")), sortFields: arr(str("title")) })),
  get("/questions/{slug}", "Question bank", "Question details", ref("QuestionDetail"), { errors: [404] }),
  mine("/questions/{slug}/statistics", "Question bank", "Submission counts for a question", obj({ slug: str(), submissions: int(10), verdicts: map(int()), acceptanceRate: rate, testCases: obj({ total: int(8), visible: int(2) }) }), { errors: [404] }),
  mine("/questions/{slug}/attempts", "Question bank", "Your submissions for a question", listOf("AnySubmission"), { query: pageParams }),

  write("post", "/execution/run", "Execution", "Run code without recording it", any("With questionSlug: verdict, counts and per-test results for the visible tests. Without it: the program's output."), { description: "Never stored, never counts towards anything.", body: obj({ ...source, "stdin?": str(""), "questionSlug?": str("reverse-linked-list") }), errors: [400, 404, 422, 429, 502, 503] }),
  mine("/execution/languages", "Execution", "Languages the provider offers", obj({ languages: arr(one(...LANGUAGE)) }), { errors: [502, 503] }),

  mine("/practice/next", "Practice", "Recommended next question", recommendation, { query: { ...questionFilters, limit: int(1) } }),
  write("post", "/practice/sessions", "Practice", "Start a practice session", ref("PracticeSession"), { status: 201, body: obj({ "topic?": str("linked-list"), "subtopic?": str(), "pattern?": str(), "company?": str(), "difficulty?": one(...DIFFICULTY) }), errors: [400, 503] }),
  mine("/practice/sessions", "Practice", "Practice history", listOf("PracticeSession"), { query: pageParams, errors: [503] }),
  mine("/practice/sessions/{id}", "Practice", "A practice session with its submissions", ref("PracticeSession"), { errors: [404, 503] }),
  write("post", "/practice/sessions/{id}/end", "Practice", "End a practice session", ref("PracticeSession"), { errors: [404, 503] }),
  write("post", "/practice/submissions", "Practice", "RUN or SUBMIT in practice", ref("PracticeSubmission"), { description: "RUN uses visible tests. SUBMIT uses all tests and reports counts only. Unrated. Send idempotencyKey (or an Idempotency-Key header) to make retries safe.", body: obj({ questionSlug: str("reverse-linked-list"), kind: one("RUN", "SUBMIT"), ...source, "sessionId?": uuid(), "idempotencyKey?": str("c1f0") }), errors: [400, 404, 409, 422, 429, 502, 503] }),
  mine("/practice/submissions", "Practice", "Practice submissions", listOf("PracticeSubmission"), { query: { ...pageParams, questionSlug: str(), sessionId: uuid(), kind: one("RUN", "SUBMIT") }, errors: [503] }),
  mine("/practice/submissions/{id}", "Practice", "Practice submission status and details", ref("PracticeSubmission"), { errors: [404, 503] }),
  mine("/practice/statistics", "Practice", "Practice statistics", obj({ runs: int(), officialSubmissions: int(), questionsAttempted: int(), questionsSolved: int(), accuracy: rate, streak })),

  write("post", "/interviews", "Interviews", "Create an interview", ref("Interview"), { status: 201, description: "ADAPTIVE aims at your rating and weak areas, COMPANY uses a company's stored questions, STRESS starts easiest with a shorter timer. Unseen questions come first.", body: obj({ mode: one(...MODE), "durationSec?": int(3600), "companySlug?": str("acme") }), errors: [400, 409, 422] }),
  mine("/interviews", "Interviews", "Interview history", listOf("Interview"), { query: { ...pageParams, mode: one(...MODE), status: one(...STATUS) }, errors: [400] }),
  mine("/interviews/{id}", "Interviews", "Interview details", ref("Interview"), { errors: [404] }),
  mine("/interviews/{id}/active-question", "Interviews", "The question being worked on", obj({ interviewId: uuid(), status: one("ACTIVE", "PAUSED"), remainingSec: nil(int(3000)), expiresAt: nil(time()), question: ref("InterviewQuestion") }), { errors: [404] }),
  ...(["start", "pause", "resume", "next", "complete", "abandon"] as const).map((action) =>
    write("post", `/interviews/{id}/${action}`, "Interviews", `${action[0]!.toUpperCase()}${action.slice(1)} ${action === "next" ? "question" : "interview"}`, ref("Interview"), { errors: [404, 409] })),
  mine("/interviews/{id}/summary", "Interviews", "Adaptive session summary", obj({ interviewId: uuid(), mode: one(...MODE), status: one(...STATUS), questions: arr(obj({ position: int(), question: nil(obj({ slug: str(), title: str(), difficulty: one(...DIFFICULTY) })), selection: obj({ policy: str("selection-v2"), ratingAtSelection: int(1400), candidateRating: nil(int(1200)), targetsWeakArea: nil(bool(false)), seenBefore: nil(bool(false)) }), status: one(...ITEM_STATUS), attempts: int(), timeSpentSec: int(), ratingDelta: nil(int(12)) })) }), { errors: [404] }),
  mine("/interviews/{id}/report", "Reports", "Report of a finished interview", ref("Report"), { errors: [404, 409] }),
  mine("/interviews/{id}/stress", "Reports", "Stress and time measures of a finished interview", obj({ interviewId: uuid(), mode: one(...MODE), status: one("COMPLETED", "EXPIRED"), policyVersion: one("stress-v1.1", "stress-v1.0"), pressureScore: measure, recoveryScore: measure, clutchScore: measure, panicScore: measure, timeManagement: obj({ score: nil(int(67)), numerator: int(2), denominator: int(3), definition: str(), "questionsAssigned?": int(5), "questionsReached?": int(3), "questionsWithSubmission?": int(2), "questionsUnanswered?": int(1), durationSec: nil(int(2700)), timeSpentSec: int(1200), timeUsedRatio: nil(num(0.44)), perQuestion: arr(obj({ position: int(), timeSpentSec: int(), attempts: int(), status: one(...ITEM_STATUS) })) }) }), { description: "Counts about submission timing. Not a psychological assessment or a cheating signal. Scores are null without evidence. policyVersion is the version the interview was created under: stress-v1.1 counts only reached questions in timeManagement (the questionsAssigned/Reached/WithSubmission/Unanswered fields appear only then); an interview from before it keeps stress-v1.0 and its original numbers.", errors: [404, 409] }),

  write("post", "/submissions", "Submissions", "RUN or SUBMIT in an interview", ref("Submission"), { description: "For the current question of an ACTIVE interview. SUBMIT is graded on all tests and rates the question once. Send idempotencyKey to make retries safe.", body: obj({ interviewQuestionId: uuid(), kind: one("RUN", "SUBMIT"), ...source, "idempotencyKey?": str("c1f0") }), errors: [400, 404, 409, 422, 429, 502, 503] }),
  mine("/submissions", "Submissions", "Your interview submissions", listOf("Submission"), { query: { ...pageParams, interviewId: uuid(), interviewQuestionId: uuid(), kind: one("RUN", "SUBMIT") }, errors: [400] }),
  mine("/submissions/{id}", "Submissions", "Submission status and details", ref("Submission"), { errors: [404] }),

  mine("/reports", "Reports", "Finished interviews and their reports", paged(obj({ interviewId: uuid(), mode: one(...MODE), status: one("COMPLETED", "EXPIRED"), createdAt: time(), completedAt: nil(time()), generated: bool(), totals: nil(map(int())), accuracy: rate, ratingDelta: nil(int(12)) })), { query: pageParams }),
  mine("/reports/{interviewId}", "Reports", "Report detail", ref("Report"), { errors: [404, 409] }),

  mine("/ratings/current", "Rating and mastery", "Current rating", obj({ rating: int(1200), policyVersion: str("rating-v1.0"), ratedQuestions: int(), highest: int(1215), lowest: int(1200), lastChange: nil(change) })),
  mine("/ratings/me", "Rating and mastery", "Profile rating, tier and recent changes", obj({ rating: int(1212), tier, league, peakLeague: league, startingRating: int(1200), minimumRating: int(400), maximumRating: int(3000), ratedQuestions: int(), highest: int(), lowest: int(), lastUpdatedAt: nil(time()), formulaVersion: str("rating-v1.0"), transitionVersion: str("elo-v1.0"), benchmarkVersion: str("benchmarks-none-v1"), recent: arr(change) }), { description: "The official deterministic rating. Tier bands: Beginner 400-999, Intermediate 1000-1399, Advanced 1400-1799, Expert 1800-2299, Elite 2300-3000." }),
  mine("/ratings/breakdown", "Rating and mastery", "Factor-level breakdown of a rating change", nil(obj({ historyId: uuid(), createdAt: time(), source: obj({ type: one("INTERVIEW_QUESTION", "PRACTICE_QUESTION", "CONTEST"), interviewId: nil(uuid()), question: nil(obj({ slug: str(), "title?": str(), "difficulty?": one(...DIFFICULTY) })) }), rating: obj({ before: int(), after: int(), delta: int(), tier }), performanceScore: nil(num(84.5)), formulaVersion: str("rating-v1.0"), transitionVersion: nil(str("elo-v1.0")), benchmarkVersion: nil(str("benchmarks-none-v1")), factors: nil(obj({ correctness: factor, difficulty: factor, timeEfficiency: factor, submissionEfficiency: factor, runtimeEfficiency: factor, memoryEfficiency: factor, debugging: factor })), unavailableFactors: arr(str("runtimeEfficiency")), notApplicableFactors: arr(str("debugging")), gradedSubmissions: nil(int(2)), bestAttempt: nil(obj({ passedTests: int(), totalTests: int(), verdict: str("ACCEPTED") })), transition: nil(map(any())), practice: nil(map(any())), contest: nil(map(any())), note: nil(str()) })), { query: { historyId: uuid() }, description: "Defaults to the latest change; data is null when nothing has been rated. Factors that cannot be scored (no benchmark, no evidence) are listed and their weight is redistributed over the rest.", errors: [400, 404] }),
  mine("/ratings/history", "Rating and mastery", "Rating changes, newest first", paged(change), { query: pageParams }),
  mine("/mastery", "Rating and mastery", "Mastery by topic, subtopic or pattern", obj({ level: one("topic", "subtopic", "pattern"), items: arr(obj({ slug: str(), name: str(), attempts: int(), solved: int(), score: num(80), updatedAt: time() })) }), { query: { level: one("topic", "subtopic", "pattern") } }),
  mine("/mastery/insights", "Rating and mastery", "Strengths, weaknesses and revision areas", obj({ criteria: obj({ strengthFrom: num(0.8), weaknessBelow: num(0.6), minimumQuestions: int(2) }), strengths: arr(map(any())), weaknesses: arr(map(any())), revision: arr(map(any())) })),
  mine("/analytics/dashboard", "Analytics", "Dashboard summary", obj({ rating: int(1200), ratingProgression: arr(obj({ createdAt: time(), rating: int(), delta: int() })), questionsAttempted: int(), questionsSolved: int(), officialSubmissions: int(), accuracy: rate, streak, topics: arr(group), difficulties: arr(group), interviews: obj({ total: int(), recent: arr(obj({ id: uuid(), mode: one(...MODE), status: one(...STATUS), createdAt: time(), completedAt: nil(time()) })) }), recentSubmissions: arr(map(any())), weakAreas: arr(group) })),
  mine("/analytics/topics", "Analytics", "Performance by topic, subtopic and pattern", obj({ topics: arr(group), subtopics: arr(group), patterns: arr(group) })),
  mine("/analytics/difficulty", "Analytics", "Difficulty distribution", arr(obj({ difficulty: one(...DIFFICULTY), available: int(), attempted: int(), solved: int(), submissions: int(), accepted: int() }))),
  mine("/analytics/progress", "Analytics", "Activity and rating by day", obj({ timezone: str("UTC"), days: arr(obj({ date: str("2026-01-15"), submissions: int(), accepted: int(), rating: nil(int(1212)) })) }), { query: { days: int(30) } }),
  mine("/recommendations", "Adaptive", "Recommended questions and focus areas", recommendation),

  get("/companies", "Company preparation", "Companies with stored questions", arr(obj({ slug: str("google"), name: str("Google"), questionCount: int() })), { description: "Built from the company-wise question lists imported into the database. A company appears once at least one of its questions is in the bank." }),
  get("/companies/{slug}", "Company preparation", "Company details and topic distribution", obj({ slug: str("acme"), name: str("Acme"), questionCount: int(), difficulties: map(int()), topics: arr(obj({ slug: str(), name: str(), count: int() })) }), { errors: [404] }),
  get("/companies/{slug}/questions", "Company preparation", "Company question collection", listOf("Question"), { query: pageParams, description: "Most often asked first. Each question also carries company (frequency and recency) for this company.", errors: [404] }),
  mine("/companies/{slug}/readiness", "Company preparation", "Readiness, overall and by topic", obj({ slug: str("acme"), definition: str(), total: int(10), attempted: int(4), solved: int(3), score: int(30), topics: arr(obj({ topic: str(), total: int(), attempted: int(), solved: int(), score: int() })) }), { errors: [404] }),
  mine("/companies/{slug}/history", "Company preparation", "Past company interviews", arr(obj({ interviewId: uuid(), status: one(...STATUS), createdAt: time(), questions: int(3), solved: int(1) }))),

  write("post", "/ai/explain", "AI assistance", "Explain an error or concept", obj({ kind: str("hint"), explanation: str(), deterministicVerdict: bool(false) }), { csrf: false, body: obj({ kind: one("compiler", "runtime", "wrong-answer", "complexity", "concept", "hint"), "context?": str(), "question?": str() }), errors: [400, 429, 502, 503] }),
  write("post", "/ai/review", "AI assistance", "Review code", obj({ review: str(), verdictSource: str("deterministic-execution-only") }), { csrf: false, body: obj({ ...source, "statement?": str() }), errors: [400, 429, 502, 503] })
];


const brief = obj({ slug: str("reverse-linked-list"), title: str("Reverse Linked List"), difficulty: one(...DIFFICULTY), rating: nil(int(1400)), topic: slugName });
const contestSummary = obj({ id: uuid(), slug: str("spring-open"), title: str("Spring Open"), description: str(), companySlug: nil(str("acme")), status: one("DRAFT", "PUBLISHED", "CANCELLED"), phase: one("upcoming", "active", "ended"), startsAt: time(), endsAt: time(), durationSec: int(5400), problemCount: int(3), "participants?": int(10) });
const attemptProps = { startedAt: time(), endsAt: time(), finishedAt: nil(time()), status: one("ACTIVE", "FINISHED", "EXPIRED"), remainingSec: int(3000) };
const focus = obj({ id: uuid(), status: one("ACTIVE", "COMPLETED", "ABANDONED"), plannedSec: int(1500), label: nil(str("Arrays")), questionSlug: nil(str()), startedAt: time(), endedAt: nil(time()), elapsedSec: int(600) });
const notification = obj({ id: uuid(), type: str("INTERVIEW_COMPLETED"), title: str("Interview completed"), body: str("Your report is ready."), data: any(), read: bool(false), readAt: nil(time()), createdAt: time() });
const model = obj({ version: str("skilldna-v1.0"), mastery: str(), confidence: str(), strengthFrom: num(0.8), weaknessBelow: num(0.6), minimumQuestions: int(2) });
const masteryItem = obj({ slug: str(), attempted: int(), solved: int(), mastery: int(75), confidence: num(0.57) });
const leveled = obj({ level: one("topic", "pattern"), slug: str(), attempted: int(), solved: int(), mastery: int(), confidence: num() });
const graph = { nodes: arr(map(any())), edges: arr(obj({ from: str("topic:linked-list"), to: str("pattern:two-pointers"), type: one("CONTAINS", "USES_PATTERN", "PRACTICED_BY") })), edgeTypesAvailable: arr(str("CONTAINS")) };
const avg = obj({ mean: nil(int(60)), sessions: int(2) });
const revisionItem = obj({ slug: str(), title: str(), revisions: int(), lastActivityAt: time(), dueAt: time(), overdueDays: int() });
const practiceSettings = obj({ "topic?": str(), "subtopic?": str(), "pattern?": str(), "company?": str(), "difficulty?": one(...DIFFICULTY), "sessionSize?": int(5) });
const pref = ref("Preferences");

operations.push(
  get("/health/live", "System", "Liveness", obj({ status: str("ok") }), { raw: "application/json", description: "Served at the server root, outside /api/v1. The body is {status:\"ok\"}." }),
  get("/health/ready", "System", "Readiness: API, database and execution", any(), { raw: "application/json", errors: [503], description: "Served at the server root, outside /api/v1, and not wrapped in {data}. The body is {status, api, database:{status,latencyMs}, execution:{status,provider,detail,verifiedAt}, checkedAt}; 503 when the database is down." }),

  write("delete", "/users/me/avatar", "Users", "Remove the avatar", ref("User"), { description: "Uploading an image is not available (no file storage). Set an https avatarUrl with PATCH /users/me." }),
  write("put", "/users/me/preferences", "Users", "Replace preferences", pref, { description: "Anything not sent returns to its default.", body: obj({ "language?": one(...LANGUAGE), "theme?": one("system", "light", "dark"), "editorFontSize?": int(14), "defaultDurationSec?": int(3600), "weeklyGoal?": int(5), "emailContestReminders?": bool(true), "emailStreakReminders?": bool(true), "emailAnnouncements?": bool(true) }), errors: [400, 503] }),
  mine("/users/me/bookmarks", "Users", "Bookmarked questions", paged(obj({ slug: str(), title: str(), difficulty: one(...DIFFICULTY), rating: nil(int()), topic: slugName, bookmarkedAt: time() })), { query: pageParams, errors: [503] }),
  mine("/users/me/companies", "Users", "Target companies", arr(obj({ slug: str("acme"), questionCount: int(), addedAt: time() })), { errors: [503] }),
  write("put", "/users/me/companies", "Users", "Replace target companies", obj({ companies: arr(str("acme")) }), { description: "Only companies with stored questions can be chosen.", body: obj({ companies: arr(str("acme")) }), errors: [400, 422, 503] }),
  mine("/users/me/export", "Users", "Download everything stored about you", map(any()), { description: "Excludes credentials, tokens and the sign-in subject. Limited to 5 requests per window.", errors: [429] }),
  write("delete", "/users/me/data", "Users", "Request deletion of your data", obj({ status: str("PENDING"), requestedAt: time(), note: str() }), { status: 202, description: "Records the request only. Nothing is deleted until an operator processes it.", errors: [503] }),
  mine("/users/me/activity", "Users", "Recent account activity", paged(obj({ at: time(), type: str("SUBMISSION"), title: str(), detail: nil(str("ACCEPTED")), ref: obj({ source: str("interview"), id: str() }) })), { query: pageParams }),
  mine("/activity", "Notifications", "Activity feed (same data as /users/me/activity)", paged(obj({ at: time(), type: str("SUBMISSION"), title: str(), detail: nil(str("ACCEPTED")), ref: obj({ source: str("interview"), id: str() }) })), { query: pageParams }),

  get("/questions/{slug}/similar", "Question bank", "Similar questions", obj({ basis: str(), items: arr(obj({ slug: str(), title: str(), difficulty: one(...DIFFICULTY), rating: nil(int()), topic: slugName, samePattern: bool() })) }), { errors: [404] }),
  write("post", "/questions/{slug}/bookmark", "Question bank", "Bookmark a question", obj({ slug: str(), bookmarked: bool() }), { status: 201, errors: [404, 503] }),
  write("delete", "/questions/{slug}/bookmark", "Question bank", "Remove a bookmark", obj({ slug: str(), bookmarked: bool(false) }), { errors: [503] }),

  // Voice interview: an AI interviewer that talks with a candidate about their resume and a target role, then watches live coding.
  mine("/voice-interviews/config", "Voice interview", "Availability, limits and the consent text", obj({
    enabled: bool(), levels: arr(one("junior", "mid", "senior")), stages: arr(one("INTRO", "RESUME", "ROLE", "CODING", "WRAPUP")),
    limits: obj({ resumeCharacters: int(20000), jobDescriptionCharacters: int(8000), answerCharacters: int(2000), sourceCodeCharacters: int(20000), dailySessions: int(3), maxTurns: int(30), resumePdfBytes: int(5242880), reactionMinIntervalSec: int(45) }),
    consentVersion: str("voice-consent-v1"), consentText: str()
  }), { description: "maxTurns is the most answers a candidate can give in one interview." }),
  mine("/voice-interviews/active", "Voice interview", "The interview in progress, if any", obj({ active: bool(), session: nil(obj({ id: uuid(), stage: one("INTRO", "RESUME", "ROLE", "CODING"), status: one("ACTIVE"), targetRole: str("Backend Engineer"), startedAt: time() })) })),
  write("post", "/voice-interviews/resume", "Voice interview", "Read the text of a PDF resume", obj({ text: str("Senior engineer at Acme"), pages: int(2), truncated: bool(false) }), {
    description: "The request body is the PDF itself with Content-Type: application/pdf. Nothing is stored: the file is read in memory and dropped.",
    errors: [400]
  }),
  write("post", "/voice-interviews", "Voice interview", "Start an interview", obj({ id: uuid(), stage: one("INTRO"), turn: obj({ position: int(1), text: str("Welcome. Please introduce yourself.") }), speak: bool() }), {
    status: 201, description: "Sends the resume text and job text to the AI provider, so consent must be true. 409 VOICE_SESSION_ACTIVE carries details.sessionId.",
    body: obj({ targetRole: str("Backend Engineer"), level: one("junior", "mid", "senior"), "jobDescription?": str(), resumeText: str("Four years of backend work"), consent: bool() }), errors: [400, 409, 429, 502, 503]
  }),
  mine("/voice-interviews/{id}", "Voice interview", "An interview and its transcript", obj({
    id: uuid(), status: one("ACTIVE", "FINISHED", "ABANDONED"), stage: one("INTRO", "RESUME", "ROLE", "CODING", "WRAPUP"), targetRole: str(), level: one("junior", "mid", "senior"),
    startedAt: time(), finishedAt: nil(time()), turns: arr(obj({ position: int(), speaker: one("AI", "CANDIDATE"), stage: one("INTRO", "RESUME", "ROLE", "CODING", "WRAPUP"), text: str(), at: time() })),
    question: nil(ref("Question")), readyToFinish: bool(false), resumeChars: int(4210)
  }), { description: "The resume text is never returned, only its length.", errors: [404] }),
  write("post", "/voice-interviews/{id}/turns", "Voice interview", "Send the candidate's answer", obj({
    turn: obj({ position: int(), text: str() }), stage: one("INTRO", "RESUME", "ROLE", "CODING"), stageChanged: bool(false), question: nil(ref("Question")), readyToFinish: bool(false), replayed: bool(false)
  }), {
    description: "Repeating a request with the same clientTurnId returns the original reply (replayed: true). A failed AI call leaves the conversation unchanged. question is set when the stage becomes CODING. The server decides every stage change.",
    body: obj({ clientTurnId: str("a-unique-id-per-answer"), text: str("We used a retry queue.") }), errors: [400, 404, 409, 502, 503]
  }),
  write("post", "/voice-interviews/{id}/turns/stream", "Voice interview", "Send the candidate's answer and hear the reply as it is written", obj({
    turn: obj({ position: int(), text: str() }), stage: one("INTRO", "RESUME", "ROLE", "CODING"), stageChanged: bool(false), question: nil(ref("Question")), readyToFinish: bool(false), replayed: bool(false)
  }), {
    description: "Same request and rules as POST /voice-interviews/{id}/turns, answered as server-sent events (Content-Type: text/event-stream): data lines of {type:'sentence', text} as each sentence is ready, then {type:'done', data} with the body shown here, or {type:'error', code, message}. Errors before the first event are ordinary JSON errors. The schema shown is the body of the done event.",
    body: obj({ clientTurnId: str("a-unique-id-per-answer"), text: str("We used a retry queue.") }), errors: [400, 404, 409, 502, 503]
  }),
  write("post", "/voice-interviews/{id}/code-events", "Voice interview", "Send live code to the interviewer", obj({ reaction: nil(str()) }), {
    description: "Coding stage only. The server keeps the latest code, decides whether to react, and reacts at most once per reactionMinIntervalSec. A null reaction means silence.",
    body: obj({ event: one("edit", "run", "stuck"), language: one("python", "javascript", "cpp", "java", "c"), sourceCode: str("def f():\n    pass") }), errors: [400, 404, 409]
  }),
  write("post", "/voice-interviews/{id}/speak", "Voice interview", "The interviewer's line as speech (audio/wav)", obj({ audio: str("audio/wav bytes") }), { description: "Only for the caller's own open interview. Send only the interviewer's own words, at most 500 characters; the candidate's text and audio are never sent. Answers with audio/wav, not JSON. 503 TTS_DISABLED when switched off, 502 TTS_FAILED when the speech service fails (the browser then uses its own voice).", body: obj({ text: str("Right, got it. What did you own in that project?") }), errors: [400, 404, 429, 502, 503] }),
  write("post", "/voice-interviews/{id}/finish", "Voice interview", "End the interview and get the report", obj({ report: ref("VoiceReport") }), {
    description: "Builds the report once; repeating returns the same one. The resume text, job text and code are deleted.", errors: [404, 409]
  }),
  mine("/voice-interviews/{id}/report", "Voice interview", "A finished interview's report", obj({ report: ref("VoiceReport") }), { errors: [404, 409] }),
  write("delete", "/voice-interviews/{id}", "Voice interview", "Delete an interview with its transcript and report", obj({ deleted: bool() }), { description: "Safe to repeat. Deleting does not return the day's session allowance." }),

  get("/topics", "Topics and knowledge graph", "All topics with their subtopics and patterns", arr(obj({ slug: str(), name: str(), count: int(), subtopics: arr(obj({ slug: str(), name: str(), count: int() })), patterns: arr(obj({ slug: str(), name: str(), count: int() })) }))),
  get("/topics/{slug}", "Topics and knowledge graph", "Topic details", obj({ slug: str(), name: str(), count: int(), subtopics: arr(obj({ slug: str(), name: str(), count: int() })), patterns: arr(obj({ slug: str(), name: str(), count: int() })), difficulties: map(int()) }), { errors: [404] }),
  get("/topics/{slug}/subtopics", "Topics and knowledge graph", "A topic's subtopics", arr(obj({ slug: str(), name: str(), count: int() })), { errors: [404] }),
  get("/topics/{slug}/questions", "Topics and knowledge graph", "Questions in a topic", paged(brief), { query: pageParams, errors: [404] }),
  get("/patterns", "Topics and knowledge graph", "All patterns", arr(obj({ slug: str(), name: str(), count: int(), topic: str() }))),
  get("/patterns/{slug}", "Topics and knowledge graph", "Pattern details", obj({ slug: str(), name: str(), topic: slugName, count: int(), difficulties: map(int()) }), { description: "Prerequisite and related patterns are not stored, so they are not offered.", errors: [404] }),
  get("/patterns/{slug}/questions", "Topics and knowledge graph", "Questions using a pattern", paged(brief), { query: pageParams, errors: [404] }),
  get("/knowledge-graph", "Topics and knowledge graph", "The stored taxonomy as nodes and edges", obj(graph), { description: "Edges are CONTAINS and USES_PATTERN, taken from each question's taxonomy. PREREQUISITE and RELATED_TO are not stored.", query: { questions: one("true", "false") } }),
  mine("/knowledge-graph/user", "Topics and knowledge graph", "The graph with your mastery", obj(graph), { description: "Adds mastery (attempted, solved, solveRate, confidence) to topic, subtopic and pattern nodes, practised/solved to questions, and PRACTICED_BY edges to the user node." }),
  mine("/knowledge-graph/path", "Topics and knowledge graph", "Recommended learning path", obj({ policy: str("path-v1.0"), order: str(), steps: arr(obj({ order: int(), status: one("weak", "new", "progressing"), pattern: obj({ id: str("pattern:two-pointers"), slug: str(), name: str() }), topic: str(), evidence: str(), remaining: int(), nextQuestions: arr(map(any())) })) })),
  get("/knowledge-graph/nodes/{id}", "Topics and knowledge graph", "Node details", map(any()), { description: "Ids look like topic:linked-list, pattern:two-pointers, question:two-sum.", errors: [404] }),
  get("/knowledge-graph/nodes/{id}/neighbors", "Topics and knowledge graph", "Connected nodes", obj({ node: map(any()), neighbors: arr(map(any())), edges: graph.edges }), { errors: [404] }),

  get("/contests", "Contests", "Published contests", paged(contestSummary), { query: { ...pageParams, phase: one("upcoming", "active", "ended"), company: str("acme") }, errors: [503] }),
  get("/contests/upcoming", "Contests", "Upcoming contests", paged(contestSummary), { query: pageParams, errors: [503] }),
  get("/contests/active", "Contests", "Contests running now", paged(contestSummary), { query: pageParams, errors: [503] }),
  get("/contests/{id}", "Contests", "Contest details (id or slug)", obj({ ...contestSummary.properties, policy: str("contest-v1.0") }), { errors: [404, 503] }),
  write("post", "/contests/from-company", "Contests", "Create a company contest from the company data (ADMIN)", obj({ ...contestSummary.properties, selection: arr(obj({ position: int(1), slug: str(), title: str(), difficulty: one("EASY", "MEDIUM", "HARD"), points: int(100), frequency: nil(int(75)), recency: str("LAST_6_MONTHS") })) }), {
    status: 201, description: "Picks problems from the questions the company asks most often, a mix of easy, medium and hard ordered easy to hard, never the same problem twice. A draft unless publish is true. selection shows what was chosen and why. With dryRun true nothing is written (not even an audit row) and the response is 200 with {dryRun, slugAvailable, contest, selection}.",
    body: obj({ companySlug: str("google"), "title?": str(), "slug?": str("google-2026-01-15"), startsAt: time(), endsAt: time(), durationSec: int(5400), "problemCount?": int(5), "publish?": bool(false), "dryRun?": bool(false) }), errors: [400, 401, 403, 404, 409, 422]
  }),
  write("post", "/contests", "Contests", "Create a draft contest (ADMIN)", contestSummary, { status: 201, body: obj({ slug: str("spring-open"), title: str(), "description?": str(), "companySlug?": str(), startsAt: time(), endsAt: time(), durationSec: int(5400), problems: arr(obj({ questionSlug: str("reverse-linked-list"), "points?": int(100) })) }), errors: [400, 403, 409, 422] }),
  write("post", "/contests/{id}/publish", "Contests", "Publish a draft (ADMIN)", contestSummary, { errors: [403, 404, 409] }),
  write("post", "/contests/{id}/register", "Contests", "Register", obj({ registered: bool() }), { status: 201, errors: [404, 409] }),
  write("delete", "/contests/{id}/register", "Contests", "Cancel registration (before it starts)", obj({ registered: bool(false) }), { errors: [404, 409] }),
  write("post", "/contests/{id}/start", "Contests", "Start your attempt", obj(attemptProps), { status: 201, description: "Your timer is durationSec, capped at the contest's end. Calling it again returns the same attempt with 200.", alsoOk: [200], errors: [404, 409] }),
  mine("/contests/{id}/attempt", "Contests", "Your attempt", obj({ ...attemptProps, submissions: int(), problems: arr(obj({ position: int(), points: int(), solved: bool(), wrongAttempts: int() })) }), { errors: [404] }),
  mine("/contests/{id}/problems", "Contests", "Contest problems", arr(obj({ position: int(), points: int(), question: ref("Question") })), { description: "Shown to participants who have started, or to anyone once the contest has ended.", errors: [403, 404] }),
  write("post", "/contests/{id}/submit", "Contests", "Submit a solution", obj({ id: uuid(), questionSlug: str(), language: one(...STORED_LANGUAGE), status: one("COMPLETED", "RUNNING", "FAILED"), verdict: nil(one(...VERDICT)), passedTests: nil(int()), totalTests: nil(int()), createdAt: time(), evaluatedAt: nil(time()) }), { description: "Graded on every test; only the verdict and counts are returned. Accepts idempotencyKey.", body: obj({ questionSlug: str(), ...source, "idempotencyKey?": str() }), errors: [400, 404, 409, 422, 429, 502, 503] }),
  write("post", "/contests/{id}/finish", "Contests", "Finish your attempt early", obj(attemptProps), { errors: [404] }),
  mine("/contests/{id}/leaderboard", "Contests", "Leaderboard", obj({ policy: str("contest-v1.0"), items: arr(obj({ rank: int(), name: str(), score: int(), solved: int(), penaltyMin: int(), lastAcceptedAtSec: nil(int()), league, userId: str(), isYou: bool() })), page: int(), limit: int(), total: int() }), { query: pageParams, errors: [404] }),
  mine("/contests/{id}/result", "Contests", "Your result", obj({ policy: str(), rank: int(), participants: int(), score: int(), solved: int(), penaltyMin: int(), problems: arr(obj({ position: int(), questionSlug: str(), points: int(), solved: bool(), wrongAttempts: int(), acceptedAtSec: nil(int()), penaltyMin: int() })), rating: obj({ status: one("RATED", "PENDING", "NOT_RATED"), ratingBefore: nil(int()), ratingAfter: nil(int()), delta: nil(int()), expectedRank: nil(num(3.2)) }), ratingImpact: str() }), { description: "Rating: RATED once the contest has been rated (a couple of minutes after it closes), PENDING until then, NOT_RATED when the contest was not ratable (fewer than two participants, or nobody solved a problem). The rating figures are null unless RATED.", errors: [404, 409] }),
  mine("/users/me/contests", "Contests", "Your contest history", paged(obj({ contest: contestSummary, registeredAt: time(), attempt: nil(obj(attemptProps)), result: nil(obj({ rank: int(), participants: int(), score: int(), solved: int() })) })), { query: pageParams, errors: [503] }),

  mine("/interviews/{id}/questions", "Interviews", "Question sequence", arr(ref("InterviewQuestion")), { description: "A question's content appears only once it has been reached.", errors: [404] }),
  mine("/interviews/{id}/questions/{questionId}", "Interviews", "One interview question", ref("InterviewQuestion"), { description: "403 QUESTION_NOT_REVEALED for a question not yet reached.", errors: [403, 404] }),
  write("post", "/interviews/{id}/questions/{questionId}/skip", "Interviews", "Skip the question being worked on", ref("Interview"), { description: "Sets the current question aside, still open, and moves on: the next pending question, or in a STRESS interview a new one for the stage the clock is in. Attempts and submissions are kept. Only for an ACTIVE interview and only for its current question. 409 NOT_CURRENT_QUESTION otherwise; in a STRESS interview 409 SKIP_LIMIT_REACHED once 3 questions are already set aside.", errors: [404, 409] }),
  write("post", "/interviews/{id}/questions/{questionId}/return", "Interviews", "Return to a skipped question", ref("Interview"), { description: "Reopens a skipped question that is still open and sets the current unsolved question aside in its place. A finished question cannot be returned to (409 QUESTION_NOT_RETURNABLE).", errors: [404, 409] }),
  write("put", "/interviews/{id}/questions/{questionId}/snapshot", "Interviews", "Save the latest editor contents", obj({ interviewQuestionId: uuid(), language: one(...STORED_LANGUAGE), revision: int(1), bytes: int(), updatedAt: time() }), {
    description: "Last write wins. Used to submit the candidate's code when the timer runs out. Accepted while the interview is ACTIVE or PAUSED and before its deadline, for an open question that has been reached; refused with 409 INTERVIEW_FINALIZED once it has ended.",
    body: obj({ language: one("c", "cpp", "java", "python", "javascript"), sourceCode: str("def solution(nums):\n    return nums") }), errors: [400, 404, 409, 503]
  }),
  write("post", "/interviews/{id}/monitoring/acknowledge", "Stress", "Acknowledge the focus-monitoring disclosure", obj({ acknowledged: bool(true), disclosureVersion: str("monitoring-disclosure-v1.0"), acknowledgedAt: time() }), {
    description: "STRESS interviews only, before they start. The disclosure text is in GET /stress/config (monitoring.disclosure); send its version. Idempotent. Starting a STRESS interview without it answers 409 MONITORING_ACKNOWLEDGEMENT_REQUIRED.",
    body: obj({ disclosureVersion: str("monitoring-disclosure-v1.0"), acknowledged: bool(true) }), errors: [400, 404, 409]
  }),
  write("post", "/interviews/{id}/behavior-events", "Stress", "Report a batch of browser focus events", obj({
    accepted: int(2), duplicates: int(0), totalStored: int(2),
    warnings: arr(obj({ type: one("TAB_HIDDEN", "FULLSCREEN_EXIT"), atCount: int(1), level: one("INITIAL", "REPEATED", "SERIOUS", "IMMEDIATE", "INCREASING"), severity: int(1), message: str() }))
  }), {
    description: "STRESS interviews that were acknowledged, while running. At most 50 events and 16 KB per batch; all or nothing. An event whose sequenceNumber is already stored is ignored, so a retry is safe. `warnings` are the ones this batch crossed: tab switches at the 1st, 3rd and 5th, fullscreen exits at the 1st, 2nd to 4th and 5th; the session never ends because of them. Scores sent by the client are rejected. After the interview ends only CLIENT_RECONNECTED and TECHNICAL_INTERRUPTION are accepted, for 5 minutes (409 INTERVIEW_FINALIZED otherwise).",
    body: obj({ events: arr(obj({ sequenceNumber: int(1), eventType: one("TAB_HIDDEN", "TAB_VISIBLE", "WINDOW_BLUR", "WINDOW_FOCUS", "FULLSCREEN_EXIT", "FULLSCREEN_ENTER", "CLIENT_RECONNECTED", "TECHNICAL_INTERRUPTION"), occurredAt: time(), "durationMs?": int(1500), "metadata?": obj({ "reason?": str(), "code?": str() }) })) }),
    errors: [400, 404, 409, 413, 429, 503]
  }),
  mine("/interviews/{id}/behavior-events", "Stress", "Your reported focus events", paged(obj({ sequenceNumber: int(), eventType: one("TAB_HIDDEN", "TAB_VISIBLE", "WINDOW_BLUR", "WINDOW_FOCUS", "FULLSCREEN_EXIT", "FULLSCREEN_ENTER", "CLIENT_RECONNECTED", "TECHNICAL_INTERRUPTION"), occurredAt: time(), receivedAt: time(), durationMs: nil(int()), metadata: nil(map(any())) })), { query: pageParams, errors: [400, 404, 409, 503] }),
  mine("/interviews/{id}/behavior-summary", "Stress", "Focus events, warnings and Focus Score", obj({
    interviewId: uuid(), status: one(...STATUS), monitored: bool(true), disclosure: nil(obj({ version: str(), acknowledgedAt: time() })),
    counts: map(int()), warnings: arr(obj({ type: one("TAB_HIDDEN", "FULLSCREEN_EXIT"), atCount: int(1), level: one("INITIAL", "REPEATED", "SERIOUS", "IMMEDIATE", "INCREASING"), severity: int(1), message: str() })),
    events: obj({ total: int(), first: nil(time()), last: nil(time()) }),
    focus: obj({ policy: str("focus-v1.0"), provisional: bool(true), score: nil(int(88)), evaluatedAt: nil(time()), reason: nil(str()), evidence: nil(map(any())), notes: arr(str()) })
  }), { description: "The Focus Score is computed from the stored events when it is read (never stored, never taken from the client) and is provisional. It is a count of browser events, not evidence of cheating, and does not affect the rating. null for an interview that was not monitored.", errors: [404, 409, 503] }),
  mine("/interviews/{id}/ai-evaluation", "AI", "AI evaluation of a finished interview", aiEvaluation, {
    description: "Available once the interview has finished and its final code was judged (409 REPORT_NOT_AVAILABLE before). The first request creates the job (one per interview, so repeated calls are free) and later requests read it. Poll until status is COMPLETED or FAILED. The AI reviews the deterministic evidence; it cannot change a verdict, a test result or a rating, and a failure never affects the report. Limited per user and per day (429 AI_DAILY_LIMIT, AI_CAPACITY_REACHED); 503 AI_DISABLED when no provider is configured.",
    errors: [404, 409, 429, 503]
  }),
  write("post", "/interviews/{id}/ai-evaluation/retry", "AI", "Retry a failed AI evaluation", aiEvaluation, {
    description: "Only while status is FAILED and the failure is not permanent. Allowed a few times per evaluation (409 RETRY_LIMIT_REACHED) and counted against the daily limit.",
    errors: [404, 409, 429, 503]
  }),
  mine("/questions/{slug}/ai-analysis", "AI", "Your latest practice analysis for a question", aiEvaluation, { description: "404 ANALYSIS_NOT_FOUND until one has been requested for your latest graded submission.", errors: [404] }),
  write("post", "/questions/{slug}/ai-analysis", "AI", "Request a short analysis of your latest practice submission", aiEvaluation, {
    description: "Analyses your latest graded submission to the question, once (repeat requests return the same job). 409 NO_SUBMISSION without one. Same limits and errors as the interview evaluation.",
    errors: [404, 409, 429, 503]
  }),
  mine("/leaderboard", "Leaderboard", "The public ranking", obj({ items: arr(obj({ userId: str(), rank: int(1), name: str("Ada L"), rating: int(1500), tier: str("Expert"), league, isYou: bool() })), page: int(), limit: int(), total: int(), minimumRatedActivities: int(), ranking: str() }), {
    description: "Signed-in users only. Lists active users who have not hidden themselves, who have at least the minimum rated activities, by rating, highest first; equal ratings share a rank (1, 2, 2, 4). Each entry shows only rank, name, rating and tier: the name is the user's chosen leaderboard name or an anonymous Candidate-xxxxxx code, never the sign-in name. Limit at most 50. 503 FEATURE_UNAVAILABLE before the table exists.",
    errors: [400, 503]
  }),
  mine("/leaderboard/users/{id}", "Leaderboard", "The public profile of someone on the leaderboard", obj({ userId: str(), name: str(), rank: int(), outOf: int(), rating: int(), tier: str(), league, peakLeague: league, peakRating: int(), memberSince: nil(time()), bio: nil(str()), solved: int(), hardSolved: int(), badgesEarned: int(), badgesTotal: int(), badges: arr(any()), activity: any(), recentSolved: arr(obj({ slug: str(), title: str(), difficulty: nil(str()), solvedAt: time() })), isYou: bool() }), {
    query: { tz: int(0) },
    description: "Signed-in users only. Only people listed on the leaderboard have a profile: anyone hidden, inactive or with too few rated activities is 404, so nobody can look for them. Shows the name, rank, rating, league, counts, earned badges, a year of daily activity (same shape as /analytics/activity, in the viewer's `tz` minutes east of UTC) and the last 15 questions they solved, never an email, picture or submitted code.", errors: [400, 404, 503]
  }),
  mine("/leaderboard/me", "Leaderboard", "Your place on the leaderboard", obj({ rank: nil(int(2)), outOf: nil(int(10)), rating: int(), tier, league, shownAs: str(), visible: bool(), eligible: bool(), notListedBecause: nil(str()), ratedActivities: int(), minimumRatedActivities: int() }), {
    description: "rank is null unless you are listed; notListedBecause then says why (you hid yourself, inactive account, or too few rated activities).", errors: [503]
  }),
  mine("/users/me/leaderboard-preference", "Leaderboard", "Your leaderboard visibility and name", leaderboardPreference, { description: "Everyone is listed by default under an anonymous code until they choose a name, and can hide themselves at any time.", errors: [503] }),
  write("patch", "/users/me/leaderboard-preference", "Leaderboard", "Hide or show yourself, or choose your leaderboard name", leaderboardPreference, {
    description: "Send visible, leaderboardName or both; unknown fields are refused. A name is 3 to 24 characters (letters, digits, spaces, dots, underscores, hyphens), unique ignoring case and separators, and cannot look like staff, an anonymous code or a web address. null clears it. Turning visibility off removes you at once.",
    errors: [400, 409, 503]
  }),
  mine("/admin/stress/config", "Admin", "Effective Stress settings (read-only)", map(any()), { description: "Administrators only (403 otherwise). Settings are environment variables and versioned constants; nothing here changes them.", errors: [403] }),
  mine("/admin/ai/config", "Admin", "Effective AI settings and usage (read-only)", map(any()), { description: "Administrators only. Shows whether a key is configured and the provider host, never the key or full address.", errors: [403] }),
  mine("/admin/evaluations/{id}", "Admin", "Inspect an AI evaluation's metadata", adminEvaluation, { description: "Administrators only. Bookkeeping only: never the candidate's code or the AI's text.", errors: [403, 404] }),
  write("post", "/admin/evaluations/{id}/retry", "Admin", "Retry a failed AI evaluation", adminEvaluation, { description: "Administrators only. FAILED evaluations only; does not spend the user's daily budget or retry allowance. The action is written to the server log with the administrator's id.", errors: [403, 404, 409, 503] }),
  // Administration core: runtime switches, the audit trail, users.
  mine("/admin/settings", "Admin", "Runtime switches and where each value comes from", arr(obj({ key: str("contests_enabled"), description: str(), value: bool(true), source: one("override", "environment"), updatedAt: nil(time()), updatedBy: nil(uuid()) })), { description: "Administrators only. `source` says whether the value is an administrator's override or the environment default.", errors: [403] }),
  write("put", "/admin/settings/{key}", "Admin", "Change a runtime switch", obj({ key: str("contests_enabled"), value: bool(false), source: str("override") }), { description: "Administrators only. Writes exactly one audit record in the same transaction.", body: obj({ value: bool(false), "reason?": str("Maintenance window") }), errors: [400, 403, 404] }),
  mine("/admin/audit", "Admin", "Search the audit trail", paged(obj({ id: uuid(), actorId: nil(uuid()), actorLabel: str("admin@example.com"), action: str("user.role.change"), targetType: str("user"), targetId: nil(str()), summary: str(), before: nil(any()), after: nil(any()), reason: nil(str()), createdAt: time() })), { description: "Administrators only. Append-only. Filters: actor, action (prefix), targetType, targetId, from, to.", query: { ...pageParams, actor: uuid(), action: str("user."), targetType: str("user"), targetId: str(), from: time(), to: time() }, errors: [400, 403] }),
  get("/admin/audit/export", "Admin", "Export the audit trail as CSV", any(), { auth: true, raw: "text/csv", description: "Administrators only. Up to 5,000 rows, newest first; cells that could run as spreadsheet formulas are neutralised.", query: { actor: uuid(), action: str("user."), targetType: str("user"), from: time(), to: time() }, errors: [400, 403] }),
  mine("/admin/users", "Admin", "Search users", paged(obj({ id: uuid(), email: nil(str()), displayName: nil(str()), role: one("CANDIDATE", "ADMIN", "INSTITUTION", "EMPLOYER"), status: str("ACTIVE"), rating: nil(int()), createdAt: time(), lastLoginAt: nil(time()) })), { description: "Administrators only. Never returns credentials, tokens or resume text.", query: { ...pageParams, search: str("jane"), role: one("CANDIDATE", "ADMIN", "INSTITUTION", "EMPLOYER"), status: str("ACTIVE"), sort: one("createdAt", "lastLoginAt", "rating") }, errors: [400, 403] }),
  mine("/admin/users/{id}", "Admin", "Inspect one user", any(), { description: "Administrators only. Counts, active session count, recent submissions and the administrative history for this user. No tokens or secrets.", errors: [403, 404] }),
  write("patch", "/admin/users/{id}/role", "Admin", "Change a user's role", any(), { description: "Administrators only. You cannot change your own role, and the last active administrator cannot be demoted (409 LAST_ADMIN). A reason is required.", body: obj({ role: one("CANDIDATE", "ADMIN", "INSTITUTION", "EMPLOYER"), reason: str("Promoted to help moderate contests") }), errors: [400, 403, 404, 409] }),
  write("post", "/admin/users/{id}/suspend", "Admin", "Suspend a user", any(), { description: "Administrators only. Revokes the user's sessions. You cannot suspend yourself or the last active administrator. A reason is required.", body: obj({ reason: str("Repeated abuse of the code runner") }), errors: [400, 403, 404, 409] }),
  write("post", "/admin/users/{id}/restore", "Admin", "Restore a suspended user", any(), { description: "Administrators only. A reason is required.", body: obj({ reason: str("Appeal accepted") }), errors: [400, 403, 404, 409] }),

  // Site analytics.
  write("post", "/telemetry/events", "Site analytics", "Send analytics events", any(), {
    auth: false, csrf: false, status: 204, raw: "text/plain",
    description: "Public, with its own rate limit. At most 20 events and 8 KB per request, in a fixed schema (pageview, pageleave, app_open, app_close, feature, vital, error, api). `text/plain` bodies are accepted for navigator.sendBeacon. No IP address, query string, search text, form content, source code or interview answer is stored; Do Not Track and Global Privacy Control drop the visitor and session identifiers. Always answers 204 for a well-formed request, whether or not it was kept.",
    body: obj({ "visitorId?": uuid(), "sessionId?": uuid(), events: arr(obj({ type: one("pageview", "pageleave", "app_open", "app_close", "feature", "vital", "error", "api"), "route?": str("/problems/two-sum"), "app?": str("code-studio"), "name?": str("signup"), "durationMs?": int(1200), "metric?": one("LCP", "INP", "CLS", "FCP", "TTFB"), "value?": num(1800), "message?": str() })) }), errors: [413, 429]
  }),
  // Contest manager.
  mine("/admin/contests", "Admin", "List contests of every status", any(), { description: "Administrators only. Drafts and cancelled contests included, with registration and attempt counts.", query: { ...pageParams, status: one("DRAFT", "PUBLISHED", "CANCELLED"), phase: one("upcoming", "active", "ended"), search: str() }, errors: [400, 403] }),
  mine("/admin/contests/{id}", "Admin", "One contest with its problems and counts", any(), { description: "Administrators only. Each problem shows its question's title, difficulty and publication status.", errors: [403, 404] }),
  mine("/admin/contests/{id}/registrations", "Admin", "Registrations", any(), { description: "Administrators only.", query: pageParams, errors: [403, 404] }),
  mine("/admin/contests/{id}/leaderboard", "Admin", "Full leaderboard including disqualified entrants", any(), { description: "Administrators only. Disqualified entrants are listed with rank null and their reason. Never any source code.", query: pageParams, errors: [403, 404] }),
  mine("/admin/contests/{id}/flags", "Admin", "Abuse signals", any(), { description: "Administrators only. Identical code from different people and bursts of submissions. Signals for review, not findings; source code is never returned.", errors: [403, 404] }),
  write("patch", "/admin/contests/{id}", "Admin", "Edit a draft contest", any(), { description: "Administrators only. Drafts only (409 CONTEST_NOT_DRAFT otherwise). Audited.", body: obj({ "title?": str(), "description?": str(), "slug?": str(), "companySlug?": nil(str()), "startsAt?": time(), "endsAt?": time(), "durationSec?": int(5400) }), errors: [400, 403, 404, 409, 422] }),
  write("put", "/admin/contests/{id}/problems", "Admin", "Replace and order a draft's problems", any(), { description: "Administrators only. The order of the list is the order of the contest. Drafts only. Audited.", body: obj({ problems: arr(obj({ questionSlug: str("reverse-linked-list"), "points?": int(100) })) }), errors: [400, 403, 404, 409, 422] }),
  write("delete", "/admin/contests/{id}", "Admin", "Delete a draft contest", obj({ deleted: bool(true) }), { description: "Administrators only. The only hard delete in the system, and only for drafts. A reason is required and the deleted contest is recorded in the audit trail.", body: obj({ reason: str("Created by mistake") }), errors: [400, 403, 404, 409] }),
  write("post", "/admin/contests/{id}/publish", "Admin", "Publish a draft contest", any(), { description: "Administrators only. Checks the window and that every question is still published with tests. Audited.", errors: [403, 404, 409, 422] }),
  write("post", "/admin/contests/{id}/cancel", "Admin", "Cancel a published contest", obj({ cancelled: bool(true), notified: int(2) }), { description: "Administrators only. A reason is required. Everyone registered or who started is notified in the same transaction as the cancellation. A contest that has ended cannot be cancelled.", body: obj({ reason: str("Judge outage during the window") }), errors: [400, 403, 404, 409] }),
  write("post", "/admin/contests/{id}/disqualify", "Admin", "Disqualify a participant", obj({ disqualified: bool(true) }), { status: 201, description: "Administrators only. A reason is required; the person is removed from standings and results and notified.", body: obj({ userId: uuid(), reason: str("Copied another entrant's code") }), errors: [400, 403, 404, 409] }),
  write("post", "/admin/contests/{id}/reinstate", "Admin", "Reinstate a disqualified participant", obj({ disqualified: bool(false) }), { description: "Administrators only. A reason is required.", body: obj({ userId: uuid(), reason: str("Reviewed on appeal") }), errors: [400, 403, 404] }),

  // Question and company manager.
  mine("/admin/questions", "Admin", "Search questions of every status", any(), { description: "Administrators only. Each item says whether the reference solution has been validated: never, passed, failed or stale (the question changed since).", query: { ...pageParams, search: str(), status: one("DRAFT", "PUBLISHED", "ARCHIVED"), difficulty: one("EASY", "MEDIUM", "HARD"), topic: str("linked-list"), company: str("google") }, errors: [400, 403] }),
  mine("/admin/questions/{slug}", "Admin", "One question with every test and the reference solution", any(), { description: "Administrators only, and the only route that returns hidden tests and the reference solution. Also lists live or upcoming contests that use it.", errors: [403, 404] }),
  write("patch", "/admin/questions/{slug}", "Admin", "Edit a question's text and metadata", any(), { description: "Administrators only. A fixed list of fields; status, slug, tests and the solution have their own routes. Audited.", body: obj({ "title?": str(), "statement?": str(), "constraints?": arr(str()), "difficulty?": one(...DIFFICULTY), "rating?": int(1200), "rarity?": one("COMMON", "UNCOMMON", "RARE"), "expectedTimeComplexity?": str("O(n)"), "expectedSpaceComplexity?": str("O(1)"), "interviewerIntent?": str(), "concepts?": arr(str()), "commonMistakes?": arr(str()), "edgeCaseConcepts?": arr(str()) }), errors: [400, 403, 404] }),
  write("put", "/admin/questions/{slug}/tests", "Admin", "Replace a question's tests", any(), { description: "Administrators only. Refused with 409 QUESTION_IN_USE while a published contest that has not ended uses the question. The audit record keeps counts, never test contents. The question must be validated again before it can be published.", body: obj({ tests: arr(obj({ args: arr(any()), expected: any(), "isHidden?": bool(true), "category?": one("NORMAL", "EDGE", "BOUNDARY", "CORNER", "STRESS", "RANDOM") })), reason: str("Added boundary cases") }), errors: [400, 403, 404, 409] }),
  write("post", "/admin/questions/{slug}/tests", "Admin", "Add one test", any(), { status: 201, description: "Administrators only. input is the list of the function's arguments. Refused while a live or upcoming contest uses the question. Audited without the test's contents.", body: obj({ "hidden?": bool(true), input: arr(any()), expected: any(), "reason?": str() }), errors: [400, 403, 404, 409, 422] }),
  write("patch", "/admin/questions/{slug}/tests/{id}", "Admin", "Change one test or its visibility", any(), { description: "Administrators only. Same protection as adding a test.", body: obj({ "hidden?": bool(false), "input?": arr(any()), "expected?": any(), "reason?": str() }), errors: [400, 403, 404, 409] }),
  mine("/admin/companies/{slug}/questions", "Admin", "A company's questions, most often asked first", any(), { description: "Administrators only. A plain list with frequency and recency.", errors: [403, 404] }),
  write("put", "/admin/questions/{slug}/reference", "Admin", "Replace the reference solution", any(), { description: "Administrators only. Solutions by language. The audit record keeps the languages, never the code.", body: obj({ solutions: map(str("def solve(values):\n    return values")), reason: str("Fixed an off-by-one") }), errors: [400, 403, 404] }),
  write("post", "/admin/questions/{slug}/validate", "Admin", "Run the reference solution against every test", any(), { description: "Administrators only. Judges each language of the reference solution against all tests, hidden ones included, with the real judge. Nothing is recorded if the code runner fails (502).", errors: [403, 404, 422, 502, 503] }),
  write("post", "/admin/questions/{slug}/publish", "Admin", "Publish a question", any(), { description: "Administrators only. Needs a passing, current validation (409 VALIDATION_REQUIRED, with details.validation saying never, stale or failed).", errors: [403, 404, 409] }),
  write("post", "/admin/questions/{slug}/unpublish", "Admin", "Return a question to draft", any(), { description: "Administrators only. A reason is required. Refused while a live or upcoming contest uses it.", body: obj({ reason: str("Statement has an error") }), errors: [400, 403, 404, 409] }),
  write("post", "/admin/questions/{slug}/archive", "Admin", "Archive a question", any(), { description: "Administrators only. A reason is required. Refused while a live or upcoming contest uses it.", body: obj({ reason: str("Retired") }), errors: [400, 403, 404, 409] }),
  mine("/admin/companies", "Admin", "Search companies", any(), { description: "Administrators only.", query: { ...pageParams, search: str("goo") }, errors: [400, 403] }),
  mine("/admin/companies/{slug}", "Admin", "One company with its questions", any(), { description: "Administrators only. Up to 200 questions, most often asked first.", errors: [403, 404] }),
  write("patch", "/admin/companies/{slug}", "Admin", "Rename a company", obj({ slug: str("google"), name: str("Google") }), { description: "Administrators only. Changes the display name only; the slug stays. A later company import does not overwrite it.", body: obj({ name: str("Google"), "reason?": str() }), errors: [400, 403, 404, 409] }),
  mine("/admin/imports", "Admin", "Import history", any(), { description: "Administrators only. One row per company or question import run from the command line.", query: { ...pageParams, kind: one("companies", "questions") }, errors: [400, 403] }),

  // Operations.
  mine("/admin/ai/usage", "Admin", "AI and voice usage", any(), { description: "Administrators only. Calls, failures, timing and tokens by feature, failure codes, a daily series and voice session counts. Counts and timings only: prompts and answers are never stored.", query: { range: one("24h", "7d", "30d", "90d") }, errors: [400, 403] }),
  mine("/admin/failures", "Admin", "Failed AI evaluations", any(), { description: "Administrators only. Newest first, with failure codes counted. Retry one with POST /admin/evaluations/{id}/retry. Never includes results.", query: { ...pageParams, code: str("PROVIDER_TIMEOUT") }, errors: [400, 403] }),
  write("post", "/admin/announcements", "Admin", "Count or send an in-app announcement", obj({ recipients: int(120), "id?": uuid() }), { status: 201, description: "Administrators only. With dryRun true it only counts and answers 200 {recipients}. Sending must repeat that number as expectedRecipients (409 RECIPIENT_COUNT_CHANGED otherwise). Audience: everyone, a company (people who follow it) or a contest (its registrants); only active users. Everyone is notified, and the announcement and its audit record are written, in one transaction.", body: obj({ title: str("Scheduled maintenance"), body: str("The site will be read-only for ten minutes tonight."), audience: obj({ kind: one("everyone", "users", "company", "contest"), "userIds?": arr(uuid()), "companySlug?": str("google"), "contestId?": uuid() }), "dryRun?": bool(true), "expectedRecipients?": int(120) }), errors: [400, 403, 409, 422] }),
  mine("/admin/email", "Admin", "Email setup, today's allowance and past sends", obj({ configured: bool(true), dailyLimit: int(300), remaining: int(290), history: arr(obj({ id: uuid(), createdAt: time(), subject: str("New problems"), recipients: int(10), delivered: int(10) })) }), { description: "Administrators only.", errors: [403] }),
  write("post", "/admin/email", "Admin", "Count, test or send an email to users", obj({ recipients: int(10), "remaining?": int(290) }), { status: 202, description: "Administrators only. dryRun only counts (200). test sends one copy to the administrator (200). Otherwise expectedRecipients must match the count, and sending continues after the 202. Users who unsubscribed are left out.", body: obj({ id: uuid(), subject: str("New problems"), message: str("We added twenty tree problems."), audience: obj({ kind: one("everyone", "users", "company", "contest"), "userIds?": arr(uuid()), "companySlug?": str("google"), "contestId?": uuid() }), "test?": bool(false), "dryRun?": bool(true), "expectedRecipients?": int(10) }), errors: [400, 403, 409, 422, 502, 503] }),
  mine("/tracks", "Learning modes", "Modes open to you, with rating and progress", arr(obj({ slug: str("aptitude"), name: str("Aptitude"), enabled: bool(true), rating: int(1200), total: int(100), attempted: int(10), correct: int(7) }))),
  mine("/tracks/{track}", "Learning modes", "Topics of a mode with progress", any(), { errors: [404] }),
  mine("/tracks/{track}/skills/{skill}", "Learning modes", "A topic: resources and questions, without answers", any(), { errors: [404] }),
  write("post", "/items/{id}/attempts", "Learning modes", "Check one answer", obj({ correct: bool(true), answer: any("Option numbers from 0, or the number"), explanation: str(), ratingDelta: nil(int(12)), rating: int(1212) }), { description: "Only the first answer to a question changes the rating. Refused while the question is in your running test.", body: obj({ response: any("Option numbers from 0, or a number as text"), idempotencyKey: uuid(), "timeSpentSec?": int(30) }), errors: [400, 404, 409] }),
  mine("/tracks/{track}/papers", "Learning modes", "Mock tests and company papers", any(), { errors: [404] }),
  write("post", "/papers/{id}/sessions", "Learning modes", "Start a timed test", any("The current section, without answers"), { status: 201, errors: [404, 409, 422] }),
  mine("/paper-sessions/{id}", "Learning modes", "A test in progress: current section and time left", any(), { errors: [404] }),
  write("put", "/paper-sessions/{id}/answers/{itemId}", "Learning modes", "Save an answer", obj({ saved: bool(true) }), { body: obj({ response: any("Option numbers, a number as text, or null to clear"), marked: bool(false) }), errors: [400, 404, 409] }),
  write("post", "/paper-sessions/{id}/next-section", "Learning modes", "Close the current section", any(), { body: obj({ section: int(0) }), errors: [400, 404] }),
  write("post", "/paper-sessions/{id}/submit", "Learning modes", "Finish a test", any(), { errors: [404] }),
  mine("/paper-sessions/{id}/result", "Learning modes", "Score and review, after submitting", any(), { errors: [404, 409] }),
  mine("/admin/content", "Admin", "Content counts for each mode", any(), { description: "Administrators only.", errors: [403] }),
  mine("/admin/content/{track}/items", "Admin", "Questions of a mode, with answers", any(), { description: "Administrators only.", errors: [403, 404] }),
  write("post", "/admin/content/{track}/import", "Admin", "Check or import content files", any("Counts and row errors"), { description: "Administrators only. With apply false it only checks. Nothing is written if any row is wrong.", body: obj({ "questions?": str("id,section,skill,..."), "passages?": str(), "resources?": str(), "papers?": str(), apply: bool(false) }), errors: [400, 403, 404] }),
  write("post", "/admin/content/{track}/publish", "Admin", "Publish every draft in a mode", obj({ questions: int(10), papers: int(1) }), { description: "Administrators only.", errors: [403, 404] }),
  write("put", "/admin/content/items/{id}", "Admin", "Publish, unpublish or archive one question", obj({ id: uuid(), status: str("ARCHIVED") }), { description: "Administrators only.", body: obj({ status: one("DRAFT", "PUBLISHED", "ARCHIVED") }), errors: [400, 403, 404] }),
  write("put", "/admin/content/{track}", "Admin", "Open or close a mode", obj({ slug: str("aptitude"), enabled: bool(true) }), { description: "Administrators only.", body: obj({ enabled: bool(true) }), errors: [400, 403, 404] }),
  mine("/admin/announcements", "Admin", "Past announcements", any(), { description: "Administrators only.", query: pageParams, errors: [403] }),

  mine("/admin/site/overview", "Admin", "Visitors, sessions and views with the previous period", any(), { description: "Administrators only. Ranges up to 30 days are exact (raw events); longer ones read daily rollups and say `source: rollup`.", query: { range: str("7d or 2026-01-01..2026-01-31") }, errors: [400, 403] }),
  mine("/admin/site/timeseries", "Admin", "A metric over time", any(), { description: "Administrators only. `errors` and `signups` are limited to the 30 days of raw events (400 RANGE_TOO_LONG beyond).", query: { range: str("7d or 2026-01-01..2026-01-31"), metric: one("visitors", "pageViews", "sessions", "signups", "submissions", "interviews", "errors"), interval: one("hour", "day") }, errors: [400, 403] }),
  mine("/admin/site/pages", "Admin", "Top pages", any(), { description: "Administrators only.", query: { range: str("7d or 2026-01-01..2026-01-31"), limit: int(20) }, errors: [400, 403] }),
  mine("/admin/site/apps", "Admin", "App usage", any(), { description: "Administrators only.", query: { range: str("7d or 2026-01-01..2026-01-31") }, errors: [400, 403] }),
  mine("/admin/site/referrers", "Admin", "Where visitors came from", any(), { description: "Administrators only. Limited to the 30 days of raw events; `clamped` says when the range was shortened.", query: { range: str("7d or 2026-01-01..2026-01-31") }, errors: [400, 403] }),
  mine("/admin/site/geo", "Admin", "Visitors by country", any(), { description: "Administrators only. Country only, from the host's edge header. No address is stored.", query: { range: str("7d or 2026-01-01..2026-01-31") }, errors: [400, 403] }),
  mine("/admin/site/devices", "Admin", "Devices, browsers and systems", any(), { description: "Administrators only.", query: { range: str("7d or 2026-01-01..2026-01-31") }, errors: [400, 403] }),
  mine("/admin/site/realtime", "Admin", "Activity in the last five minutes", any(), { description: "Administrators only.", errors: [403] }),
  mine("/admin/site/funnels", "Admin", "Signup, voice interview and contest funnels", any(), { description: "Administrators only. A visitor counts at a step only if the earlier steps happened first.", query: { range: str("7d or 2026-01-01..2026-01-31") }, errors: [400, 403] }),
  mine("/admin/site/retention", "Admin", "Weekly visitor retention", any(), { description: "Administrators only. Cohorts are the week a visitor was first seen within the retained raw events.", errors: [403] }),
  mine("/admin/site/performance", "Admin", "Core Web Vitals", any(), { description: "Administrators only. 75th percentile per metric and page, rated with Google's thresholds. From a 25% sample of sessions.", query: { range: str("7d or 2026-01-01..2026-01-31") }, errors: [400, 403] }),
  mine("/admin/site/performance/api", "Admin", "API latency and AI call timing", any(), { description: "Administrators only. p50, p95 and p99 per route template, from histograms.", query: { range: str("7d or 2026-01-01..2026-01-31") }, errors: [400, 403] }),
  mine("/admin/site/errors", "Admin", "Grouped browser errors", any(), { description: "Administrators only.", query: { ...pageParams, route: str("/home"), sort: one("lastSeen", "count") }, errors: [400, 403] }),
  mine("/admin/site/errors/{hash}", "Admin", "One error group", any(), { description: "Administrators only.", errors: [403, 404] }),
  mine("/admin/users/{id}/journey", "Admin", "One user's recent activity", any(), { description: "Administrators only. Only events recorded while the user was signed in, within the 30 days of raw events.", errors: [403, 404] }),
  mine("/admin/site/storage", "Admin", "Size of every analytics table and the retention limits", any(), { description: "Administrators only.", errors: [403] }),
  mine("/interviews/{id}/stress/metrics", "Stress", "The five independent Stress scores", stressScores, {
    description: "STRESS interviews that have finished (COMPLETED or EXPIRED) and whose final code has been judged. Calculated once by the server and stored: later reads return the same numbers under the same scoringVersion. Each score is 0 to 100 or null without evidence; panicScore is lower-is-better, the rest higher-is-better. There is no combined Stress Index, and none of them affects the rating. 409 REPORT_NOT_AVAILABLE until finished and judged; 409 NOT_A_STRESS_INTERVIEW for other modes. persisted is false only when the table is not available.",
    errors: [404, 409]
  }),
  mine("/interviews/{id}/stress/report", "Stress", "Complete Stress report", obj({
    ...(stressScores as unknown as { properties: Record<string, Schema> }).properties,
    summary: obj({ durationSec: nil(int(2700)), startedAt: nil(time()), endedAt: nil(time()), endReason: one("COMPLETED", "TIMEOUT"), questionsAssigned: int(), questionsReached: int(), questionsSolved: int(), officialAttempts: int(), timeoutOutcome: nil(str()), technicalExtensionSec: int() }),
    questions: arr(obj({ position: int(), slug: str(), title: str(), difficulty: one(...DIFFICULTY), stage: nil(str("WARM_UP")), fallback: nil(str()), status: one(...ITEM_STATUS), attempts: int(), timeSpentSec: int(), verdicts: map(int()) })),
    behaviour: nil(obj({ monitored: bool(), counts: map(int()), warnings: arr(map(any())), events: map(any()), note: str() }))
  }), { description: "The scores with their evidence, the questions the candidate reached with verdict counts only (no code, tests or reference solutions), the behavioural summary, and the limitations that apply. Same availability and errors as /stress/metrics.", errors: [404, 409] }),
  mine("/interviews/{id}/timer", "Interviews", "Authoritative timer", obj({ status: one(...STATUS), durationSec: nil(int()), remainingSec: nil(int()), expiresAt: nil(time()), elapsedSec: int(), paused: bool(false), serverTime: time() }), { errors: [404] }),

  write("post", "/practice/sessions/{id}/abandon", "Practice", "Abandon a practice session", ref("PracticeSession"), { errors: [404, 503] }),
  mine("/practice/sessions/{id}/summary", "Practice", "Practice session summary", obj({ id: uuid(), status: one("ACTIVE", "ENDED", "ABANDONED"), filters: map(str()), startedAt: time(), endedAt: nil(time()), durationSec: int(), runs: int(), officialSubmissions: int(), accepted: int(), questions: arr(obj({ questionSlug: str(), runs: int(), submissions: int(), solved: bool() })) }), { errors: [404, 503] }),
  mine("/practice/revision", "Practice", "Revision queue", obj({ policy: str("revision-v1.0"), intervalsDays: arr(int(3)), due: arr(revisionItem), upcoming: arr(revisionItem) }), { description: "Fixed intervals of 3, 7, 14, 30 and 60 days after you last solved or revised a question." }),
  write("post", "/practice/revision/{questionId}", "Practice", "Record a revision (questionId is the question's slug)", obj({ slug: str(), revisions: int(), lastRevisedAt: time() }), { status: 201, errors: [404, 409, 503] }),
  mine("/practice/settings", "Practice", "Practice settings", practiceSettings, { errors: [503] }),
  write("put", "/practice/settings", "Practice", "Replace practice settings", practiceSettings, { body: practiceSettings, errors: [400, 503] }),

  mine("/analytics/time", "Analytics", "Time spent on interview questions", obj({ source: str(), questions: int(), averageTimeSec: nil(int()), solvedAverageTimeSec: nil(int()), byDifficulty: arr(obj({ difficulty: one(...DIFFICULTY), questions: int(), solved: int(), averageTimeSec: nil(int()), averageAttempts: nil(num()) })) })),
  mine("/leagues", "Analytics", "The leagues and their rating ranges", any(), { description: "Bronze, Silver, Gold, Platinum, Diamond and Master. Each league below Master has divisions III, II and I of equal width. The starting rating of 1200 is Bronze I." }),
  mine("/badges/me", "Analytics", "Your league, peak league and badges", any(), { description: "Badges are worked out from stored data (rating history, submissions, contests, interviews), not awarded separately, so they always match it. Each has a category (league, streak, practice, contest, interview), whether it is earned, the date it was first earned, and progress toward counted ones. League badges use the peak rating, so they are kept after a drop. Response: league and peakLeague objects with key, name, division, label, rank, min, max, divisionMin, divisionMax, progress and next." }),
  mine("/analytics/activity", "Analytics", "Your activity calendar", any(), { description: "One entry per active day over the window, in your time zone. `days` is 7 to 730 (default 365) and `tz` is minutes east of UTC. Each day has total, accepted, practice, interview, contest, mock, voice, newlySolved and ratingDelta. The summary has activeDays, submissions, accepted, newlySolved, longestStreak, currentStreak, busiestDay, byWeekday (Monday first), byHour and ratingChange.", query: { days: int(365), tz: int(0) } }),
  mine("/analytics/skills", "Analytics", "Topic by difficulty matrix", any(), { description: "For every topic and each of EASY, MEDIUM and HARD: how many questions exist (available), were tried (attempted) and solved. Topics come with totals and the time of the last attempt, most practised first." }),
  mine("/analytics/consistency", "Analytics", "Weekly activity", obj({ timezone: str("UTC"), windowWeeks: int(), activeDays: int(), possibleDays: int(), longestGapDays: nil(int()), weeks: arr(obj({ endingOn: str("2026-01-15"), activeDays: int(), submissions: int() })) }), { query: { weeks: int(8) } }),
  get("/stress/config", "Stress", "Stress session configuration and metric definitions", map(any()), { description: "Stress sessions are interviews with mode STRESS: create one with POST /interviews, list them with GET /interviews?mode=STRESS, and read GET /interviews/{id}/stress." }),
  mine("/stress/analytics", "Stress", "Stress measures across sessions", obj({ policyVersion: str("stress-v1.1"), window: str(), sessions: int(), averages: obj({ pressureScore: avg, recoveryScore: avg, clutchScore: avg, panicScore: avg, timeManagement: obj({ mean: nil(int()), sessions: int(), policyVersion: str("stress-v1.1") }) }), timeManagementByPolicy: map(avg), history: arr(map(any())) })),
  mine("/analytics/pressure", "Stress", "Same as /stress/analytics", obj({ policyVersion: str("stress-v1.1"), window: str(), sessions: int(), averages: obj({ pressureScore: avg, recoveryScore: avg, clutchScore: avg, panicScore: avg, timeManagement: obj({ mean: nil(int()), sessions: int(), policyVersion: str("stress-v1.1") }) }), timeManagementByPolicy: map(avg), history: arr(map(any())) })),

  mine("/intelligence/profile", "Skill DNA", "Overall profile", obj({ model, rating: int(), questionsSolved: int(), questionsAttempted: int(), streak, signalsMeasured: int(), signalsTotal: int(), overallConfidence: num() })),
  mine("/intelligence/skill-dna", "Skill DNA", "Signals with evidence and confidence", obj({ model, signals: arr(obj({ key: str("correctness"), label: str(), status: one("measured", "insufficient", "not_measured"), value: nil(num()), unit: nil(str("ratio")), n: int(), confidence: num(), definition: str() })) })),
  mine("/intelligence/topics", "Skill DNA", "Topic mastery with confidence", obj({ model, items: arr(masteryItem) })),
  mine("/intelligence/patterns", "Skill DNA", "Pattern mastery with confidence", obj({ model, items: arr(masteryItem) })),
  mine("/intelligence/weaknesses", "Skill DNA", "Weaknesses", obj({ model, items: arr(leveled) })),
  mine("/intelligence/strengths", "Skill DNA", "Strengths", obj({ model, items: arr(leveled) })),
  mine("/intelligence/trends", "Skill DNA", "Weekly accuracy and rating", obj({ timezone: str("UTC"), weeks: arr(obj({ weekStarting: str("2026-01-12"), submissions: int(), accepted: int(), accuracy: nil(num()) })), rating: arr(obj({ at: time(), rating: int() })) }), { query: { weeks: int(12) } }),
  mine("/intelligence/insights", "Skill DNA", "Statements generated from your numbers", obj({ model, insights: arr(obj({ type: str("weakness"), message: str(), evidence: map(any()) })) })),

  mine("/notifications", "Notifications", "Notifications", paged(notification), { query: { ...pageParams, unread: one("true", "false") }, errors: [503] }),
  mine("/notifications/unread-count", "Notifications", "Unread count", obj({ unread: int() }), { errors: [503] }),
  write("post", "/notifications/read-all", "Notifications", "Mark all read", obj({ updated: int() }), { errors: [503] }),
  write("patch", "/notifications/{id}/read", "Notifications", "Mark one read", notification, { errors: [404, 503] }),
  write("delete", "/notifications/{id}", "Notifications", "Delete a notification", obj({ deleted: bool() }), { errors: [404, 503] }),

  mine("/focus/sessions", "Focus", "Focus history", paged(focus), { query: { ...pageParams, status: one("ACTIVE", "COMPLETED", "ABANDONED") }, errors: [503] }),
  write("post", "/focus/sessions", "Focus", "Start a focus session", focus, { status: 201, body: obj({ plannedSec: int(1500), "label?": str(), "questionSlug?": str() }), errors: [400, 404, 409, 503] }),
  mine("/focus/sessions/{id}", "Focus", "Focus session", focus, { errors: [404, 503] }),
  write("post", "/focus/sessions/{id}/complete", "Focus", "Complete a focus session", focus, { errors: [404, 409, 503] }),
  write("post", "/focus/sessions/{id}/abandon", "Focus", "Abandon a focus session", focus, { errors: [404, 409, 503] }),
  mine("/focus/analytics", "Focus", "Focus statistics", obj({ windowDays: int(30), timezone: str("UTC"), completed: int(), abandoned: int(), completionRate: nil(num()), focusedSec: int(), averageSessionSec: nil(int()), days: arr(obj({ date: str("2026-01-15"), sessions: int(), focusedSec: int() })) }), { query: { days: int(30) }, errors: [503] }),

  write("post", "/reports/{interviewId}/export", "Reports", "Download a report", ref("Report"), { description: "format json returns the report; format csv returns the question results as a CSV file.", body: obj({ "format?": one("json", "csv") }), errors: [400, 404, 409] })
);

export function exampleOf(schema: Schema, seen = new Set<string>()): unknown {
  if (schema.$ref) {
    const name = schema.$ref.split("/").pop()!;
    return seen.has(name) ? {} : exampleOf(schemas[name]!, new Set([...seen, name]));
  }
  if (schema.anyOf) return exampleOf(schema.anyOf[0], seen);
  if (schema.example !== undefined) return schema.example;
  if (schema.type === "array") return [exampleOf(schema.items, seen)];
  if (schema.type === "object") return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([key, value]) => [key, exampleOf(value as Schema, seen)]));
  return {};
}

const ERROR_TEXT: Record<number, string> = { 400: "Invalid request", 401: "Not signed in", 403: "Forbidden or bad CSRF token", 404: "Not found", 409: "Conflicts with the current state", 422: "Cannot be processed", 429: "Rate limit reached", 502: "Upstream provider failed", 503: "Temporarily unavailable" };
const json = (schema: Schema, example?: unknown) => ({ "application/json": { schema, ...(example !== undefined && { example }) } });

function describe(op: Operation) {
  const names = [...op.path.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!);
  const parameters = [
    ...names.map((name) => ({ name, in: "path", required: true, schema: name === "slug" ? str("reverse-linked-list") : uuid() })),
    ...Object.entries(op.query ?? {}).map(([name, schema]) => ({ name, in: "query", required: false, schema })),
    ...(op.csrf ? [{ name: "x-csrf-token", in: "header", required: true, schema: str("nonce.signature") }] : [])
  ];
  const data = op.data ?? any();
  const envelope = op.paginated
    ? obj({ data, pagination: obj({ page: int(1), limit: int(20), total: int(20) }) })
    : obj({ data });
  const success = op.raw
    ? { description: op.status === 302 ? "Redirect" : "OK", ...(op.status !== 302 && { content: { [op.raw]: {} } }) }
    : { description: "OK", content: json(envelope, exampleOf(envelope)) };
  const errors = [...new Set([...(op.errors ?? []), ...(op.auth ? [401] : []), ...(op.csrf ? [403] : []), ...(op.raw ? [] : [429])])].sort();
  return {
    tags: [op.tag],
    summary: op.summary,
    description: op.description ?? op.summary,
    security: op.auth ? [{ accessCookie: [] }, { bearer: [] }] : [],
    ...(parameters.length && { parameters }),
    ...(op.body && { requestBody: { required: true, content: json(op.body, exampleOf(op.body)) } }),
    responses: {
      [op.status ?? 200]: success,
      ...Object.fromEntries((op.alsoOk ?? []).map((code) => [code, success])),
      ...Object.fromEntries(errors.map((code) => [code, { description: ERROR_TEXT[code] ?? "Error", content: json(ref("Error"), { error: { code: code === 401 ? "UNAUTHENTICATED" : "ERROR_CODE", message: ERROR_TEXT[code] } }) }]))
    }
  };
}

export const openApiDocument = {
  openapi: "3.1.0",
  info: { title: "InterviewBit API", version: "1.0.0", description: "Successful responses are {data}; errors are {error:{code,message}}. Sign in with Google; the session is carried in cookies (or a Bearer token). Timestamps are ISO 8601 UTC." },
  servers: [{ url: "/api/v1" }],
  paths: operations.reduce((paths, op) => {
    const item = (paths[op.path] ??= {});
    item[op.method] = describe(op);
    // These are served at the server root, not under /api/v1.
    if (op.path === "/health/live" || op.path === "/health/ready") item.servers = [{ url: "/" }];
    return paths;
  }, {} as Record<string, Record<string, any>>),
  components: {
    schemas,
    securitySchemes: { accessCookie: { type: "apiKey", in: "cookie", name: "access_token" }, bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } }
  }
};

/** Enough YAML for a JSON document: block structure, with scalars written as JSON, which YAML accepts. */
export function toYaml(value: unknown, indent = ""): string {
  const empty = (item: unknown) => !item || typeof item !== "object" || Object.keys(item).length === 0;
  if (empty(value)) return `${indent}${JSON.stringify(value)}\n`;
  const entries = Array.isArray(value) ? value.map((item) => ["-", item] as const) : Object.entries(value as object).filter(([, item]) => item !== undefined).map(([key, item]) => [`${JSON.stringify(key)}:`, item] as const);
  return entries.map(([label, item]) => empty(item) ? `${indent}${label} ${JSON.stringify(item)}\n` : `${indent}${label}\n${toYaml(item, `${indent}  `)}`).join("");
}

const escape = (text: string) => text.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]!);

/** A static page: no scripts, so it works under the API's content security policy. */
export function docsPage(document: typeof openApiDocument) {
  const sections = [...new Set(operations.map((op) => op.tag))].map((tag) => `<h2>${tag}</h2>` + operations.filter((op) => op.tag === tag).map((op) => {
    const detail = document.paths[op.path]![op.method];
    return `<details><summary><code>${op.method.toUpperCase()} /api/v1${escape(op.path)}</code> ${escape(op.summary)}${op.auth ? " (signed in)" : ""}</summary><pre>${escape(JSON.stringify(detail, null, 2))}</pre></details>`;
  }).join("")).join("");
  return `<!doctype html><meta charset="utf-8"><title>InterviewBit API</title><h1>InterviewBit API</h1><p>${escape(document.info.description)} Full specification: <a href="openapi.json">openapi.json</a>, <a href="openapi.yaml">openapi.yaml</a>.</p>${sections}`;
}
