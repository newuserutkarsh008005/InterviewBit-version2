# Phase 9: backend requirements (for the backend team)

The frontend made no backend changes. Everything below is something the Phase 9 screens could use but the API does not provide today. Where an API is missing, the UI says so or leaves the figure out; it does not invent one.

## Integration status against the code in the working tree
| Screen | Endpoints used | Notes |
|---|---|---|
| AI assistant (Code Studio) | `POST /ai/explain`, `POST /ai/review` | Stateless; see gaps below |
| Skill DNA | `GET /intelligence/skill-dna`, `/profile`, `/topics`, `/patterns`, `/strengths`, `/weaknesses`, `/trends` | |
| Recommendations | `GET /recommendations`, `GET /knowledge-graph/path`, `GET /practice/revision`, `POST /practice/revision/:slug`, `GET /mastery/insights`, `POST /practice/sessions` | Learning path and spaced revision queue are the server's; "practise" starts a practice session filtered by topic or pattern |
| Developer Twin | `GET /intelligence/insights`, `/weaknesses`, `GET /practice/submissions`, `GET /submissions`, `GET /stress/analytics`, `GET /focus/analytics` | |
| Deep Work | `POST /focus/sessions`, `GET /focus/sessions`, `POST /focus/sessions/:id/complete\|abandon`, `GET /focus/analytics` | Local record kept for what the server cannot store |
| Achievements | `GET /analytics/dashboard`, `/analytics/difficulty`, `/analytics/progress`, `/mastery/insights`, `GET /users/me/statistics`, `GET /stress/analytics`, `GET /focus/analytics` | Milestones computed in the app |
| Algorithm Visualizer | none | Frontend only |

The backend instance that was running while this phase was tested (port 4000) is an older build. It answers `/ai/explain`, `/recommendations` and `/mastery/insights`, but returns 404 for `/intelligence/*`, `/focus/*` and `/stress/*`. Those screens need the current backend running to show live data. Signed-in behavior could not be checked against any real backend, because sign-in is Google OAuth; it was tested against mocked responses shaped from the route code.

## AI assistant
1. **No hint API.** The frontend asks for "hint 1 of 3" in words inside the `question` field. The server cannot enforce levels, cannot prevent a solution leaking into level 1 to 3, and cannot record that hints were used. Needed: `POST /questions/:slug/hints` with `{ level }`, server-enforced progression, and a stored hint-usage record. Skill DNA reports `hintDependency` as not measured because nothing is recorded.
2. **No solution endpoint.** The "worked solution" step is a free-text AI request. Needed: a curated or reviewed solution resource per problem, with reveal tracking.
3. **No conversation or streaming.** Each call is stateless; the frontend resends prior hints in `context`. A conversation endpoint with streaming would remove that and the 10,000 character context limit workaround (the frontend trims code, never the problem or the last run).
4. **No selection parameters.** Selected code and line numbers are inlined in `context`. A structured field (`selection: { startLine, endLine, text }`) would be cleaner.
5. **`/ai/review` returns free text.** A structured response (complexity, issues, suggestions) would let the UI show optimization suggestions as a list.
6. **Availability is learned by failing.** `AI_DISABLED` (503) is only discovered after a call. Needed: `GET /ai/status` (enabled, rate limit remaining).
7. **Interview integrity is client-side only.** The panel is not offered in interviews, but the server does not refuse `/ai/*` while the user has an `ACTIVE` interview. It should.

## Skill DNA and recommendations
1. **Patterns are not nested under topics** in `/intelligence/*`; the frontend joins them with `/questions/topics`. A hierarchy in one response would avoid the join.
2. **Only attempted groups are returned**; unattempted topics are derived by the frontend from the bank. Fine, but a flag on the response would make that explicit.
3. **Solving speed is interviews only** (`timeEfficiency`). Practice time is not recorded, so a typical user's speed is "no evidence".
4. **No per-topic history.** Trends are global weekly figures. Per-topic or per-pattern mastery over time is not available, so topic-level improvement cannot be shown.
5. **`GET /recommendations` takes no parameters.** It always returns five problems. Needed: `limit`, `topic`, `pattern`, and an explicit difficulty-progression field (what level to try next and why). `GET /knowledge-graph/path` gives a pattern-level order, but its problems are ranked by closeness to your rating, not by a difficulty ladder. The frontend shows the server's order and reasons and does not compute a progression itself.
6. **Revision is per problem, not per topic.** `GET /practice/revision` (revision-v1.0) schedules solved problems at fixed intervals and the UI uses it as is. There is no forgetting model, no per-topic or per-pattern revision plan, and no revision *session* concept: "Start revision session" on a weak topic is an ordinary practice session. Marking a problem revised is manual (`POST /practice/revision/:slug`); solving it again in practice or Code Studio does not count.
7. **`complexityChoices` is not measured**; nothing analyses or records solution complexity.

## Developer Twin
1. **Interview submissions carry no `questionSlug`**, so interview failures cannot be tied to a problem. Add the slug to `GET /submissions` rows.
2. **No aggregate for mistakes or habits.** The frontend fetches the latest 100 practice and 100 interview submissions and counts verdicts, hours of day and languages itself, so its figures cover recent activity only. Needed: `GET /analytics/mistakes?days=` (verdict breakdown, failures by topic and pattern) and `GET /analytics/habits?days=&tz=` (hour and weekday distribution).
3. **Execution runs are not stored.** Runs from Code Studio's "Run tests" go to `/execution/run` and leave no record, so "tests run before submitting" cannot be measured.

## Deep Work
1. **Sessions store only planned and actual length.** Runs, tests and submissions made during a session are counted in the browser. Needed: link submissions to a focus session (`focusSessionId`) or accept session events.
2. **Sessions never expire.** An `ACTIVE` session whose page was closed stays active forever and blocks every new one with `409 FOCUS_SESSION_ACTIVE`. The frontend resumes it, but the server should expire it after `plannedSec` plus a grace period, like interviews.
3. **`actualSec` is wall-clock.** Completing a session a day late records a day of focus. It should be capped at `plannedSec` or accept a client-reported value.
4. **No `GET /focus/sessions/active`.** The frontend lists 50 sessions and looks for `ACTIVE`.
5. **No pause.**

## Developer XP and achievements
There is no XP, level, points, badge, achievement, leaderboard or earned-history API. The frontend therefore:
- shows no XP or level, and says XP is unavailable;
- computes milestones from existing statistics (solved, streak, interviews, topics mastered, focus and stress sessions) with the rule printed under each, and shows no earned dates.

Needed for a real feature: `GET /achievements` (catalogue with rules), `GET /users/me/achievements` (earned, with timestamps), `GET /users/me/xp` (total, level, history), and a notification when one is earned (`/notifications` already exists). If the server defines the catalogue, the frontend's local milestone table should be removed in favor of it.
Completed-interview counts come from `GET /users/me/statistics` (`interviews.COMPLETED`).

## Not a backend matter
The Algorithm Visualizer is entirely client-side: the algorithms are implemented and executed in the browser, and no API is needed.
