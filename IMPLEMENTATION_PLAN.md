# InterviewBit Backend Implementation Plan

## Status legend
- NOT_STARTED
- IN_PROGRESS
- IMPLEMENTED
- TESTED
- BLOCKED

## Phase 1 — Repository, Configuration, and Infrastructure

| Module | Required functionality | APIs | Models | Services / logic | Dependencies | Tests | Status |
|---|---|---|---|---|---|---|---|
| Environment audit | Complete variable inventory, startup validation, env checker | N/A | N/A | Zod-backed typed configuration, conditional providers | zod, tsx | env checker tests | IMPLEMENTED |
| Foundation | Express app, versioning, middleware, health, shutdown, Sentry, rate limits | /health, /api/v1 | N/A | IDs, logging, errors, CORS, limits | Express, Helmet, Pino, Sentry | unit/integration | IMPLEMENTED |
| Prisma foundation | PostgreSQL schema, migrations, authentication, core interview tables | /health, migrate status | V1 entities | Neon dual-URL Prisma setup and additive migrations | Prisma 7, Neon PostgreSQL | migration deploy executed | TESTED |

## Phase 2 — Auth, Taxonomy, Questions, Companies

| Module | Required functionality | APIs | Models | Services / logic | Dependencies | Tests | Status |
|---|---|---|---|---|---|---|---|
| Authentication and users | Google login/callback, stable `sub` synchronization, JWT access tokens, rotating refresh sessions, logout/revocation, RBAC, ownership | /api/v1/auth/google, /callback, /refresh, /logout, /sessions, /me, /users/* | User, Identity, RefreshSession, RevokedToken | Passport provider adapter, Prisma persistence, HMAC/CSRF/OAuth state, JWT and session services | Passport, Google OIDC, Prisma, JWT, cookies | security unit tests; integration pending database | IMPLEMENTED |
| Taxonomy | Topic/subtopic/pattern CRUD and hierarchy validation | /taxonomy/* | Topic, Subtopic, Pattern | tree validation | Prisma | unit/integration | NOT_STARTED |
| Question bank | Candidate-safe search/filter/detail plus hidden-test isolation | /api/v1/questions/* | existing 160 JSON records | JSON parsing and server-side hidden metadata exclusion | file system, Zod | unit/integration | IMPLEMENTED |
| Test cases | visible/hidden cases and result aggregation | /api/v1/execution/run; /api/v1/submissions | QuestionTestCase | OnlineCompiler run-tests server-side hidden-test evaluation | OnlineCompiler | mocked unit tests pending execution | IN_PROGRESS |
| Companies | profiles, mappings, frequencies, freshness | /companies/* | Company, CompanyQuestion, frequencies | readiness/frequency calculations | questions | unit/integration | NOT_STARTED |

## Phase 3 — Interviews and Execution

| Module | Required functionality | APIs | Models | Services / logic | Dependencies | Tests | Status |
|---|---|---|---|---|---|---|---|
| Interviews | lifecycle, modes, sequencing, timing, reports | /api/v1/interviews/* | Interview, InterviewQuestion | lifecycle state machine, ownership, selection | auth, questions | unit tests added; Neon integration pending | IMPLEMENTED |
| Submissions | save, run, submit, history, idempotency | /api/v1/submissions/* | CodeSubmission | attempt/results aggregation, hidden-test evaluation | OnlineCompiler | 6 route-level integration tests | TESTED |
| OnlineCompiler execution | sync run API, run-tests API, compiler IDs, verdict normalization, key/quota/timeout handling | /api/v1/execution/run, /api/v1/execution/languages | execution lifecycle fields | provider adapter and hidden-test evaluator | OnlineCompiler REST API | mocked tests; Python 3.14 live check only | IN_PROGRESS |

## Phase 4 — Rating and Selection

| Module | Required functionality | APIs | Models | Services / logic | Dependencies | Tests | Status |
|---|---|---|---|---|---|---|---|
| Rating | scoring, bounded updates, history, versioning | submission completion transaction | UserRatingHistory | performance policy rating-v1.0 | submissions/mastery | unit/integration pending | IMPLEMENTED |
| Mastery | topic/subtopic/pattern mastery | submission completion transaction | mastery entities | solved/attempt/score aggregates | submissions | unit/integration pending | IMPLEMENTED |
| Selection | adaptive/company/stress policies and explanations | /recommendations/next or interview routes | recommendation records | filtering and rarity policies | rating/mastery/history | unit/integration | NOT_STARTED |

## Phase 5 — Intelligence Analytics

| Module | Required functionality | APIs | Models | Services / logic | Dependencies | Tests | Status |
|---|---|---|---|---|---|---|---|
| Company readiness | scores, freshness, weakness and preparation | /company-readiness/* | CompanyReadiness | frequency-weighted readiness | mastery/companies | unit/integration | NOT_STARTED |
| Behaviour analytics | consented events, history, privacy controls | /behavior-events/* | BehaviorEvent | event validation/retention | interviews/auth | unit/integration | NOT_STARTED |
| Stress evaluation | pressure, recovery, clutch, panic | /stress/* | derived report fields | transparent formulas | behavior/submissions | unit/integration | NOT_STARTED |

## Phase 6 — Recommendations and Reports

| Module | Required functionality | APIs | Models | Services / logic | Dependencies | Tests | Status |
|---|---|---|---|---|---|---|---|
| Recommendations | next question, weaknesses, sequences, explanations | /recommendations/* | Recommendation | deterministic ranking | selection/mastery | unit/integration | NOT_STARTED |
| Reports | complete interview and historical reports | /reports/* | Report | evidence-based generation | all interview engines | unit/integration | NOT_STARTED |
| Analytics | question/user/system metrics and trends | /analytics/* | QuestionAnalytics | rebuildable aggregates | source records | unit/integration | NOT_STARTED |

## Phase 7 — AI

| Module | Required functionality | APIs | Models | Services / logic | Dependencies | Tests | Status |
|---|---|---|---|---|---|---|---|
| AI adapters | provider-independent chat/code/hint interface | internal | N/A | timeout/retry/error adapter | AI_PROVIDER credentials | unit; live BLOCKED | NOT_STARTED |
| AI interviewer | personas, sessions, follow-ups, hints | /ai/interviews/* | AIInterviewSession/Message | context assembly | AI adapter | unit/integration | NOT_STARTED |
| AI code review and explanations | structured review/error/complexity explanations | /ai/reviews/*, /ai/explain/* | CodeReview | deterministic context plus provider | AI adapter/submissions | unit/integration | NOT_STARTED |
| AI question generation/report intelligence | drafts, duplicate checks, approval, narratives | /ai/questions/*, /ai/reports/* | generation entities | human approval | AI adapter | unit/integration | NOT_STARTED |
| Gemini AI adapter | explanation and code-review prompts with verified model selection | /api/v1/ai/explain, /review | N/A | provider timeout/retry, deterministic verdict separation | Gemini REST API | live model discovery verified; live generation pending | IMPLEMENTED |

## Phases 8–10 — Interview Types, ML, and Operations

| Module | Required functionality | APIs | Models | Status |
|---|---|---|---|---|
| System design | questions, submissions, criteria, feedback | /system-design/* | SystemDesignSubmission | NOT_STARTED |
| Behavioural | question bank, STAR answers, competency feedback | /behavioral/* | BehavioralAnswer | NOT_STARTED |
| Voice | provider adapter, consent, transcripts, summaries | /voice/* | VoiceTranscript | NOT_STARTED |
| Multi-round | round configuration and progression | /interview-rounds/* | InterviewRound | NOT_STARTED |
| ML personalization | deterministic baselines, model interface, logs, drift | /ml/* | ModelVersion, PredictionLog, Experiment | NOT_STARTED |
| Admin | users, questions, companies, taxonomy, moderation | /admin/* | AuditLog | NOT_STARTED |
| Notifications | in-app and provider-backed email | /notifications/* | Notification | NOT_STARTED |
| Audit | actor/change history | /audit/* | AuditLog | NOT_STARTED |
| Community | profiles, groups, contests, peer interviews | /community/* | community entities | NOT_STARTED |
| Institutions | profiles, cohorts, progress analytics | /institutions/* | institution entities | NOT_STARTED |
| Employers | organizations, assessments, evaluations | /employers/* | employer entities | NOT_STARTED |
| Entitlements | feature checks and usage limits | /entitlements/* | entitlement entities | NOT_STARTED |

## Existing repository state
- 160 question JSON records across 8 files.
- No backend source files under backend/src.
- No frontend source files under frontend/src.
- No Prisma schema or migration.
- Dependencies not installed in node_modules.
