# InterviewBit OS: plan to connect and finish the project

Written 2026-12-15 from the verified state of the working tree (branch `main`, HEAD `8c646b3`, Phases 2 to 6 uncommitted). Sizes are relative (S, M, L), not time estimates: this repository has no velocity data to base dates on.

## 1. Where things stand

| Part | State |
|---|---|
| Backend Phases 1 to 6 (rating, lifecycle, monitoring, five Stress metrics, AI evaluation, leaderboard, admin read-only) | Built. 178 operations. 163 unit and 170 database tests pass locally. Not run: live OnlineCompiler tests, anything against Neon |
| Neon database | Five migrations pending: `20261219`, `20261220`, `20261221`, `20261222`, `20261223`. Nothing applied |
| Git | Nothing committed. Phases 2 to 6 sit on top of `8c646b3` |
| Frontend | Healthy (typecheck clean, 273 tests). About 40% of backend paths referenced. Interview room follows the old lifecycle, so **Stress interviews cannot start** against the new backend |
| `.env` | Duplicate `AI_API_KEY`; the later line is an invalid placeholder and overrides the working one |

## 2. Decisions

All seven were answered on 2026-12-15. The table keeps the original questions and adds the answer.

| # | Decision | Why it matters | Answer |
|---|---|---|---|
| P1 | Where is it deployed (backend host, frontend host)? | Sets the migration, backup, environment and rollback steps in Stage 6 | **Free-tier API host plus a static frontend host, Neon for the database.** The API host can sleep, so reads also trigger background work |
| P2 | Commit strategy: one branch per phase or one branch for all? Who merges? D12 (merge state with the remote PR) is still open | Fixes how work reaches `main` safely | **Do not commit yet.** Work stays uncommitted on `main`; nothing is pushed or merged. D12 stays open |
| P3 | Contests: build, or keep "not available yet"? | Backend has 13 routes and the frontend has no screens; a large unplanned scope | **Build contests in the frontend.** This adds a large work item (Stage 2.7) and lengthens the path to release |
| P4 | Frontend ownership: who edits `frontend/` and when? Another session is editing it now | Avoid overwriting each other's work | **Claude does the frontend connection work after the other session stops.** The owner says when `frontend/` is free; until then no frontend edits |
| P5 | Monitoring disclosure wording and data retention (how long behaviour events and AI results are kept) | Legal and privacy; the backend ships draft wording and no deletion job | **Keep 90 days, then delete** (behaviour events and AI results; scores and ratings are kept). **The owner approves the disclosure wording** before release |
| P6 | Gemini free-tier quota and the two daily caps | Caps are guesses (5 per user, 100 per day) | **Keep the defaults for now.** The owner checks the quota in the Google AI account and tells Claude, who then updates the defaults and docs |
| P7 | Leaderboard readable by anyone, or only signed-in users? | Currently signed-in only | **Signed-in users only** (as built) |

## 3. Stages, in order

### Stage 0: Housekeeping (S, do first)
1. Remove the duplicate `AI_API_KEY` line (line 41) from `.env`. Owner action.
2. Committing is deferred by decision P2. When it is allowed, commit in phase-sized commits and never include `.env`, `frontend.zip`, `.claude/`, root `docs/` or `skills-lock.json`.
3. Back up Neon (a named snapshot) before any migration, as was done for `pre-import-2026-12-15`.

**Exit:** a clean, reviewable history; working AI key.

### Stage 1: Put the backend on Neon (S to M, needs explicit approval)
1. Run `prisma migrate status` against Neon (read-only) and confirm exactly the five migrations are pending.
2. Rehearse on a local copy restored from the snapshot: apply the five, run all database suites.
3. With approval, apply to Neon in order. Verify: tables exist, existing interviews and rating history untouched, row counts unchanged.
4. Smoke the live API: sign in, create and complete a practice submission, read `/ratings/me`, `/leaderboard/me`, `/stress/config`.

**Exit:** all backend features live on the real database. **Rollback:** every migration is additive, so rollback means ignoring the new tables; the snapshot is the safety net.

### Stage 2: Connect the frontend, in this order (L, the bulk of the work)
Each item ends with frontend tests and a manual check against the local backend.

| # | Work | Backend routes used | Notes |
|---|---|---|---|
| 2.1 | **Stress room, unbreak and modernise** (M to L) | acknowledge, start, behavior-events, questions skip/return, snapshot, timer, complete | Disclosure and acknowledgement screen before Start. Hide Pause in Stress. A behaviour reporter that batches events (at most 50 and 16 KB), keeps sequence numbers across reloads, flushes at the end, backs off on 429 and shows the warnings the backend returns. Save an editor snapshot every few seconds and at expiry. Skip and return controls with the limit of 3. Timeout state (judging, then report). Drop the "no coming back" wording after checking real behaviour |
| 2.2 | **New Stress report** (M) | `/stress/metrics`, `/stress/report` | Five separate scores with their definitions; `null` shown as "not enough data"; Panic marked lower-is-better; limitations text; retry on `409 REPORT_NOT_AVAILABLE`. Never combine the scores |
| 2.3 | **AI evaluation panel** (M) | `/ai-evaluation`, retry | Polling, failed state, retry button, facts versus interpretation shown differently, behaviour caveat beside any behavioural text |
| 2.4 | **Practice analysis** (S) | `/questions/:slug/ai-analysis` | A button in Code Studio after a graded submission |
| 2.5 | **Rating and leaderboard** (M) | `/ratings/me`, `/ratings/breakdown`, `/leaderboard`, `/leaderboard/me`, preference | Tier and progress on Analytics, a Leaderboard view, an opt-in control and name field in Settings with the privacy text |
| 2.6 | **Account** (S) | export, deletion request, bookmarks, avatar | Settings additions |
| 2.7 | **Contests** (L, decided P3) | `/contests` (list, active, upcoming, detail, register, start, problems, submit, attempt, finish, result, leaderboard), `/users/me/contests` | Listing and detail, registration, a timed contest room reusing the Workbench, results and a contest leaderboard. Before building: read the 13 backend routes and their tests, because contests were not touched in Phases 2 to 6 and their behaviour has not been re-verified; plan a short backend audit first |
| 2.8 | **Not now:** admin screens | | The four admin routes are read-only; no UI planned |

Rules for all of Stage 2: use only the documented contracts (`docs/api/*`), never compute scores, ranks or tiers in the browser, never send evidence to the AI from the browser, keep every new screen keyboard and screen-reader usable, and keep the frontend's own typecheck and tests green.

### Stage 3: Backend gaps found while connecting (S to M each, do alongside Stage 2)
These are known limits that become visible once screens exist.
1. Create the AI evaluation automatically when an interview finishes, instead of on first read.
2. Calculate Stress metrics at finalisation, not on first read.
3. A data-deletion and retention job (P5, decided): delete behaviour events and AI evaluation results after 90 days (configurable), and process account-deletion requests. `DELETE /users/me/data` only records a request today.
3a. A short backend audit of contests (security, correctness, tests) before building their screens.
4. Per-user rate limiting for the behaviour route (today per IP, before sign-in).
5. If settings must be changeable at runtime later, add the settings and audit tables (the D10 trade-off).
6. Cache the leaderboard ranking when users reach the thousands.
7. Calibrate the Focus Score constants against real sessions, then bump the version.

### Stage 4: End-to-end verification (M)
1. Run backend and frontend together against a local database with the local judge. Walk these journeys by hand and record the results: sign up, practice and submit, run an Adaptive interview, run a Stress interview with a tab switch and a fullscreen exit, let one expire, read the report and the AI evaluation, opt in to the leaderboard, export data.
2. Add an automated end-to-end smoke test for the Stress journey (the repository has none today).
3. Run the live OnlineCompiler tests and one Gemini smoke test (approved before).
4. Test on a throttled network and with a closed and reopened tab (reconnect and snapshot paths).
5. Accessibility pass on the new screens.

**Exit:** a written checklist with a pass or fail for every journey. Failures become tracked bugs.

### Stage 5: Phase 7 documentation and final verification (M)
1. The architecture documents the blueprint lists: backend architecture, module responsibilities, data flow, database design, Stress mode and AI evaluation architecture, an API overview.
2. OpenAPI against routes (already enforced by a test), a migration chain verification on a copy of Neon, a deployment compatibility note.
3. A full backend run including the live tests, and an implementation status report.

### Stage 6: Release (S to M)
1. Environment variables set on the host (the new `AI_*` and `LEADERBOARD_*` settings, `JOB_PROCESSING_ENABLED`).
2. Error reporting (Sentry) and health checks confirmed; a backup schedule; a rollback note.
3. Staged rollout: owner and a few testers first, then everyone, watching AI cost, error rates and the rate-limit logs.
4. Privacy review: the disclosure wording, retention, export and deletion verified end to end.

## 4. Critical path

`.env fix` then `commit (deferred by decision P2)` then `Neon migrations (Stage 1)` then `Stress room fix (2.1)` then `report (2.2)` then `AI panel (2.3)` then `end-to-end (Stage 4)` then `release`. Everything else can run in parallel once Stage 1 is done. The one true blocker today is item 2.1: without it, Stress Mode cannot be started by a real user.

## 5. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Frontend and backend only tested separately so far | Surprises at integration | Stage 4 journeys; add the automated smoke test |
| Another session editing the frontend | Overwritten work, conflicts | Decision P4; small, separate commits |
| AI latency (about 47 s for a tiny call) | Slow evaluations, user waiting | Polling UI with a clear waiting state; do not block the report |
| Free-tier AI quota unknown | Evaluations fail or cost money | P6; the caps and kill switch exist |
| Browser monitoring is easily bypassed or noisy | Users distrust scores | Labelled client-reported everywhere; never used as proof; warnings do not end the session |
| Free hosts sleep | Background worker does not run | Reads also trigger work; document the cold start |
| No data-deletion job | Privacy obligations | Stage 3 item 3 before real users |
| Draft disclosure wording | Legal exposure | P5 approval |

## 6. What "finished" means

* Every journey in Stage 4 passes against the real database.
* The Stress journey works end to end for a real user: acknowledge, run, interrupt, expire or finish, five scores, AI review.
* Nothing in the backend contract is left unreachable that the product needs, including contests (decision P3).
* Documentation, tests and the migration chain verified; secrets and hidden test data confirmed absent from every response.
