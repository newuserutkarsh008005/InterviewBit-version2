# Route status matrix

Compares *InterviewBit OS: Complete Backend API Route Specification* with the backend. Paths are under `/api/v1` unless marked root.
`(equivalent)` means the capability exists at a different route, so no duplicate was added. Full contracts: [openapi.yaml](openapi.yaml), [API_CATALOG.md](API_CATALOG.md).

| Status | Routes |
|---|---|
| IMPLEMENTED | 147 |
| PARTIAL | 1 |
| MISSING | 8 |
| NOT APPLICABLE | 5 |
| EXCLUDED | 4 |


## 1. Authentication and sessions

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| GET | `/auth/csrf` | IMPLEMENTED | `/auth/csrf` |  |
| GET | `/auth/me` | IMPLEMENTED | `/auth/me` | No sign-in subject or token fields |
| GET | `/auth/google` | IMPLEMENTED | `/auth/google` | 503 if Google is not configured |
| POST | `/auth/refresh` | IMPLEMENTED | `/auth/refresh` |  |
| POST | `/auth/logout` | IMPLEMENTED | `/auth/logout` |  |
| GET | `/auth/sessions` | IMPLEMENTED | `/auth/sessions` |  |
| DELETE | `/auth/sessions/:id` | IMPLEMENTED | `/auth/sessions/{sessionId}` |  |
| POST | `/auth/sessions/revoke-all` | IMPLEMENTED | `/auth/sessions/revoke-all` |  |
| GET | `/users/me` | IMPLEMENTED | `/users/me` |  |
| PATCH | `/users/me` | IMPLEMENTED | `/users/me` | name, bio, https avatarUrl |
| POST | `/users/me/avatar` | MISSING |  | Blocked: there is no file storage. Set avatarUrl with PATCH |
| DELETE | `/users/me/avatar` | IMPLEMENTED | `/users/me/avatar` |  |
| GET | `/users/me/preferences` | IMPLEMENTED | `/users/me/preferences` |  |
| PUT | `/users/me/preferences` | IMPLEMENTED | `/users/me/preferences` | Replaces; PATCH merges |
| GET | `/users/me/activity` | IMPLEMENTED | `/users/me/activity` | Same feed as /activity |
| GET | `/users/me/export` | IMPLEMENTED | `/users/me/export` | Excludes credentials; 5 per window |
| DELETE | `/users/me/data` | PARTIAL | `/users/me/data` | Records a request (202). Deleting is an operator step, so nothing is deleted |

## 2. Questions and Problem Explorer

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| GET | `/questions` | IMPLEMENTED | `/questions` | Filters: topic, subtopic, pattern, difficulty, company, status, search; sort and order |
| GET | `/questions/:slug` | IMPLEMENTED | `/questions/{slug}` |  |
| GET | `/questions/search` | IMPLEMENTED | `/questions?search=` | (equivalent) |
| GET | `/questions/filters` | IMPLEMENTED | `/questions/metadata` | (equivalent) now lists topics, subtopics, patterns, companies, statuses |
| GET | `/questions/:slug/similar` | IMPLEMENTED | `/questions/{slug}/similar` | Same pattern, then topic, then closest rating |
| GET | `/questions/:slug/hints` | MISSING |  | Blocked: the question bank has no hint data |
| GET | `/questions/:slug/solutions` | MISSING |  | Blocked by policy: reference solutions are private and no public solutions are approved |
| GET | `/questions/:slug/submissions` | IMPLEMENTED | `/questions/{slug}/attempts` | (equivalent) |
| GET | `/questions/:slug/stats` | IMPLEMENTED | `/questions/{slug}/statistics` | (equivalent) |
| POST | `/questions/:slug/bookmark` | IMPLEMENTED | `/questions/{slug}/bookmark` |  |
| DELETE | `/questions/:slug/bookmark` | IMPLEMENTED | `/questions/{slug}/bookmark` |  |
| GET | `/users/me/bookmarks` | IMPLEMENTED | `/users/me/bookmarks` |  |

## 3. Topics, patterns and knowledge graph

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| GET | `/topics` | IMPLEMENTED | `/topics` |  |
| GET | `/topics/:slug` | IMPLEMENTED | `/topics/{slug}` |  |
| GET | `/topics/:slug/subtopics` | IMPLEMENTED | `/topics/{slug}/subtopics` |  |
| GET | `/topics/:slug/questions` | IMPLEMENTED | `/topics/{slug}/questions` |  |
| GET | `/patterns` | IMPLEMENTED | `/patterns` |  |
| GET | `/patterns/:slug` | IMPLEMENTED | `/patterns/{slug}` |  |
| GET | `/patterns/:slug/questions` | IMPLEMENTED | `/patterns/{slug}/questions` |  |
| GET | `/patterns/:slug/prerequisites` | MISSING |  | Blocked: no prerequisite relation between patterns is stored |
| GET | `/patterns/:slug/related` | MISSING |  | Blocked: no related-pattern data is stored |
| GET | `/knowledge-graph` | IMPLEMENTED | `/knowledge-graph` | Edges: CONTAINS, USES_PATTERN. No Algorithm nodes, PREREQUISITE or RELATED_TO |
| GET | `/knowledge-graph/user` | IMPLEMENTED | `/knowledge-graph/user` | Adds mastery and PRACTICED_BY |
| GET | `/knowledge-graph/path` | IMPLEMENTED | `/knowledge-graph/path` | path-v1.0 |
| GET | `/knowledge-graph/nodes/:id` | IMPLEMENTED | `/knowledge-graph/nodes/{id}` |  |
| GET | `/knowledge-graph/nodes/:id/neighbors` | IMPLEMENTED | `/knowledge-graph/nodes/{id}/neighbors` |  |

## 4. Company Lab

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| GET | `/companies` | IMPLEMENTED | `/companies` | Empty: no question carries a company tag |
| GET | `/companies/:slug` | IMPLEMENTED | `/companies/{slug}` |  |
| GET | `/companies/:slug/questions` | IMPLEMENTED | `/companies/{slug}/questions` |  |
| GET | `/companies/:slug/stats` | IMPLEMENTED | `/companies/{slug}` | (equivalent) (counts, difficulties, topics); personal view at /readiness |
| GET | `/companies/:slug/contests` | IMPLEMENTED | `/contests?company={slug}` | (equivalent) |
| GET | `/companies/:slug/interview-experiences` | MISSING |  | Blocked: no source data, and user-submitted text needs moderation |
| GET | `/users/me/companies` | IMPLEMENTED | `/users/me/companies` |  |
| PUT | `/users/me/companies` | IMPLEMENTED | `/users/me/companies` | Only companies with stored questions |
| GET | `/users/me/companies/:slug/progress` | IMPLEMENTED | `/companies/{slug}/readiness` | (equivalent) |

## 5. Contest Arena

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| GET | `/contests` | IMPLEMENTED | `/contests` |  |
| GET | `/contests/:id` | IMPLEMENTED | `/contests/{id}` | id or slug |
| GET | `/contests/upcoming` | IMPLEMENTED | `/contests/upcoming` |  |
| GET | `/contests/active` | IMPLEMENTED | `/contests/active` |  |
| GET | `/contests/:id/leaderboard` | IMPLEMENTED | `/contests/{id}/leaderboard` |  |
| GET | `/contests/:id/problems` | IMPLEMENTED | `/contests/{id}/problems` | Only after you start, or after the contest ends |
| POST | `/contests/:id/register` | IMPLEMENTED | `/contests/{id}/register` |  |
| DELETE | `/contests/:id/register` | IMPLEMENTED | `/contests/{id}/register` | Before it starts |
| POST | `/contests/:id/start` | IMPLEMENTED | `/contests/{id}/start` |  |
| GET | `/contests/:id/attempt` | IMPLEMENTED | `/contests/{id}/attempt` |  |
| POST | `/contests/:id/submit` | IMPLEMENTED | `/contests/{id}/submit` | Idempotent |
| POST | `/contests/:id/finish` | IMPLEMENTED | `/contests/{id}/finish` |  |
| GET | `/contests/:id/result` | IMPLEMENTED | `/contests/{id}/result` |  |
| GET | `/users/me/contests` | IMPLEMENTED | `/users/me/contests` |  |
| POST | `(not in spec) create / publish` | IMPLEMENTED | `/contests, /contests/{id}/publish` | ADMIN only; needed because no contest data exists |

## 6. Interview system

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| GET | `/interviews` | IMPLEMENTED | `/interviews` | Filters: mode, status |
| POST | `/interviews` | IMPLEMENTED | `/interviews` |  |
| GET | `/interviews/:id` | IMPLEMENTED | `/interviews/{id}` | Content of unreached questions is now withheld |
| POST | `/interviews/:id/start` | IMPLEMENTED | `/interviews/{id}/start` |  |
| POST | `/interviews/:id/pause` | IMPLEMENTED | `/interviews/{id}/pause` |  |
| POST | `/interviews/:id/resume` | IMPLEMENTED | `/interviews/{id}/resume` |  |
| POST | `/interviews/:id/next` | IMPLEMENTED | `/interviews/{id}/next` |  |
| POST | `/interviews/:id/complete` | IMPLEMENTED | `/interviews/{id}/complete` |  |
| POST | `/interviews/:id/abandon` | IMPLEMENTED | `/interviews/{id}/abandon` |  |
| GET | `/interviews/:id/report` | IMPLEMENTED | `/interviews/{id}/report` |  |
| GET | `/interviews/:id/questions` | IMPLEMENTED | `/interviews/{id}/questions` |  |
| GET | `/interviews/:id/questions/:questionId` | IMPLEMENTED | `/interviews/{id}/questions/{questionId}` | 403 until reached |
| GET | `/interviews/:id/submissions` | IMPLEMENTED | `/submissions?interviewId={id}` | (equivalent) |
| GET | `/interviews/:id/timer` | IMPLEMENTED | `/interviews/{id}/timer` |  |
| GET | `/interviews/:id/summary` | IMPLEMENTED | `/interviews/{id}/summary` |  |
| GET | `/interviews/:id/replay` | EXCLUDED |  | Excluded from this phase |
| GET | `(mode) MOCK, CUSTOM` | MISSING |  | Not offered: no behaviour distinguishes them from ADAPTIVE. Modes: ADAPTIVE, COMPANY, STRESS |

## 7. Code execution and submission

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| GET | `/execution/languages` | IMPLEMENTED | `/execution/languages` | Also public: /languages (raw run and judging matrix) |
| POST | `/execution/run` | IMPLEMENTED | `/execution/run` | Custom stdin for raw runs; with questionSlug, runs the visible tests |
| POST | `/submissions` | IMPLEMENTED | `/submissions` |  |
| GET | `/execution/:id` | NOT APPLICABLE |  | Execution is synchronous |
| GET | `/submissions` | IMPLEMENTED | `/submissions` |  |
| GET | `/submissions/:id` | IMPLEMENTED | `/submissions/{id}` |  |
| GET | `/submissions/:id/result` | IMPLEMENTED | `/submissions/{id}` | (equivalent) |
| POST | `/submissions/:id/retry` | NOT APPLICABLE |  | Resubmit with a new idempotency key |

## 8. Analytics and reports

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| GET | `/analytics/overview` | IMPLEMENTED | `/analytics/dashboard` | (equivalent) |
| GET | `/analytics/activity` | IMPLEMENTED | `/analytics/progress` | (equivalent) |
| GET | `/analytics/problems` | IMPLEMENTED | `/analytics/dashboard, /analytics/difficulty` | (equivalent) |
| GET | `/analytics/topics` | IMPLEMENTED | `/analytics/topics` |  |
| GET | `/analytics/patterns` | IMPLEMENTED | `/analytics/topics` | (equivalent) (patterns key) |
| GET | `/analytics/accuracy` | IMPLEMENTED | `/analytics/progress, /intelligence/trends` | (equivalent) |
| GET | `/analytics/time` | IMPLEMENTED | `/analytics/time` | Interview questions only |
| GET | `/analytics/streak` | IMPLEMENTED | `/analytics/dashboard, /users/me/statistics` | (equivalent) |
| GET | `/analytics/progress` | IMPLEMENTED | `/analytics/progress` |  |
| GET | `/analytics/weaknesses` | IMPLEMENTED | `/mastery/insights, /intelligence/weaknesses` | (equivalent) |
| GET | `/analytics/strengths` | IMPLEMENTED | `/mastery/insights, /intelligence/strengths` | (equivalent) |
| GET | `/analytics/consistency` | IMPLEMENTED | `/analytics/consistency` |  |
| GET | `/analytics/pressure` | IMPLEMENTED | `/analytics/pressure` |  |
| GET | `/analytics/history` | IMPLEMENTED | `/ratings/history, /analytics/progress` | (equivalent) |
| GET | `/reports` | IMPLEMENTED | `/reports` |  |
| GET | `/reports/:id` | IMPLEMENTED | `/reports/{interviewId}` | The id is the interview id |
| POST | `/reports/:id/export` | IMPLEMENTED | `/reports/{interviewId}/export` | json or csv |

## 9. Adaptive practice

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| GET | `/practice/recommendations` | IMPLEMENTED | `/recommendations, /practice/next?limit=` | (equivalent) |
| GET | `/practice/next` | IMPLEMENTED | `/practice/next` |  |
| POST | `/practice/sessions` | IMPLEMENTED | `/practice/sessions` |  |
| GET | `/practice/sessions` | IMPLEMENTED | `/practice/sessions` |  |
| GET | `/practice/sessions/:id` | IMPLEMENTED | `/practice/sessions/{id}` |  |
| POST | `/practice/sessions/:id/start` | NOT APPLICABLE |  | A session is active when created |
| POST | `/practice/sessions/:id/complete` | IMPLEMENTED | `/practice/sessions/{id}/end` | (equivalent) |
| POST | `/practice/sessions/:id/abandon` | IMPLEMENTED | `/practice/sessions/{id}/abandon` |  |
| GET | `/practice/sessions/:id/summary` | IMPLEMENTED | `/practice/sessions/{id}/summary` |  |
| GET | `/practice/weak-topics` | IMPLEMENTED | `/recommendations (focusAreas)` | (equivalent) |
| GET | `/practice/revision` | IMPLEMENTED | `/practice/revision` | revision-v1.0, fixed intervals |
| POST | `/practice/revision/:questionId` | IMPLEMENTED | `/practice/revision/{questionId}` | The id is the question slug |
| GET | `/practice/settings` | IMPLEMENTED | `/practice/settings` |  |
| PUT | `/practice/settings` | IMPLEMENTED | `/practice/settings` |  |

## 10. Stress Lab

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| GET | `/stress/config` | IMPLEMENTED | `/stress/config` |  |
| POST | `/stress/sessions` | IMPLEMENTED | `/interviews (mode STRESS)` | (equivalent) |
| GET | `/stress/sessions` | IMPLEMENTED | `/interviews?mode=STRESS` | (equivalent) |
| GET | `/stress/sessions/:id` | IMPLEMENTED | `/interviews/{id}` | (equivalent) |
| POST | `/stress/sessions/:id/start` | IMPLEMENTED | `/interviews/{id}/start` | (equivalent) |
| POST | `/stress/sessions/:id/complete` | IMPLEMENTED | `/interviews/{id}/complete` | (equivalent) |
| GET | `/stress/sessions/:id/report` | IMPLEMENTED | `/interviews/{id}/stress, /interviews/{id}/report` | (equivalent) |
| GET | `/stress/analytics` | IMPLEMENTED | `/stress/analytics` | Idle time is not recorded, so it is not offered |

## 11. AI Pair Programmer and Tutor

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| * | `/ai/chat, hint, explain, debug, complexity, optimize, compare, generate-tests, interview-feedback, conversations` | EXCLUDED |  | Excluded. Existing /ai/review and /ai/explain are unchanged |

## 12. Skill DNA

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| GET | `/intelligence/profile` | IMPLEMENTED | `/intelligence/profile` |  |
| GET | `/intelligence/skill-dna` | IMPLEMENTED | `/intelligence/skill-dna` | skilldna-v1.0 |
| GET | `/intelligence/topics` | IMPLEMENTED | `/intelligence/topics` |  |
| GET | `/intelligence/patterns` | IMPLEMENTED | `/intelligence/patterns` |  |
| GET | `/intelligence/weaknesses` | IMPLEMENTED | `/intelligence/weaknesses` |  |
| GET | `/intelligence/strengths` | IMPLEMENTED | `/intelligence/strengths` |  |
| GET | `/intelligence/trends` | IMPLEMENTED | `/intelligence/trends` |  |
| GET | `/intelligence/learning-path` | IMPLEMENTED | `/knowledge-graph/path` | (equivalent) |
| POST | `/intelligence/refresh` | NOT APPLICABLE |  | Computed on every request; nothing is cached |
| GET | `/intelligence/insights` | IMPLEMENTED | `/intelligence/insights` |  |

## 13-15. Visualizer, Career, Project Lab

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| * | `/visualizer/*, /career/*, /projects/*, /project-sessions/*` | EXCLUDED |  | Excluded. The visualizer should stay in the frontend |

## 16. System

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| GET | `/system/status` | IMPLEMENTED | `/health, /health/execution` | (equivalent) |
| GET | `/system/features` | IMPLEMENTED | `/config (features)` | (equivalent) |
| GET | `/system/config` | IMPLEMENTED | `/config` | (equivalent) |
| GET | `/system/version` | IMPLEMENTED | `/version` | (equivalent) |
| GET | `/system/announcements` | MISSING |  | Blocked: no announcement source or model |

## 17. Notifications and activity

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| GET | `/notifications` | IMPLEMENTED | `/notifications` |  |
| GET | `/notifications/unread-count` | IMPLEMENTED | `/notifications/unread-count` |  |
| PATCH | `/notifications/:id/read` | IMPLEMENTED | `/notifications/{id}/read` |  |
| POST | `/notifications/read-all` | IMPLEMENTED | `/notifications/read-all` |  |
| DELETE | `/notifications/:id` | IMPLEMENTED | `/notifications/{id}` |  |
| GET | `/activity` | IMPLEMENTED | `/activity` |  |

## 18. Notebook and snippets

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| * | `/users/me/notebooks, /users/me/snippets` | NOT APPLICABLE |  | Local-first, as instructed |

## 19. Focus mode

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| GET | `/focus/sessions` | IMPLEMENTED | `/focus/sessions` |  |
| POST | `/focus/sessions` | IMPLEMENTED | `/focus/sessions` |  |
| GET | `/focus/sessions/:id` | IMPLEMENTED | `/focus/sessions/{id}` |  |
| POST | `/focus/sessions/:id/complete` | IMPLEMENTED | `/focus/sessions/{id}/complete` |  |
| POST | `/focus/sessions/:id/abandon` | IMPLEMENTED | `/focus/sessions/{id}/abandon` |  |
| GET | `/focus/analytics` | IMPLEMENTED | `/focus/analytics` |  |

## 20-21. Replay and Multiplayer

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| * | `/interviews/:id/replay*, /rooms/*` | EXCLUDED |  | Excluded |

## 22. Health

| Method | Spec route | Status | Actual route | Notes |
|---|---|---|---|---|
| GET | `/health` | IMPLEMENTED | `/health (root) and /api/v1/health` |  |
| GET | `/health/ready` | IMPLEMENTED | `/health/ready (root)` | Shape the frontend reads; was missing before |
| GET | `/health/live` | IMPLEMENTED | `/health/live (root)` |  |
