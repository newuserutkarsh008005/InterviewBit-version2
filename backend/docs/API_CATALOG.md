# InterviewBit API catalog

Base URL `/api/v1`. The machine-readable contract is [openapi.yaml](openapi.yaml), also served at `/api/v1/openapi.json`,
`/api/v1/openapi.yaml` and, as a readable page, `/api/v1/docs`. Edit `src/modules/system/openapi.ts` (the endpoint
tables) or `API_CATALOG.preamble.md` (this text), then run `npm run docs -w backend`.

## Conventions

- Success: `{"data": ...}`. Errors: `{"error": {"code", "message", "details?"}}` with the matching HTTP status.
- Paged lists take `page` and `limit` (max 100) and return `data: {items, page, limit, total}`.
  `GET /questions` keeps its original shape: `data: [...]` with a sibling `pagination`.
- Signed-in requests use the `access_token` cookie or `Authorization: Bearer`. Every POST, PATCH and DELETE
  except `/ai/*` also needs `x-csrf-token` matching the `csrf_token` cookie from `GET /auth/csrf`.
- A record that belongs to someone else answers 404, the same as one that does not exist.
- The older `GET /health` (outside `/api/v1`) still works.

## Using the API without a frontend

```bash
curl http://localhost:4000/api/v1/questions?limit=2
curl http://localhost:4000/api/v1/config
# Signed-in calls need a session: sign in at /api/v1/auth/google in a browser, then reuse the cookies.
curl -c jar -b jar http://localhost:4000/api/v1/auth/csrf
curl -b jar -c jar -H "x-csrf-token: $TOKEN" -H "content-type: application/json" \
  -d '{"mode":"ADAPTIVE"}' http://localhost:4000/api/v1/interviews
```

## Status by domain

| Domain | Status | Notes |
|---|---|---|
| Authentication and users | Implemented | Google only; no password authentication. |
| Question bank | Implemented | 20 questions are active (all linked list); 140 drafts stay unpublished. |
| Practice, preferences | Implemented, **needs migration** | `20261216000000_add_practice_and_preferences`. Until applied: sessions, submissions and preferences answer 503 `FEATURE_UNAVAILABLE`; history-based figures use interview data only. |
| Rating history sources | Implemented, **needs migration** | `20261218000000_rating_history_sources` (additive: optional `interviewQuestionId`, new `sourceType`, `sourceKey`, `questionSlug`, `performanceScore`). |
| Bookmarks, notifications, focus, contests, revision queue, target companies, data export and deletion request | Implemented, **needs migration** | `20261217000000_add_platform_features` (new tables and one nullable `User.bio` column). Until applied these answer 503 `FEATURE_UNAVAILABLE`; interviews and submissions are unaffected and simply store no notification. |
| Topics, patterns, knowledge graph | Implemented | Only `CONTAINS` and `USES_PATTERN` relations exist in the data. Prerequisite and related-pattern endpoints are not offered. |
| Contests | Implemented | `contest-v1.0` (see policies). Contests are created by an ADMIN; none exist until one is. |
| Skill DNA | Implemented | `skilldna-v1.0`: ratios over your own records, each with its evidence count and confidence. Hint use and complexity choices are not recorded and are reported as not measured. |
| Interviews | Implemented, **snapshots need migration** | Auto-advance after an accepted submission, skip and return, Stress stages, timeout submission and interruption extensions: [INTERVIEW_LIFECYCLE_PHASE2.md](specifications/INTERVIEW_LIFECYCLE_PHASE2.md), [INTERVIEW_LIFECYCLE_API.md](api/INTERVIEW_LIFECYCLE_API.md); for the frontend, [FRONTEND_INTEGRATION_PHASE2.md](api/FRONTEND_INTEGRATION_PHASE2.md). Snapshot storage is `20261219000000_interview_question_snapshots` (additive); without it expiry still works and the snapshot route answers 503. |
| Adaptive | Implemented | Deterministic `selection-v2` and `rating-v1.0`. No trained model. |
| Company preparation | **Partial: no data** | Built from a `companies` array on question records. No question has one, so lists are empty and company pages answer 404. A COMPANY interview without `companySlug` draws from the whole active bank. |
| Stress | Implemented. **Focus monitoring (Phase 3) needs migration `20261220000000_behaviour_events`**: [BEHAVIOUR_MONITORING_PHASE3.md](specifications/BEHAVIOUR_MONITORING_PHASE3.md), [BEHAVIOUR_API.md](api/BEHAVIOUR_API.md). | `stress-v1.1` for interviews created from now on (`stress-v1.0` interviews keep their version), timing counts only; `timeManagement` counts reached questions only, see [INTERVIEW_LIFECYCLE_PHASE2.md](specifications/INTERVIEW_LIFECYCLE_PHASE2.md) section 11. Pauses made before this version are not recorded, so their time counts as used. |
| Rating and mastery | Implemented, **needs migration for practice rating** | `rating-v1.0` and `elo-v1.0` per [RATING_V1_SPECIFICATION.md](specifications/RATING_V1_SPECIFICATION.md); see [RATING_API.md](api/RATING_API.md). Needs `20261218000000_rating_history_sources`; until it is applied, interview rating works as before and practice is not rated. |
| Analytics and reports | Implemented | Computed on request from stored rows. |
| AI assistance | Existing, not re-verified | Needs `AI_PROVIDER` and a key; disabled answers 503. |

## Not available

- See [ROUTE_STATUS.md](ROUTE_STATUS.md) for every route in the product specification, with its status.
- Hints, public solutions, interview experiences, announcements, avatar upload, pattern prerequisites.
- AI tutor endpoints, algorithm visualizer, career readiness, project lab, interview replay and multiplayer (excluded from this phase).
- Password accounts, admin question management, company frequency data, leaderboards, notifications.
- Judging in C, C++ and Java (raw runs only).
- Swagger UI (not added, to avoid a dependency); use `/api/v1/docs` or load the YAML into any OpenAPI viewer.

## Policies

- **Rating (`rating-v1.0`, `elo-v1.0`):** one rating change per **finished question**, from its best result across all
  graded submissions. A question finishes when it is accepted, when the interview moves past it, completes, is abandoned or
  expires, or (practice) when its session ends. Interview and practice, in every mode, count; contests do not. A repeated practice question is rated again only when its score beats the best earlier one by 10 points (`practice-improvement-v1.1`), and then only the improvement is credited, rounded once on the cumulative total. Each change is
  at most 30 points; the rating stays between 400 and 3000. Interview mastery tables update at the same moment; practice does not
  update them. Rows written before the approved formula was implemented are kept and reported as `legacy-pre-v1.0`.
  Tiers: Beginner 400-999, Intermediate 1000-1399, Advanced 1400-1799, Expert 1800-2299, Elite 2300-3000. The time, runtime and
  memory factors have no benchmarks yet and are excluded (listed in the breakdown) with the other weights scaled up.
- **Practice and interview results** both count towards solved, accuracy, streak and weak areas, and both now contribute to rating.
- **Selection (`selection-v2`):** unseen questions first, then weak topics and patterns (solved below 60%), then
  closest rating, then slug. STRESS aims at the lowest rating instead.
- **Reveal rule:** an interview shows a question's content only once it has been reached; later questions appear as position and status. `GET /interviews/{id}/questions/{questionId}` answers 403 `QUESTION_NOT_REVEALED` until then.
- **Contests (`contest-v1.0`):** a problem is solved by your first accepted submission during your attempt. Score is the sum of solved points. Penalty is whole minutes from your start to each acceptance, plus 5 minutes per earlier graded failure on that problem (compile and internal errors excluded). Rank is score, then lower penalty, then earlier last acceptance, then user id. Your timer is the contest's `durationSec`, capped at its end, and a result that arrives after your deadline does not count. Contests do not change your rating.
- **Revision (`revision-v1.0`):** a solved question is due 3, 7, 14, 30 then 60 days after you last solved or revised it. There is no forgetting model.
- **Notifications** are created when an interview completes or expires, when a rating changes, and when a contest attempt is finished.
- **Data deletion** only records a request; an operator must process it.
- **Rate limits** per IP per window (default 15 minutes): 600 requests overall; 100 for sign-in, refresh and logout;
  100 for AI; 5 for the data export; 20 shared by everything that runs code (interview, practice, contest and ad-hoc runs).
- **Streaks and daily progress** use UTC days.
- The limits above are held in memory: they reset on restart and are not shared between server instances.

## Endpoint inventory (275)

### System

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/health` | no | no | none | 200: API and database health | 429 503 |
| GET | `/health/database` | no | no | none | 200: Database health | 429 503 |
| GET | `/health/execution` | no | no | none | 200: Execution provider health | 429 503 |
| GET | `/languages` | no | no | none | 200: Supported languages | 429 |
| GET | `/config` | no | no | none | 200: Public platform configuration | 429 |
| GET | `/version` | no | no | none | 200: API version | 429 |
| GET | `/openapi.json` | no | no | none | 200: This specification as JSON | none |
| GET | `/openapi.yaml` | no | no | none | 200: This specification as YAML | none |
| GET | `/docs` | no | no | none | 200: Readable endpoint list | none |
| GET | `/health/live` | no | no | none | 200: Liveness | none |
| GET | `/health/ready` | no | no | none | 200: Readiness: API, database and execution | 503 |

### Email

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/email/unsubscribe` | no | no | ?token | 200: Confirm unsubscribing from a reminder | 400 |
| POST | `/email/unsubscribe` | no | no | ?token | 200: Switch one reminder off | 400 |

### Authentication

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/auth/csrf` | no | no | none | 200: Issue a CSRF token | 429 |
| GET | `/auth/google` | no | no | none | 302: Start Google sign-in | 503 |
| GET | `/auth/google/callback` | no | no | ?state, ?code | 302: Google sign-in callback | 400 401 |
| POST | `/auth/refresh` | no | yes | none | 200: Rotate the refresh token | 401 403 429 503 |
| POST | `/auth/logout` | no | yes | none | 200: Sign out and revoke tokens | 403 429 |
| GET | `/auth/me` | yes | no | none | 200: Current user | 401 429 |
| GET | `/auth/users/me` | yes | no | none | 200: Current user (same as /auth/me) | 401 429 |
| GET | `/auth/sessions` | yes | no | none | 200: Active sign-in sessions | 401 429 |
| DELETE | `/auth/sessions/{sessionId}` | yes | yes | none | 200: Revoke one session | 401 403 404 429 |
| POST | `/auth/sessions/revoke-all` | yes | yes | none | 200: Revoke every session | 401 403 429 |
| PATCH | `/auth/users/{id}/role` | yes | yes | role | 200: Change a user's role (ADMIN) | 400 401 403 404 429 |
| GET | `/auth/users/{id}` | yes | no | none | 200: A user's profile (own, or any for ADMIN) | 401 403 404 429 |

### Users

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/users/me` | yes | no | none | 200: Profile | 401 429 |
| PATCH | `/users/me` | yes | yes | name?, bio?, avatarUrl? | 200: Update profile | 400 401 403 429 |
| GET | `/users/me/preferences` | yes | no | none | 200: Preferences | 401 429 503 |
| PATCH | `/users/me/preferences` | yes | yes | language?, theme?, editorFontSize?, defaultDurationSec?, weeklyGoal?, emailContestReminders?, emailStreakReminders?, emailAnnouncements? | 200: Update preferences | 400 401 403 429 503 |
| GET | `/users/me/statistics` | yes | no | none | 200: Account statistics | 401 429 |
| DELETE | `/users/me/avatar` | yes | yes | none | 200: Remove the avatar | 401 403 429 |
| PUT | `/users/me/preferences` | yes | yes | language?, theme?, editorFontSize?, defaultDurationSec?, weeklyGoal?, emailContestReminders?, emailStreakReminders?, emailAnnouncements? | 200: Replace preferences | 400 401 403 429 503 |
| GET | `/users/me/bookmarks` | yes | no | ?page, ?limit | 200: Bookmarked questions | 401 429 503 |
| GET | `/users/me/companies` | yes | no | none | 200: Target companies | 401 429 503 |
| PUT | `/users/me/companies` | yes | yes | companies | 200: Replace target companies | 400 401 403 422 429 503 |
| GET | `/users/me/export` | yes | no | none | 200: Download everything stored about you | 401 429 |
| DELETE | `/users/me/data` | yes | yes | none | 202: Request deletion of your data | 401 403 429 503 |
| GET | `/users/me/activity` | yes | no | ?page, ?limit | 200: Recent account activity | 401 429 |

### Question bank

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/questions` | no | no | ?topic, ?subtopic, ?pattern, ?company, ?difficulty, ?status, ?search, ?sort, ?order, ?page, ?limit | 200: List, search, filter and sort questions | 400 429 |
| GET | `/questions/topics` | no | no | none | 200: Topic hierarchy | 429 |
| GET | `/questions/subtopics` | no | no | ?topic | 200: Subtopics | 429 |
| GET | `/questions/patterns` | no | no | ?topic | 200: Patterns | 429 |
| GET | `/questions/metadata` | no | no | none | 200: Counts and filter values | 429 |
| GET | `/questions/{slug}` | no | no | none | 200: Question details | 404 429 |
| GET | `/questions/{slug}/statistics` | yes | no | none | 200: Submission counts for a question | 401 404 429 |
| GET | `/questions/{slug}/attempts` | yes | no | ?page, ?limit | 200: Your submissions for a question | 401 429 |
| GET | `/questions/{slug}/similar` | no | no | none | 200: Similar questions | 404 429 |
| POST | `/questions/{slug}/bookmark` | yes | yes | none | 201: Bookmark a question | 401 403 404 429 503 |
| DELETE | `/questions/{slug}/bookmark` | yes | yes | none | 200: Remove a bookmark | 401 403 429 503 |

### Execution

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| POST | `/execution/run` | yes | yes | language, sourceCode, stdin?, questionSlug? | 200: Run code without recording it | 400 401 403 404 422 429 502 503 |
| GET | `/execution/languages` | yes | no | none | 200: Languages the provider offers | 401 429 502 503 |

### Practice

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/practice/next` | yes | no | ?topic, ?subtopic, ?pattern, ?company, ?difficulty, ?limit | 200: Recommended next question | 401 429 |
| POST | `/practice/sessions` | yes | yes | topic?, subtopic?, pattern?, company?, difficulty? | 201: Start a practice session | 400 401 403 429 503 |
| GET | `/practice/sessions` | yes | no | ?page, ?limit | 200: Practice history | 401 429 503 |
| GET | `/practice/sessions/{id}` | yes | no | none | 200: A practice session with its submissions | 401 404 429 503 |
| POST | `/practice/sessions/{id}/end` | yes | yes | none | 200: End a practice session | 401 403 404 429 503 |
| POST | `/practice/submissions` | yes | yes | questionSlug, kind, language, sourceCode, sessionId?, idempotencyKey? | 200: RUN or SUBMIT in practice | 400 401 403 404 409 422 429 502 503 |
| GET | `/practice/submissions` | yes | no | ?page, ?limit, ?questionSlug, ?sessionId, ?kind | 200: Practice submissions | 401 429 503 |
| GET | `/practice/submissions/{id}` | yes | no | none | 200: Practice submission status and details | 401 404 429 503 |
| GET | `/practice/statistics` | yes | no | none | 200: Practice statistics | 401 429 |
| POST | `/practice/sessions/{id}/abandon` | yes | yes | none | 200: Abandon a practice session | 401 403 404 429 503 |
| GET | `/practice/sessions/{id}/summary` | yes | no | none | 200: Practice session summary | 401 404 429 503 |
| GET | `/practice/revision` | yes | no | none | 200: Revision queue | 401 429 |
| POST | `/practice/revision/{questionId}` | yes | yes | none | 201: Record a revision (questionId is the question's slug) | 401 403 404 409 429 503 |
| GET | `/practice/settings` | yes | no | none | 200: Practice settings | 401 429 503 |
| PUT | `/practice/settings` | yes | yes | topic?, subtopic?, pattern?, company?, difficulty?, sessionSize? | 200: Replace practice settings | 400 401 403 429 503 |

### Interviews

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| POST | `/interviews` | yes | yes | mode, durationSec?, companySlug? | 201: Create an interview | 400 401 403 409 422 429 |
| GET | `/interviews` | yes | no | ?page, ?limit, ?mode, ?status | 200: Interview history | 400 401 429 |
| GET | `/interviews/{id}` | yes | no | none | 200: Interview details | 401 404 429 |
| GET | `/interviews/{id}/active-question` | yes | no | none | 200: The question being worked on | 401 404 429 |
| POST | `/interviews/{id}/start` | yes | yes | none | 200: Start interview | 401 403 404 409 429 |
| POST | `/interviews/{id}/pause` | yes | yes | none | 200: Pause interview | 401 403 404 409 429 |
| POST | `/interviews/{id}/resume` | yes | yes | none | 200: Resume interview | 401 403 404 409 429 |
| POST | `/interviews/{id}/next` | yes | yes | none | 200: Next question | 401 403 404 409 429 |
| POST | `/interviews/{id}/complete` | yes | yes | none | 200: Complete interview | 401 403 404 409 429 |
| POST | `/interviews/{id}/abandon` | yes | yes | none | 200: Abandon interview | 401 403 404 409 429 |
| GET | `/interviews/{id}/summary` | yes | no | none | 200: Adaptive session summary | 401 404 429 |
| GET | `/interviews/{id}/questions` | yes | no | none | 200: Question sequence | 401 404 429 |
| GET | `/interviews/{id}/questions/{questionId}` | yes | no | none | 200: One interview question | 401 403 404 429 |
| POST | `/interviews/{id}/questions/{questionId}/skip` | yes | yes | none | 200: Skip the question being worked on | 401 403 404 409 429 |
| POST | `/interviews/{id}/questions/{questionId}/return` | yes | yes | none | 200: Return to a skipped question | 401 403 404 409 429 |
| PUT | `/interviews/{id}/questions/{questionId}/snapshot` | yes | yes | language, sourceCode | 200: Save the latest editor contents | 400 401 403 404 409 429 503 |
| GET | `/interviews/{id}/timer` | yes | no | none | 200: Authoritative timer | 401 404 429 |

### Reports

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/interviews/{id}/report` | yes | no | none | 200: Report of a finished interview | 401 404 409 429 |
| GET | `/interviews/{id}/stress` | yes | no | none | 200: Stress and time measures of a finished interview | 401 404 409 429 |
| GET | `/reports` | yes | no | ?page, ?limit | 200: Finished interviews and their reports | 401 429 |
| GET | `/reports/{interviewId}` | yes | no | none | 200: Report detail | 401 404 409 429 |
| POST | `/reports/{interviewId}/export` | yes | yes | format? | 200: Download a report | 400 401 403 404 409 429 |

### Submissions

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| POST | `/submissions` | yes | yes | interviewQuestionId, kind, language, sourceCode, idempotencyKey? | 200: RUN or SUBMIT in an interview | 400 401 403 404 409 422 429 502 503 |
| GET | `/submissions` | yes | no | ?page, ?limit, ?interviewId, ?interviewQuestionId, ?kind | 200: Your interview submissions | 400 401 429 |
| GET | `/submissions/{id}` | yes | no | none | 200: Submission status and details | 401 404 429 |

### Rating and mastery

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/ratings/current` | yes | no | none | 200: Current rating | 401 429 |
| GET | `/ratings/me` | yes | no | none | 200: Profile rating, tier and recent changes | 401 429 |
| GET | `/ratings/breakdown` | yes | no | ?historyId | 200: Factor-level breakdown of a rating change | 400 401 404 429 |
| GET | `/ratings/history` | yes | no | ?page, ?limit | 200: Rating changes, newest first | 401 429 |
| GET | `/mastery` | yes | no | ?level | 200: Mastery by topic, subtopic or pattern | 401 429 |
| GET | `/mastery/insights` | yes | no | none | 200: Strengths, weaknesses and revision areas | 401 429 |

### Analytics

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/analytics/dashboard` | yes | no | none | 200: Dashboard summary | 401 429 |
| GET | `/analytics/topics` | yes | no | none | 200: Performance by topic, subtopic and pattern | 401 429 |
| GET | `/analytics/difficulty` | yes | no | none | 200: Difficulty distribution | 401 429 |
| GET | `/analytics/progress` | yes | no | ?days | 200: Activity and rating by day | 401 429 |
| GET | `/analytics/time` | yes | no | none | 200: Time spent on interview questions | 401 429 |
| GET | `/leagues` | yes | no | none | 200: The leagues and their rating ranges | 401 429 |
| GET | `/badges/me` | yes | no | none | 200: Your league, peak league and badges | 401 429 |
| GET | `/analytics/activity` | yes | no | ?days, ?tz | 200: Your activity calendar | 401 429 |
| GET | `/analytics/skills` | yes | no | none | 200: Topic by difficulty matrix | 401 429 |
| GET | `/analytics/consistency` | yes | no | ?weeks | 200: Weekly activity | 401 429 |

### Adaptive

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/recommendations` | yes | no | none | 200: Recommended questions and focus areas | 401 429 |

### Company preparation

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/companies` | no | no | none | 200: Companies with stored questions | 429 |
| GET | `/companies/{slug}` | no | no | none | 200: Company details and topic distribution | 404 429 |
| GET | `/companies/{slug}/questions` | no | no | ?page, ?limit | 200: Company question collection | 404 429 |
| GET | `/companies/{slug}/readiness` | yes | no | none | 200: Readiness, overall and by topic | 401 404 429 |
| GET | `/companies/{slug}/history` | yes | no | none | 200: Past company interviews | 401 429 |

### AI assistance

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| POST | `/ai/explain` | yes | no | kind, context?, question? | 200: Explain an error or concept | 400 401 429 502 503 |
| POST | `/ai/review` | yes | no | language, sourceCode, statement? | 200: Review code | 400 401 429 502 503 |

### Notifications

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/activity` | yes | no | ?page, ?limit | 200: Activity feed (same data as /users/me/activity) | 401 429 |
| GET | `/notifications` | yes | no | ?page, ?limit, ?unread | 200: Notifications | 401 429 503 |
| GET | `/notifications/unread-count` | yes | no | none | 200: Unread count | 401 429 503 |
| POST | `/notifications/read-all` | yes | yes | none | 200: Mark all read | 401 403 429 503 |
| PATCH | `/notifications/{id}/read` | yes | yes | none | 200: Mark one read | 401 403 404 429 503 |
| DELETE | `/notifications/{id}` | yes | yes | none | 200: Delete a notification | 401 403 404 429 503 |

### Voice interview

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/voice-interviews/config` | yes | no | none | 200: Availability, limits and the consent text | 401 429 |
| GET | `/voice-interviews/active` | yes | no | none | 200: The interview in progress, if any | 401 429 |
| POST | `/voice-interviews/resume` | yes | yes | none | 200: Read the text of a PDF resume | 400 401 403 429 |
| POST | `/voice-interviews` | yes | yes | targetRole, level, jobDescription?, resumeText, consent | 201: Start an interview | 400 401 403 409 429 502 503 |
| GET | `/voice-interviews/{id}` | yes | no | none | 200: An interview and its transcript | 401 404 429 |
| POST | `/voice-interviews/{id}/turns` | yes | yes | clientTurnId, text | 200: Send the candidate's answer | 400 401 403 404 409 429 502 503 |
| POST | `/voice-interviews/{id}/turns/stream` | yes | yes | clientTurnId, text | 200: Send the candidate's answer and hear the reply as it is written | 400 401 403 404 409 429 502 503 |
| POST | `/voice-interviews/{id}/code-events` | yes | yes | event, language, sourceCode | 200: Send live code to the interviewer | 400 401 403 404 409 429 |
| POST | `/voice-interviews/{id}/speak` | yes | yes | text | 200: The interviewer's line as speech (audio/wav) | 400 401 403 404 429 502 503 |
| POST | `/voice-interviews/{id}/finish` | yes | yes | none | 200: End the interview and get the report | 401 403 404 409 429 |
| GET | `/voice-interviews/{id}/report` | yes | no | none | 200: A finished interview's report | 401 404 409 429 |
| DELETE | `/voice-interviews/{id}` | yes | yes | none | 200: Delete an interview with its transcript and report | 401 403 429 |

### Topics and knowledge graph

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/topics` | no | no | none | 200: All topics with their subtopics and patterns | 429 |
| GET | `/topics/{slug}` | no | no | none | 200: Topic details | 404 429 |
| GET | `/topics/{slug}/subtopics` | no | no | none | 200: A topic's subtopics | 404 429 |
| GET | `/topics/{slug}/questions` | no | no | ?page, ?limit | 200: Questions in a topic | 404 429 |
| GET | `/patterns` | no | no | none | 200: All patterns | 429 |
| GET | `/patterns/{slug}` | no | no | none | 200: Pattern details | 404 429 |
| GET | `/patterns/{slug}/questions` | no | no | ?page, ?limit | 200: Questions using a pattern | 404 429 |
| GET | `/knowledge-graph` | no | no | ?questions | 200: The stored taxonomy as nodes and edges | 429 |
| GET | `/knowledge-graph/user` | yes | no | none | 200: The graph with your mastery | 401 429 |
| GET | `/knowledge-graph/path` | yes | no | none | 200: Recommended learning path | 401 429 |
| GET | `/knowledge-graph/nodes/{id}` | no | no | none | 200: Node details | 404 429 |
| GET | `/knowledge-graph/nodes/{id}/neighbors` | no | no | none | 200: Connected nodes | 404 429 |

### Contests

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/contests` | no | no | ?page, ?limit, ?phase, ?company | 200: Published contests | 429 503 |
| GET | `/contests/upcoming` | no | no | ?page, ?limit | 200: Upcoming contests | 429 503 |
| GET | `/contests/active` | no | no | ?page, ?limit | 200: Contests running now | 429 503 |
| GET | `/contests/{id}` | no | no | none | 200: Contest details (id or slug) | 404 429 503 |
| POST | `/contests/from-company` | yes | yes | companySlug, title?, slug?, startsAt, endsAt, durationSec, problemCount?, publish?, dryRun? | 201: Create a company contest from the company data (ADMIN) | 400 401 403 404 409 422 429 |
| POST | `/contests` | yes | yes | slug, title, description?, companySlug?, startsAt, endsAt, durationSec, problems | 201: Create a draft contest (ADMIN) | 400 401 403 409 422 429 |
| POST | `/contests/{id}/publish` | yes | yes | none | 200: Publish a draft (ADMIN) | 401 403 404 409 429 |
| POST | `/contests/{id}/register` | yes | yes | none | 201: Register | 401 403 404 409 429 |
| DELETE | `/contests/{id}/register` | yes | yes | none | 200: Cancel registration (before it starts) | 401 403 404 409 429 |
| POST | `/contests/{id}/start` | yes | yes | none | 201: Start your attempt | 401 403 404 409 429 |
| GET | `/contests/{id}/attempt` | yes | no | none | 200: Your attempt | 401 404 429 |
| GET | `/contests/{id}/problems` | yes | no | none | 200: Contest problems | 401 403 404 429 |
| POST | `/contests/{id}/submit` | yes | yes | questionSlug, language, sourceCode, idempotencyKey? | 200: Submit a solution | 400 401 403 404 409 422 429 502 503 |
| POST | `/contests/{id}/finish` | yes | yes | none | 200: Finish your attempt early | 401 403 404 429 |
| GET | `/contests/{id}/leaderboard` | yes | no | ?page, ?limit | 200: Leaderboard | 401 404 429 |
| GET | `/contests/{id}/result` | yes | no | none | 200: Your result | 401 404 409 429 |
| GET | `/users/me/contests` | yes | no | ?page, ?limit | 200: Your contest history | 401 429 503 |

### Stress

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| POST | `/interviews/{id}/monitoring/acknowledge` | yes | yes | disclosureVersion, acknowledged | 200: Acknowledge the focus-monitoring disclosure | 400 401 403 404 409 429 |
| POST | `/interviews/{id}/behavior-events` | yes | yes | events | 200: Report a batch of browser focus events | 400 401 403 404 409 413 429 503 |
| GET | `/interviews/{id}/behavior-events` | yes | no | ?page, ?limit | 200: Your reported focus events | 400 401 404 409 429 503 |
| GET | `/interviews/{id}/behavior-summary` | yes | no | none | 200: Focus events, warnings and Focus Score | 401 404 409 429 503 |
| GET | `/interviews/{id}/stress/metrics` | yes | no | none | 200: The five independent Stress scores | 401 404 409 429 |
| GET | `/interviews/{id}/stress/report` | yes | no | none | 200: Complete Stress report | 401 404 409 429 |
| GET | `/stress/config` | no | no | none | 200: Stress session configuration and metric definitions | 429 |
| GET | `/stress/analytics` | yes | no | none | 200: Stress measures across sessions | 401 429 |
| GET | `/analytics/pressure` | yes | no | none | 200: Same as /stress/analytics | 401 429 |

### AI

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/interviews/{id}/ai-evaluation` | yes | no | none | 200: AI evaluation of a finished interview | 401 404 409 429 503 |
| POST | `/interviews/{id}/ai-evaluation/retry` | yes | yes | none | 200: Retry a failed AI evaluation | 401 403 404 409 429 503 |
| GET | `/questions/{slug}/ai-analysis` | yes | no | none | 200: Your latest practice analysis for a question | 401 404 429 |
| POST | `/questions/{slug}/ai-analysis` | yes | yes | none | 200: Request a short analysis of your latest practice submission | 401 403 404 409 429 503 |

### Leaderboard

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/leaderboard` | yes | no | none | 200: The public ranking | 400 401 429 503 |
| GET | `/leaderboard/users/{id}` | yes | no | ?tz | 200: The public profile of someone on the leaderboard | 400 401 404 429 503 |
| GET | `/leaderboard/me` | yes | no | none | 200: Your place on the leaderboard | 401 429 503 |
| GET | `/users/me/leaderboard-preference` | yes | no | none | 200: Your leaderboard visibility and name | 401 429 503 |
| PATCH | `/users/me/leaderboard-preference` | yes | yes | none | 200: Hide or show yourself, or choose your leaderboard name | 400 401 403 409 429 503 |

### Admin

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/admin/stress/config` | yes | no | none | 200: Effective Stress settings (read-only) | 401 403 429 |
| GET | `/admin/ai/config` | yes | no | none | 200: Effective AI settings and usage (read-only) | 401 403 429 |
| GET | `/admin/evaluations/{id}` | yes | no | none | 200: Inspect an AI evaluation's metadata | 401 403 404 429 |
| POST | `/admin/evaluations/{id}/retry` | yes | yes | none | 200: Retry a failed AI evaluation | 401 403 404 409 429 503 |
| GET | `/admin/settings` | yes | no | none | 200: Runtime switches and where each value comes from | 401 403 429 |
| PUT | `/admin/settings/{key}` | yes | yes | value, reason? | 200: Change a runtime switch | 400 401 403 404 429 |
| GET | `/admin/audit` | yes | no | ?page, ?limit, ?actor, ?action, ?targetType, ?targetId, ?from, ?to | 200: Search the audit trail | 400 401 403 429 |
| GET | `/admin/audit/export` | yes | no | ?actor, ?action, ?targetType, ?from, ?to | 200: Export the audit trail as CSV | 400 401 403 |
| GET | `/admin/users` | yes | no | ?page, ?limit, ?search, ?role, ?status, ?sort | 200: Search users | 400 401 403 429 |
| GET | `/admin/users/{id}` | yes | no | none | 200: Inspect one user | 401 403 404 429 |
| PATCH | `/admin/users/{id}/role` | yes | yes | role, reason | 200: Change a user's role | 400 401 403 404 409 429 |
| POST | `/admin/users/{id}/suspend` | yes | yes | reason | 200: Suspend a user | 400 401 403 404 409 429 |
| POST | `/admin/users/{id}/restore` | yes | yes | reason | 200: Restore a suspended user | 400 401 403 404 409 429 |
| GET | `/admin/contests` | yes | no | ?page, ?limit, ?status, ?phase, ?search | 200: List contests of every status | 400 401 403 429 |
| GET | `/admin/contests/{id}` | yes | no | none | 200: One contest with its problems and counts | 401 403 404 429 |
| GET | `/admin/contests/{id}/registrations` | yes | no | ?page, ?limit | 200: Registrations | 401 403 404 429 |
| GET | `/admin/contests/{id}/leaderboard` | yes | no | ?page, ?limit | 200: Full leaderboard including disqualified entrants | 401 403 404 429 |
| GET | `/admin/contests/{id}/flags` | yes | no | none | 200: Abuse signals | 401 403 404 429 |
| PATCH | `/admin/contests/{id}` | yes | yes | title?, description?, slug?, companySlug?, startsAt?, endsAt?, durationSec? | 200: Edit a draft contest | 400 401 403 404 409 422 429 |
| PUT | `/admin/contests/{id}/problems` | yes | yes | problems | 200: Replace and order a draft's problems | 400 401 403 404 409 422 429 |
| DELETE | `/admin/contests/{id}` | yes | yes | reason | 200: Delete a draft contest | 400 401 403 404 409 429 |
| POST | `/admin/contests/{id}/publish` | yes | yes | none | 200: Publish a draft contest | 401 403 404 409 422 429 |
| POST | `/admin/contests/{id}/cancel` | yes | yes | reason | 200: Cancel a published contest | 400 401 403 404 409 429 |
| POST | `/admin/contests/{id}/disqualify` | yes | yes | userId, reason | 201: Disqualify a participant | 400 401 403 404 409 429 |
| POST | `/admin/contests/{id}/reinstate` | yes | yes | userId, reason | 200: Reinstate a disqualified participant | 400 401 403 404 429 |
| GET | `/admin/questions` | yes | no | ?page, ?limit, ?search, ?status, ?difficulty, ?topic, ?company | 200: Search questions of every status | 400 401 403 429 |
| GET | `/admin/questions/{slug}` | yes | no | none | 200: One question with every test and the reference solution | 401 403 404 429 |
| PATCH | `/admin/questions/{slug}` | yes | yes | title?, statement?, constraints?, difficulty?, rating?, rarity?, expectedTimeComplexity?, expectedSpaceComplexity?, interviewerIntent?, concepts?, commonMistakes?, edgeCaseConcepts? | 200: Edit a question's text and metadata | 400 401 403 404 429 |
| PUT | `/admin/questions/{slug}/tests` | yes | yes | tests, reason | 200: Replace a question's tests | 400 401 403 404 409 429 |
| POST | `/admin/questions/{slug}/tests` | yes | yes | hidden?, input, expected, reason? | 201: Add one test | 400 401 403 404 409 422 429 |
| PATCH | `/admin/questions/{slug}/tests/{id}` | yes | yes | hidden?, input?, expected?, reason? | 200: Change one test or its visibility | 400 401 403 404 409 429 |
| GET | `/admin/companies/{slug}/questions` | yes | no | none | 200: A company's questions, most often asked first | 401 403 404 429 |
| PUT | `/admin/questions/{slug}/reference` | yes | yes | solutions, reason | 200: Replace the reference solution | 400 401 403 404 429 |
| POST | `/admin/questions/{slug}/validate` | yes | yes | none | 200: Run the reference solution against every test | 401 403 404 422 429 502 503 |
| POST | `/admin/questions/{slug}/publish` | yes | yes | none | 200: Publish a question | 401 403 404 409 429 |
| POST | `/admin/questions/{slug}/unpublish` | yes | yes | reason | 200: Return a question to draft | 400 401 403 404 409 429 |
| POST | `/admin/questions/{slug}/archive` | yes | yes | reason | 200: Archive a question | 400 401 403 404 409 429 |
| GET | `/admin/companies` | yes | no | ?page, ?limit, ?search | 200: Search companies | 400 401 403 429 |
| GET | `/admin/companies/{slug}` | yes | no | none | 200: One company with its questions | 401 403 404 429 |
| PATCH | `/admin/companies/{slug}` | yes | yes | name, reason? | 200: Rename a company | 400 401 403 404 409 429 |
| GET | `/admin/imports` | yes | no | ?page, ?limit, ?kind | 200: Import history | 400 401 403 429 |
| GET | `/admin/ai/usage` | yes | no | ?range | 200: AI and voice usage | 400 401 403 429 |
| GET | `/admin/failures` | yes | no | ?page, ?limit, ?code | 200: Failed AI evaluations | 400 401 403 429 |
| POST | `/admin/announcements` | yes | yes | title, body, audience, dryRun?, expectedRecipients? | 201: Count or send an in-app announcement | 400 401 403 409 422 429 |
| GET | `/admin/email` | yes | no | none | 200: Email setup, today's allowance and past sends | 401 403 429 |
| POST | `/admin/email` | yes | yes | id, subject, message, audience, test?, dryRun?, expectedRecipients? | 202: Count, test or send an email to users | 400 401 403 409 422 429 502 503 |
| GET | `/admin/content` | yes | no | none | 200: Content counts for each mode | 401 403 429 |
| GET | `/admin/content/{track}/items` | yes | no | none | 200: Questions of a mode, with answers | 401 403 404 429 |
| POST | `/admin/content/{track}/import` | yes | yes | questions?, passages?, resources?, papers?, apply | 200: Check or import content files | 400 401 403 404 429 |
| POST | `/admin/content/{track}/publish` | yes | yes | none | 200: Publish every draft in a mode | 401 403 404 429 |
| PUT | `/admin/content/items/{id}` | yes | yes | status | 200: Publish, unpublish or archive one question | 400 401 403 404 429 |
| PUT | `/admin/content/{track}` | yes | yes | enabled | 200: Open or close a mode | 400 401 403 404 429 |
| GET | `/admin/announcements` | yes | no | ?page, ?limit | 200: Past announcements | 401 403 429 |
| GET | `/admin/site/overview` | yes | no | ?range | 200: Visitors, sessions and views with the previous period | 400 401 403 429 |
| GET | `/admin/site/timeseries` | yes | no | ?range, ?metric, ?interval | 200: A metric over time | 400 401 403 429 |
| GET | `/admin/site/pages` | yes | no | ?range, ?limit | 200: Top pages | 400 401 403 429 |
| GET | `/admin/site/apps` | yes | no | ?range | 200: App usage | 400 401 403 429 |
| GET | `/admin/site/referrers` | yes | no | ?range | 200: Where visitors came from | 400 401 403 429 |
| GET | `/admin/site/geo` | yes | no | ?range | 200: Visitors by country | 400 401 403 429 |
| GET | `/admin/site/devices` | yes | no | ?range | 200: Devices, browsers and systems | 400 401 403 429 |
| GET | `/admin/site/realtime` | yes | no | none | 200: Activity in the last five minutes | 401 403 429 |
| GET | `/admin/site/funnels` | yes | no | ?range | 200: Signup, voice interview and contest funnels | 400 401 403 429 |
| GET | `/admin/site/retention` | yes | no | none | 200: Weekly visitor retention | 401 403 429 |
| GET | `/admin/site/performance` | yes | no | ?range | 200: Core Web Vitals | 400 401 403 429 |
| GET | `/admin/site/performance/api` | yes | no | ?range | 200: API latency and AI call timing | 400 401 403 429 |
| GET | `/admin/site/errors` | yes | no | ?page, ?limit, ?route, ?sort | 200: Grouped browser errors | 400 401 403 429 |
| GET | `/admin/site/errors/{hash}` | yes | no | none | 200: One error group | 401 403 404 429 |
| GET | `/admin/users/{id}/journey` | yes | no | none | 200: One user's recent activity | 401 403 404 429 |
| GET | `/admin/site/storage` | yes | no | none | 200: Size of every analytics table and the retention limits | 401 403 429 |

### Site analytics

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| POST | `/telemetry/events` | no | no | visitorId?, sessionId?, events | 204: Send analytics events | 413 429 |

### Learning modes

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/tracks` | yes | no | none | 200: Modes open to you, with rating and progress | 401 429 |
| GET | `/tracks/{track}` | yes | no | none | 200: Topics of a mode with progress | 401 404 429 |
| GET | `/tracks/{track}/skills/{skill}` | yes | no | none | 200: A topic: resources and questions, without answers | 401 404 429 |
| POST | `/items/{id}/attempts` | yes | yes | response, idempotencyKey, timeSpentSec? | 200: Check one answer | 400 401 403 404 409 429 |
| GET | `/tracks/{track}/papers` | yes | no | none | 200: Mock tests and company papers | 401 404 429 |
| POST | `/papers/{id}/sessions` | yes | yes | none | 201: Start a timed test | 401 403 404 409 422 429 |
| GET | `/paper-sessions/{id}` | yes | no | none | 200: A test in progress: current section and time left | 401 404 429 |
| PUT | `/paper-sessions/{id}/answers/{itemId}` | yes | yes | response, marked | 200: Save an answer | 400 401 403 404 409 429 |
| POST | `/paper-sessions/{id}/next-section` | yes | yes | section | 200: Close the current section | 400 401 403 404 429 |
| POST | `/paper-sessions/{id}/submit` | yes | yes | none | 200: Finish a test | 401 403 404 429 |
| GET | `/paper-sessions/{id}/result` | yes | no | none | 200: Score and review, after submitting | 401 404 409 429 |

### Skill DNA

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/intelligence/profile` | yes | no | none | 200: Overall profile | 401 429 |
| GET | `/intelligence/skill-dna` | yes | no | none | 200: Signals with evidence and confidence | 401 429 |
| GET | `/intelligence/topics` | yes | no | none | 200: Topic mastery with confidence | 401 429 |
| GET | `/intelligence/patterns` | yes | no | none | 200: Pattern mastery with confidence | 401 429 |
| GET | `/intelligence/weaknesses` | yes | no | none | 200: Weaknesses | 401 429 |
| GET | `/intelligence/strengths` | yes | no | none | 200: Strengths | 401 429 |
| GET | `/intelligence/trends` | yes | no | ?weeks | 200: Weekly accuracy and rating | 401 429 |
| GET | `/intelligence/insights` | yes | no | none | 200: Statements generated from your numbers | 401 429 |

### Focus

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/focus/sessions` | yes | no | ?page, ?limit, ?status | 200: Focus history | 401 429 503 |
| POST | `/focus/sessions` | yes | yes | plannedSec, label?, questionSlug? | 201: Start a focus session | 400 401 403 404 409 429 503 |
| GET | `/focus/sessions/{id}` | yes | no | none | 200: Focus session | 401 404 429 503 |
| POST | `/focus/sessions/{id}/complete` | yes | yes | none | 200: Complete a focus session | 401 403 404 409 429 503 |
| POST | `/focus/sessions/{id}/abandon` | yes | yes | none | 200: Abandon a focus session | 401 403 404 409 429 503 |
| GET | `/focus/analytics` | yes | no | ?days | 200: Focus statistics | 401 429 503 |
