# Admin Console and Site Analytics: backend and frontend plan

Status: plan only. Nothing here is built yet. Decisions that need a yes or no are in section 9.

## 1. Goals
1. Give administrators one place to run the product: contests, questions, users, companies, AI and voice, announcements, failures.
2. Record every admin action in an audit log.
3. Measure the site: who visits, which pages and apps they use, how fast it is, where it breaks. First-party only, no third-party trackers.

## 2. What already exists (so we build on it, not around it)
- `UserRole` (`CANDIDATE`, `ADMIN`) and `requireRole("ADMIN")`. Admin routes today: stress config, AI config, view and retry an AI evaluation.
- `User.status`. The auth middleware already rejects any user whose status is not `ACTIVE` (401), so suspending an account works as soon as something sets the status.
- Contest backend: create, publish, register, attempt, submit, leaderboard, result, and `POST /contests/from-company`.
- Notifications table and a `notify` helper.
- Question, Company and QuestionCompany tables, and the importer commands (`questions:import`, `companies:import`).
- `/analytics/*` already means the learner's own statistics. Site analytics therefore lives under `/admin/site/*` and `/telemetry/*`, never `/analytics/*`.
- Frontend: InterviewBit OS (apps in `os/desktop/apps.ts`, windows, menubar), `recharts` already installed.

## 3. Access model
- Server enforces everything. Hiding a menu item is only a convenience.
- First admin comes from a terminal command: `npm run admin:grant -- <email|userId> [--revoke] --yes`. It names the database host before it acts, writes an audit row with actor `cli`, and refuses to remove the last admin.
- After that, admins can grant or remove admin in the app. Nobody can change their own role. The last admin can never be demoted or suspended.
- Every admin write: CSRF protected, rate limited, validated, and writes one audit row in the same transaction as the change.
- Destructive actions need a typed reason. Nothing is hard deleted by default: unpublish, cancel, suspend instead. The one exception is deleting a draft contest.

## 4. Backend plan

### 4.1 Foundation
| Piece | Detail |
|---|---|
| `AdminAuditLog` table | `id, actorId (null for cli), action, targetType, targetId, summary, before json, after json, reason, createdAt`. Index on `(createdAt)`, `(targetType, targetId)`, `(actorId)`. Append only: no update or delete route exists. |
| `audit()` helper | One function every admin route calls inside its transaction. Secrets, tokens, resume text and source code are never put in `before` or `after`. |
| `AppSetting` table | `key, value json, updatedBy, updatedAt`. Runtime switches (voice interviews on or off, contests on or off, site analytics on or off). Read with a 30 second cache. Environment variables stay the default. |
| `admin:grant` CLI | As described in section 3. |
| Admin router | `createAdminRouter` extended. One shared guard: `auth` then `requireRole("ADMIN")` then, for writes, `csrf`. |

### 4.2 Admin features (the list you approved)
All paths are under `/api/v1/admin`.

**1. Contest manager**
- `GET /contests` (every status, with registrations and attempts counts), `GET /contests/:id` (problems, registrations, leaderboard).
- `POST /contests/from-company` already exists. Add `dryRun: true` so the screen previews the selection before anything is created.
- Draft editing: `PATCH /contests/:id` (title, description, window), `PUT /contests/:id/problems` (add, remove, reorder, points), `DELETE /contests/:id` (drafts only).
- `POST /contests/:id/cancel` for a published contest, with a reason and a notification to registrants. Cancelled contests keep their data.
- `GET /contests/:id/registrations`, `GET /contests/:id/leaderboard` (the existing leaderboard, admin view).

**2. Question manager**
- `GET /questions` (all statuses, search, topic, difficulty, status, "has companies", "never solved"), with counts of submissions, solves and companies.
- `GET /questions/:slug` full record including hidden tests and the reference solution (admin only; never part of any public response).
- `POST /questions/:slug/publish|unpublish|archive`.
- `PATCH /questions/:slug` for title, statement, constraints, difficulty, rating, topic, subtopic, pattern.
- Test cases: add, edit, hide or show a case. Changing tests of a question used by a live or upcoming contest is blocked with a clear error.
- `POST /questions/:slug/validate`: run the reference solution against every test (Python and JavaScript) through the real judge and report pass or fail per case. Publishing from the screen requires a passing validation.
- Every edit stores a before and after diff in the audit log.

**3. Users**
- `GET /users` (search by name or email, role, status, joined date, last active), `GET /users/:id` (profile, rating, counts, recent activity, sessions; never password hashes or tokens).
- `PATCH /users/:id/role` (with the last-admin and no-self-change rules).
- `POST /users/:id/suspend` and `/restore`, with a reason. Suspending also revokes the user's refresh sessions so access ends at once.

**4. Audit log**
- `GET /audit` with filters (actor, action, target, date range) and cursor paging. Export as CSV.

**5. AI and voice overview**
- `GET /ai/usage`: calls per day, failures by code, average and p95 latency, per feature (evaluation, assistant, voice turn, voice report), voi/ce sessions started and finished, busiest users. Needs a small `AiCallLog` table (`feature, model, ok, errorCode, durationMs, inputTokens, outputTokens, createdAt`, no prompt or reply text) written by the AI provider wrapper.
- `GET /settings` and `PATCH /settings/:key` for the switches in `AppSetting`.
- Existing AI config and evaluation retry stay.

**6. Company data**
- `GET /companies` (questions per company, last import), `PATCH /companies/:slug` (display name), `GET /companies/:slug/questions`.
- `ImportRun` table (`kind, startedBy, folderName, companies, links, ignoredRows, startedAt, finishedAt`). The importer commands write one row, so the screen shows when the data was last loaded. Importing stays a command because it reads a folder on your machine.

**7. Failures and retries**
- `GET /failures`: failed AI evaluations (with retry, already exists), submissions that ended `INTERNAL_ERROR`, voice sessions that ended with provider failures, and server errors grouped by route (from section 4.4).
- Retry actions reuse existing routes.

**8. Announcements**
- `Announcement` table (`title, body, audience, createdBy, sentAt, recipients`). Audience: everyone, a company's target users, or a contest's registrants.
- `POST /announcements` fans out to the notifications table in batches, and returns the recipient count. Sending needs a confirm step that shows that count first. No email in this phase.

**9. Abuse tools (kept small)**
- `GET /contests/:id/flags`: simple, explainable signals only, such as two accepted submissions with identical code, or a perfect score in a time no other user came near. Shown as "worth a look", never as a verdict. Admin can disqualify a participant (reason required), which excludes them from standings but keeps the data.

### 4.3 Site analytics: collection
**What is measured**
- Page views with the route template (`/problems/:slug`, not the real slug when it identifies a person), referrer host, UTM campaign fields, screen class, browser family, OS family, country (coarse, from the host's country header), language.
- Sessions: 30 minutes of inactivity ends one. Duration, entry page, exit page, pages per session, bounce.
- OS-style navigation: which apps are opened and for how long (Code Studio, Voice Interview, Contest Arena, and so on), because this product is an app shell, not a page site.
- Feature events from a fixed list: sign up, sign in, first submission, interview started, voice interview started and finished, contest registered, and so on. No free-form event names from the client.
- Performance (real users): LCP, INP, CLS, FCP, TTFB per page, sampled at 25%. Client side API call timings per endpoint (sampled). Page load type.
- Errors: uncaught JavaScript errors and failed API calls, grouped by message and route, with a stack hash, never with user input.
- Server side: a middleware records every API request by route template and minute: count, errors, total time, and a latency histogram (p50, p95, p99). Kept in memory and flushed to the database once a minute.

**What is never collected:** IP addresses, resume text, interview answers, source code, search text, form contents, full URLs with query strings (only whitelisted `utm_*` and the referrer host), or anything from inside a voice interview.

**Identity and consent**
- Anonymous visitor id: a random id kept in the browser. A new id every 13 months. Not derived from anything about the person.
- If the user is signed in, the server attaches the user id from the auth cookie. Admin views show signed-in activity per user for support only.
- Respects Do Not Track and Global Privacy Control: those visitors are counted as page views without a visitor id.
- A short notice on first visit and an opt-out switch in Settings. Opted-out browsers send nothing. (Section 9 asks whether you want opt-in or opt-out.)
- Bots: known crawler agents are rejected, and per-address rate limits apply.

**Endpoint:** `POST /api/v1/telemetry/events`. Public, no CSRF (it cannot change anything), accepts a batch of at most 20 events and 8 KB, validates each event against a fixed schema, drops the whole batch quietly if it is invalid, answers `204`, and is rate limited per address. The client sends with `navigator.sendBeacon` on page hide and every 10 seconds otherwise.

### 4.4 Site analytics: storage and queries
| Table | Purpose | Retention |
|---|---|---|
| `SiteEvent` | Raw events: `ts, visitorId, sessionId, userId?, type, route, app?, referrerHost?, country?, device, browser, os, durationMs?, payload json (small)` | 30 days |
| `SiteSessionDaily` / `SitePageDaily` | Rollups per day and per route: views, visitors, sessions, avg duration, bounce, entry and exit counts | 2 years |
| `WebVitalDaily` | Per day, route and metric: sample count and histogram buckets, so p75 can be computed | 2 years |
| `ApiMetricMinute` | Per minute and route template: count, errors, sum, histogram | 14 days, then hourly rollup kept 1 year |
| `ClientErrorGroup` | Error hash, message, route, first and last seen, count, last 20 occurrences | 90 days |

- Rollups run from a command, `npm run site:rollup`, safe to run twice. It needs something to call it every night: see section 9. Until it is scheduled, dashboards read raw events for the last 30 days, which is fine at this size.
- **Storage warning:** Neon's free tier is small. A page view is roughly 300 bytes with its indexes. At 10,000 views a day that is about 90 MB a month, so the 30 day raw retention and the 25% performance sampling are not optional. A `site:prune` command deletes expired rows, and the admin overview shows the size of each analytics table.

**Admin endpoints (`/api/v1/admin/site/*`)**
- `GET /overview?range=` visitors, sessions, page views, pages per session, avg duration, bounce, new vs returning, each vs the previous period.
- `GET /timeseries?metric&range&interval` for charts.
- `GET /pages` top pages with views, visitors, avg time, entry and exit rates. `GET /apps` OS app usage. `GET /referrers`, `GET /geo`, `GET /devices`.
- `GET /realtime` active visitors in the last 5 minutes and what they are looking at.
- `GET /funnels` fixed funnels: visit, sign up, first run, first submission; visit, open Voice Interview, finish one; contest view, register, start, submit.
- `GET /retention` weekly cohorts of returning visitors.
- `GET /performance` web vitals p75 by page with good / needs improvement / poor against Google's thresholds, plus the slowest pages. `GET /performance/api` per route p50, p95, p99, error rate, with voice turn time to first sentence and judge time as named rows. `GET /errors` and `GET /errors/:hash`.
- `GET /users/:id/journey` recent pages, apps and events for one signed-in user (support).

## 5. Frontend plan

### 5.1 Telemetry client (every visitor)
- `src/telemetry/`: a small module. It starts after first paint, never blocks rendering, and never throws.
- Hooks into the router for page views, the OS shell for app open and close, `web-vitals` for the metrics, and `window.onerror` and failed API calls for errors.
- A first-visit notice and a Settings switch (Settings app, Privacy section). Tests: no network call when opted out, batching, a failing endpoint never breaks the page.

### 5.2 Admin Console app
A new app in InterviewBit OS, "Admin Console", icon in the launcher and a menu entry, visible only when the signed-in user is an admin. A non-admin who types the URL gets a clear "not available" screen, and every call would be refused by the server anyway.

Layout: a left sidebar with grouped sections, a top bar with the date range picker and search, and a detail drawer on the right. Obsidian Glass styling, same components as the rest of the OS.

| Section | Screens |
|---|---|
| Overview | Today vs yesterday cards (visitors, sign ups, submissions, interviews, errors), live visitors, alerts (failed evaluations, slow API, error spike) |
| Contests | List with status and phase. Create from company: choose company, window, count, preview the picks with frequency and recency, swap a problem, create as draft or publish. Detail with registrations, leaderboard, flags, cancel. |
| Questions | Table with filters and bulk status change. Detail: statement editor, tests table (hidden marked), reference solution, validate button and result, company list, history from the audit log. |
| Users | Table and search. Detail: profile, rating, activity, journey, role and suspend actions in a confirm dialog that requires a reason. |
| Companies | Table, rename, last import card, questions per company. |
| AI and Voice | Usage charts, failure reasons, latency, switches. |
| Announcements | Compose, choose audience, see recipient count, confirm, history. |
| Failures | One list with a retry button where a retry exists. |
| Audit log | Filterable table, diff view, CSV export. |
| Site analytics | Traffic, Pages and apps, Realtime, Performance, Errors, Funnels, Retention. |

Shared pieces: `DataTable` (server paging, sort, filter chips, empty and error states), `ConfirmDialog` with a reason field, `StatCard`, `TimeSeriesChart` and `Bar` charts on `recharts`, `DateRange`, `DiffView`. Every screen has loading, empty, error and "not allowed" states. Everything keyboard reachable and labelled, and tables stay usable at the OS window sizes.

Location: `frontend/src/apps/admin/` with one file per section, `services/admin.ts` for the typed API calls.

## 6. Phases
Each phase ships backend and frontend together, with tests, and can be released alone.

| Phase | Contents |
|---|---|
| A. Foundation | `admin:grant`, `AdminAuditLog`, `audit()`, `AppSetting`, admin router guard, Admin Console shell with Overview placeholder, audit log screen |
| B. Contests | Contest manager end to end, dry run preview, cancel with notification, Contest Arena user screens (separate task, needed for anyone to join) |
| C. Questions and Companies | Question manager with validate, company manager, `ImportRun` |
| D. Users | User list, detail, role and suspend |
| E. Telemetry collection | `/telemetry/events`, client module, consent notice and switch, raw `SiteEvent`, server API metrics middleware. Collect for a while before building the dashboards. |
| F. Site analytics dashboards | Overview, traffic, pages and apps, realtime, referrers, geo, devices, funnels, retention |
| G. Performance and errors | Web vitals, API latency, error groups, rollups and prune commands |
| H. AI and voice, failures, announcements, abuse flags | The remaining items from the list |

Phase E starts early on purpose: analytics only has value for the days it was collecting.

## 7. Tests
- Backend (DB suite): every admin route refuses a candidate (403) and a signed-out user (401); every write writes exactly one audit row and nothing when it fails; last-admin and self-change rules; suspend revokes sessions; question edit blocked for live contests; contest cancel notifies registrants; telemetry rejects bad schemas, oversize batches and bot agents, never stores an IP or query string; rollups are idempotent; prune deletes only expired rows.
- Unit: picker, histogram and percentile maths, session splitting, UTM and referrer cleaning.
- Frontend: admin gate, telemetry opt-out and batching, each screen's four states, confirm dialogs require a reason.
- A leak check: no admin or telemetry response contains a password hash, token, resume text or source code.

## 8. Risks
- **Storage on Neon free tier.** Mitigated by retention, sampling and the size panel.
- **Scheduled jobs.** The backend has no job runner yet.
- **Privacy law.** Anonymous first-party analytics is usually the light end, but a public product serving the EU or India should show a notice and honour the opt-out. This plan does that; it is not legal advice.
- **Editing live questions can change judging results.** Mitigated by the contest block, validation before publish, and the audit diff.
- **Voice and judge metrics need new logging.** `AiCallLog` and a judge timing record are small additions to existing code paths.

## 9. Decisions for you
1. **Analytics consent:** opt-out with a visible notice and Settings switch (recommended), or opt-in (fewer visits recorded).
2. **Scheduled jobs:** which host runs the backend? Rollup, prune and cleanup need a nightly trigger (a host cron, or a GitHub Actions schedule calling a command). Until then dashboards read raw events.
3. **Retention:** 30 days raw, 2 years rollups (recommended), or shorter to save storage.
4. **Announcements:** in-app only (recommended for now), or also email later.
5. **Build order:** A, then E (start collecting), then B, C, D, F, G, H, as in section 6.
