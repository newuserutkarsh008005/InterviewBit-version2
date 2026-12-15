# Backend gap analysis (Phase 0)

Compares the *Backend Architecture, API Design & Documentation Blueprint* (Stress Mode, Behavioural Analytics, AI Evaluation,
Rating Engine, Profile Rating, Leaderboard) with the backend as it stands in the working tree of branch
`phase-4-backend-source` (including uncommitted work). Nothing was changed to produce this file except the file itself.

How to read it: **Evidence** was read from the code or run; **Assumption** is marked. "Blocked on decision" means the blueprint
leaves something undefined or contradicts the code, and implementing it needs a choice that belongs to the product owner.

> **Phase 1 update (rating engine).** Sections 2.1 and the rating-related decisions D1 to D5 are resolved and implemented; see
> [specifications/RATING_V1_SPECIFICATION.md](specifications/RATING_V1_SPECIFICATION.md). The text below is the Phase 0 audit as written, kept for the record.
> Still open: D6 to D12, and benchmark values for the time, runtime and memory factors.

## 1. Verified state

| Item | Finding | Evidence |
|---|---|---|
| Modules | `auth users questions catalog companies interviews submissions execution intelligence practice contests focus notifications stress analytics reports ai system health` exist. No `behaviour`, `leaderboard` or `admin` module. | `src/modules/` |
| Routes | 155 documented operations; a test checks the documented set against the routers. | `docs/openapi.yaml`, `test/openapi.test.ts` |
| Neon migrations | 8 migrations in the repo; Neon reports only `20261217000000_add_platform_features` unapplied. The practice migration `20261216…` is now applied (not by me). | read-only `prisma migrate status` |
| Local test database | `20261217000000_add_platform_features` applies cleanly. | earlier run on a throwaway local database |
| Last full test run | End of Phase 4: backend unit 76 passed / 2 skipped, DB 25 passed, frontend 52 passed. Not re-run since (only targeted files). | earlier in this session |
| Active questions | 20, all linked-list: **9 Easy, 11 Medium, 0 Hard**. 140 drafts. 0 records have a `companies` tag. | `question/*.json` |
| Roles | `CANDIDATE, ADMIN, INSTITUTION, EMPLOYER`. Employer access is denied by default only because no route grants it. | `schema.prisma` |

## 2. Requirement-by-requirement

Status: **OK** reusable as is, **CHANGE** exists but differs from the blueprint, **NEW** absent, **DECISION** blocked on a product decision.

### 2.1 Rating engine (blueprint §8, §9, Phase 1)

| Requirement | Current | Status |
|---|---|---|
| Performance formula `P = .45C + .15D + .10T + .10A + .08R + .07M + .05G` | `rating.service.ts` uses `0.40 correctness + 0.20 difficulty + 0.15 (correctness×0.8) + 0.10 speed + 0.05 attempts` (sums to 0.90). The "optimization" term is a constant multiple of correctness. No debugging, memory or time-efficiency term. Labelled `rating-v1.0`. | CHANGE |
| Difficulty factor: Easy 30 / Medium 65 / Hard 100, only when correctness ≥ 70% | Uses the gap between question rating and user rating, ±300. | CHANGE |
| Submission efficiency by failed graded submissions (100/85/70/50/25) | Uses `0.04 × (attempts − 1)`. | CHANGE |
| Time efficiency (expected / actual), runtime and memory against per-language benchmarks | Runtime only, a fixed curve, no benchmarks. `memoryKb` is stored but unused. Expected time per question is not stored. | NEW (needs benchmark data) |
| Debugging ability (improvement in pass rate between failed attempts) | Not measured. | NEW |
| Rating is computed once, from the **first** graded SUBMIT of an interview question | `UserRatingHistory.interviewQuestionId` is unique, and the policy is deliberate: first graded submit sets the delta. The blueprint's factors (failures *before acceptance*, improvement *between attempts*, best result) need the whole attempt history, so rating has to move to a later moment (question finalised, or interview end). | CHANGE, DECISION |
| Rating from practice submissions | Practice is **unrated** by design (Phase 4 policy). `UserRatingHistory` can only point at an `InterviewQuestion`, so a practice source cannot be stored. | CHANGE, DECISION |
| History fields: previous, new, delta, performance score, model version, source type, source id | Has before, after, delta, `policyVersion`, `reasons` JSON. No performance score column, no source type or id. | CHANGE (migration) |
| Idempotency | Unique key plus transaction; a concurrent duplicate rolls back and returns `ratingUpdated:false`. | OK (extend to new sources) |
| Tiers 0–399 / 400–699 / 700–999 / 1000–1299 / 1300+ | None. **The scale conflicts with the data:** new users start at **1200** (Expert), the floor is **400**, the cap is **3000**, and question ratings are around 1200+. Everyone would be Expert or Elite on day one. | DECISION |
| Cumulative rating transition algorithm | The blueprint says it is "documented separately" but does not define it. Currently `delta = round(P×40 − 20)`, clamped to ±30. P on the old scale was ~0–1; the new P is 0–100. | DECISION |
| No decay; no separate company or topic ratings | True today. | OK |
| `GET /ratings/me`, `/ratings/breakdown` | Only `/ratings/current` and `/ratings/history` exist. | NEW (alias or add) |

### 2.2 Stress Mode (blueprint §5, §6, Phases 2 to 4)

| Requirement | Current | Status |
|---|---|---|
| Durations 30/45/60/90, default 45 | `durationSec` accepts any 300 to 7200 for every mode. Stress default is 2700. | CHANGE (restrict for STRESS) |
| Difficulty by progress: first 20% Easy, next 40% Medium, last 40% Hard | Three questions are chosen **at creation** (`slice(0, 3)`), ranked from lowest rating up. No time-based stages. **There are 0 Hard questions**, so the final 40% stage has no questions at all. | CHANGE, DECISION (fallback rule) |
| Skip, return, revisit, submit repeatedly | Navigation is forward-only via `POST /next`; there is no skip or return endpoint. Several submissions per question already work. | NEW |
| No manual pause or resume in Stress | `pause` and `resume` are allowed in every mode. | CHANGE |
| Server is the time authority | True; `/interviews/{id}/timer` exists. | OK |
| Verified technical interruptions pause the timer | Nothing records or verifies an interruption. "Verified" is not defined (what proves a platform fault?). | NEW, DECISION |
| Timeout: capture the last editor contents, create a timeout submission, judge, finalise | Expiry happens lazily on read and finalises the interview. There is no snapshot endpoint and no timeout submission. The blueprint lists no route for the client to send a final snapshot. | NEW (a snapshot route is needed; it is not in the blueprint's route list) |
| Five independent scores (pressure, panic, recovery, clutch, focus) | **Done (Phase 4).** `GET /interviews/{id}/stress/metrics` and `/stress/report`; stored once in `StressMetric`; evidence and version per score. Migration not yet applied to Neon. | DONE |
| Version `stress-v2.0` (example response) | **Done.** Four timing scores identical to `stress-v1.1`, plus Focus (`focus-v1.0`). Older versions untouched. | DONE |
| No combined Stress Index | None exists. | OK |

### 2.3 Behavioural monitoring (blueprint §4.2, §5.4, §5.5, Phase 3)

| Requirement | Current | Status |
|---|---|---|
| `BehaviourEvent` model and the 8 event types | No model, no route. | NEW |
| `POST/GET /interviews/:id/behavior-events`, `/behavior-summary` | None. | NEW |
| Dedupe by sequence number | Needs a unique `(interview, sequenceNumber)` key. | NEW |
| Warning thresholds (tab: 1st, 3rd, 5th; fullscreen: increasing, serious at 5th) | None. The blueprint says what each event count means but not what a warning *is* (a response field, a stored record, a notification). | NEW, DECISION (shape only) |
| Disclosure and affirmative acknowledgement before start | No field or route records it. | NEW |
| Focus Score with time-weighted recovery | None. The blueprint says weights and curve "must be calibrated and versioned before production" and gives none. | NEW, DECISION (initial constants) |
| Inactivity recorded but never penalised | Nothing collected. | NEW |
| Reject client-supplied scores | Trivial: ingestion schema has no score field. | NEW |

### 2.4 AI evaluation (blueprint §10, §11, Phase 5)

| Requirement | Current | Status |
|---|---|---|
| `AIInterviewEvaluation` model, versioned prompts, async status `PENDING/PROCESSING/COMPLETED/FAILED` | None. Only synchronous `POST /ai/explain` and `POST /ai/review` exist (Gemini adapter). | NEW |
| Structured, schema-validated output with 13 sections | None. | NEW |
| Background processing and retry | No job runner or queue. On a free tier this has to run in-process (a table-backed poller) or be triggered on read. | NEW, DECISION |
| CSRF on AI routes | **Absent.** `/ai/*` is exempt in the catalog and in the middleware order. The blueprint requires it. | CHANGE (security) |
| Rate limits | AI limiter exists (100 per window). | OK |
| AI cannot change verdicts or rating | True by construction today: the AI routes do not touch submissions or ratings. | OK (keep as a test) |
| Free-tier AI | Gemini free tier is configured; its quota and the number of interviews it can evaluate per day are not documented. | Assumption, document in Phase 7 |

### 2.5 Reports (blueprint §11)

| Requirement | Current | Status |
|---|---|---|
| One report with a deterministic section and a separate AI section | `Report` (one row per interview, `report-v1.0`) holds the deterministic summary. No AI section or status field. | CHANGE |
| Stress report: history of tab and fullscreen events, interruptions | `GET /interviews/{id}/stress` returns timing metrics only. | CHANGE |
| Candidate full, admin full plus timeline, employer none | Candidate-only (ownership). No admin read path. Employer has no route. | NEW (admin) |
| Idempotent generation | Report is unique per interview. | OK |

### 2.6 Leaderboard and profile (blueprint §9, §12.7)

| Requirement | Current | Status |
|---|---|---|
| `GET /leaderboard`, `/leaderboard/me`, preference GET/PATCH | None. No opt-in field on `User` or `UserPreference`. | NEW |
| Opt-in only, no private fields | Needs a public display name decision: the stored `name` comes from Google and may be a real full name. | NEW, DECISION |
| Rating tier, breakdown, topic mastery APIs | `/mastery`, `/mastery/insights` exist; tier and breakdown do not. | NEW |

### 2.7 Admin (blueprint §12.8)

| Requirement | Current | Status |
|---|---|---|
| `/admin/stress/config`, `/admin/ai/config`, `/admin/evaluations/:id` | None. ADMIN role checks exist (contests, role change). | NEW |
| Audit logs for admin changes | No `AuditLog` model. | NEW |
| Where configurable settings live | No settings table. The blueprint also says "avoid unnecessary tables". | DECISION |

### 2.8 Routes the blueprint lists that already have an equivalent

| Blueprint route | Existing |
|---|---|
| `GET /stress/config` | `GET /stress/config` (content to be updated) |
| `GET /stress/metrics` | `GET /stress/analytics` (same intent) |
| `GET /stress/history` | `GET /interviews?mode=STRESS` |
| `POST /interviews`, `/start`, `/complete`, `/abandon`, `GET /timer`, `GET /stress` | exist |
| `GET /interviews/:id/stress/metrics`, `/stress/report` | `GET /interviews/{id}/stress` (one route) |
| `GET /ratings/history`, `GET /mastery/insights` | exist |

## 3. Schema and migration findings

1. **Migration timestamp collision.** `20261217000000_add_platform_features` (mine, untracked) and `20261217000000_drop_open_interview_unique_index` (exists on `origin/phase-4-backend-source` and the Phase 2 branch) share a prefix. Ordering between the two is then arbitrary alphabetical. One must be renamed before either branch is merged. Neon has not applied `add_platform_features`, so renaming it is safe; it must not be renamed after being applied.
2. **`schema.prisma` still declares the one-open-interview unique index** (`Interview.userId @unique(... where ...)`). The init migration creates it; the reconcile migration leaves it out on purpose; the Phase 2 migration drops it. The schema therefore disagrees with Neon, and every future `prisma migrate diff` will try to add the index back. The standing rule is not to add that index. The schema declaration should be removed together with the Phase 2 drop migration. **Not changed here.**
3. **Parallel implementations** on the Phase 2 branch (judging, importer, report metrics, question routes) are unresolved; the merge is paused on a decision.
4. `CodeSubmission` carries both `runtimeMs`/`memoryKb` and `executionTime`/`memoryUsed`. The rating reads `executionTime ?? runtimeMs`. Benchmarks must pick one.
5. Needed tables for the blueprint (all additive): `BehaviourEvent`, `StressMetric`, `AIInterviewEvaluation`, rating-history source columns, a leaderboard preference, possibly `StressSession`, `AuditLog`. The blueprint says to reuse existing models; `Interview` + `configuration` already owns the lifecycle, so a separate `StressSession` is only justified if stress-specific state outgrows the JSON column. **Recommendation:** no `StressSession` table; key events and metrics on `interviewId`. This needs your approval because the blueprint lists the model.

## 4. Security findings (existing code)

- AI routes have no CSRF check (required by blueprint §14.2).
- Rate limits are in memory, per process, and the app does not set `trust proxy`.
- Event ingestion has no limit yet; the shared code-run bucket must not be reused for it.
- There is no way today for an admin to read another user's interview (needed for the admin timeline).

## 5. Decisions needed before implementation

These are the points where the blueprint is silent or conflicts with the system as built. Each blocks the phase noted.

| # | Decision | Blocks |
|---|---|---|
| D1 | **Rating scale and tiers.** Keep the current scale (start 1200, range 400 to 3000) and shift the tier bands, or rescale ratings so a new user starts low. Changing stored ratings touches existing users' data. | Phase 1, 6 |
| D2 | **Cumulative transition.** How a Performance Score of 0 to 100 becomes a rating change (for example an Elo-style expected score against question difficulty, with a bounded step). | Phase 1 |
| D3 | **When a rating event happens.** Per submission, per question when it is finalised, or per interview. The blueprint says "after every eligible graded practice submission", which lets a user farm rating by resubmitting; and its submission-efficiency and debugging factors only make sense once a question is finished. | Phase 1 |
| D4 | **Practice rating.** The blueprint makes practice rated; Phase 4's published policy says it is unrated. This reverses a documented policy and changes what existing practice users see. | Phase 1 |
| D5 | **Expected time, runtime and memory benchmarks.** None exist; they must come from somewhere (per question and language). Until defined, those three factors cannot be scored honestly. | Phase 1 |
| D6 | **Stress question assignment and the Hard stage.** With 0 Hard questions: reuse Medium, shorten the ramp, or publish Hard drafts (which the rules forbid without separate approval). | Phase 2 |
| D7 | **Technical interruption verification** and the client route for a final code snapshot. | Phase 2 |
| D8 | **Warning shape** (inline response, stored record, or notification) and **initial Focus Score weights and recovery curve.** | Phase 3, 4 |
| D9 | **AI job execution on a free tier** (in-process poller vs trigger on read) and the daily evaluation budget. | Phase 5 |
| D10 | **Leaderboard display name** and where admin configuration is stored. | Phase 6, 7 |
| D11 | **No `StressSession` table**, as recommended above. | Phase 2 |
| D12 | **Merge state.** The Phase 2 merge is paused on the choice of surviving judging and importer implementation. New work should be written against whichever line survives. | all |

## 6. Recommended order and what each phase touches

| Phase | Reuses | Adds or changes | Needs |
|---|---|---|---|
| 1 Rating | `rating.service.ts`, `UserRatingHistory`, `analytics.routes.ts`, `selection.ts` | new pure scoring module with unit tests; history source columns; tiers; `/ratings/me`, `/ratings/breakdown`; relabel versions honestly | D1 to D5 |
| 2 Stress lifecycle | `interview.service.ts`, `interview.routes.ts`, `metrics.ts` | duration set; no pause for STRESS; skip, return; timeout snapshot; stage assignment | D6, D7, D11 |
| 3 Behaviour | new `behaviour` code under `stress/` | `BehaviourEvent`, ingestion route, warnings, focus score | D8 |
| 4 Stress metrics and report | `metrics.ts`, `report.ts` | five metrics, `StressMetric`, report sections | D8 |
| 5 AI evaluation | `gemini.provider.ts` | evaluation model, schema, job, CSRF on `/ai/*` | D9 |
| 6 Profile and leaderboard | `/mastery`, user routes | preference, leaderboard, tier | D1, D10 |
| 7 Docs and verification | OpenAPI source and test | the 25 documents in blueprint §15; full backend test run | explicit approval to run the full suite |

Nothing in this document has been applied, committed or migrated.

---

## Phase 2 update (implemented locally, not applied to Neon)

Implemented: auto-advance after an accepted submission, automatic completion on the final question, skip and return (Stress: at most 3 set aside), stage-based Stress selection (20/40/40 with a per-interview order and a labelled Medium fallback), no pause in Stress, snapshot storage and route, timeout submission of the latest snapshot, and interruption extensions for verified platform failures only (60 s each, 120 s per session). See [INTERVIEW_LIFECYCLE_PHASE2.md](specifications/INTERVIEW_LIFECYCLE_PHASE2.md) and, for the frontend, [FRONTEND_INTEGRATION_PHASE2.md](api/FRONTEND_INTEGRATION_PHASE2.md).
The older row "duration set; no pause for STRESS" is now done: `pause` is refused for Stress (`PAUSE_NOT_ALLOWED`).
D7 is implemented as approved. D8, D9, D10 and D12 remain open (the Phase 2 branch was not merged: Phase 2 was implemented on this line directly).

---

## Phase 3 update (implemented locally, not applied to Neon)

Implemented: `BehaviourEvent` model and migration, disclosure and acknowledgement (required before a Stress interview starts), `POST/GET /interviews/:id/behavior-events`, `GET /interviews/:id/behavior-summary`, deduplication by sequence number, warnings returned inline (D8a), and the provisional versioned Focus Score `focus-v1.0` computed on read (D8b). See [BEHAVIOUR_MONITORING_PHASE3.md](specifications/BEHAVIOUR_MONITORING_PHASE3.md).
Section 2.3 rows "model and 8 event types", "routes", "dedupe", "warning thresholds", "disclosure and acknowledgement", "Focus Score with time-weighted recovery", "inactivity never penalised" and "reject client-supplied scores" are done. D8 is decided. Still open: the five-metric report and `/stress/metrics` (Phase 4), D9, D10, D12, calibration of the Focus constants.


## Phase 4 update

Stress metrics and report are implemented (see `specifications/STRESS_METRICS_PHASE4.md`), together with the Phase 3 audit fixes (account export completeness, anti-backdating for Focus, CSRF tests). Not yet applied to Neon: migrations `20261219000000`, `20261220000000` and `20261221000000`. Remaining: Phase 5 (AI evaluation, needs D9), Phase 6 (leaderboard and admin, needs D10), Phase 7 (final documentation and full verification).


## Phase 5 update

AI evaluation is implemented (see `specifications/AI_EVALUATION_PHASE5.md`): interview evaluation and simple practice analysis, as table-backed jobs with leasing, retries, validation, budgets and a kill switch. D9 is decided. Migration `20261222000000_ai_evaluations` is not applied to Neon (so four are pending: 20261219 to 20261222). Not built: admin retry and admin AI config (Phase 6/7), automatic creation at completion, streaming and the other `/ai/*` assistant routes. Action for you: remove the duplicate `AI_API_KEY` line in `.env` (the later one is an invalid placeholder) and check Gemini's free-tier quota before setting the daily caps.


## Phase 6 update

Leaderboard, opt-in preference and read-only administration are implemented (see `specifications/LEADERBOARD_PHASE6.md`); profile rating, history, breakdown and tiers already existed from Phase 1. D10 is decided: opt-in leaderboard name; settings stay in environment variables and code, so there are no settings-changing admin routes and no audit table (this leaves the blueprint's audit requirement unmet by design). Migration `20261223000000_leaderboard_preference` is not applied to Neon: five migrations are now pending (20261219 to 20261223). Also fixed: the shared missing-table check now recognises raw SQL errors. Remaining: Phase 7 (final documentation and full verification), and the earlier known limits.
