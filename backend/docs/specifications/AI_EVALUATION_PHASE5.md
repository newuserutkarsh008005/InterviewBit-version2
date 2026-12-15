# Phase 5: AI evaluation

Status: implemented and verified locally. Migration `20261222000000_ai_evaluations` is **not** applied to Neon.

## What the AI does and does not do

It writes a qualitative review (strengths, weaknesses, per-question analysis, roadmap, and for monitored Stress interviews a cautious behavioural reading) from the **deterministic evidence**. It cannot change a verdict, a test result or a rating: the result schema has no field for any of those, and nothing in the service writes to ratings or submissions. A failed or missing evaluation never affects the report or the Stress scores.

## Decisions (D9)

| Question | Decision |
|---|---|
| Where jobs run | A PostgreSQL job table (`AiEvaluation`) with a lease, processed by a small in-process worker, and also nudged when someone reads an evaluation (free hosts sleep) |
| Provider | Gemini, key server-side only (`AI_API_KEY`), sent in a header, never in a URL, a log or a response |
| Cost control | One evaluation per finished interview, per-user and global daily caps, input size cap, a kill switch, and a limited number of manual retries |
| Data sent | Candidate code, public problem text, verdicts and timing. Behaviour only as summary counts, labelled client-reported |

## Routes

| Method | Path | Purpose |
|---|---|---|
| GET | `/interviews/{id}/ai-evaluation` | Status and result. The first call creates the job; later calls read it |
| POST | `/interviews/{id}/ai-evaluation/retry` | Retry a FAILED evaluation (CSRF, limited) |
| GET | `/questions/{slug}/ai-analysis` | Your latest practice analysis |
| POST | `/questions/{slug}/ai-analysis` | Request a short analysis of your latest graded practice submission |

Admin retry and admin configuration routes (`/admin/...`) belong to Phase 6/7 and are not built.

## Job lifecycle

`PENDING` to `PROCESSING` (leased, `lockedUntil`) to `COMPLETED` or `FAILED`.

* Leasing uses `FOR UPDATE SKIP LOCKED`: two workers never take the same job. A lease that expires (the process died) hands the job on; one that keeps dying closes as `FAILED / LEASE_EXPIRED` at the attempt limit.
* A transient provider failure (`PROVIDER_QUOTA`, `PROVIDER_UNAVAILABLE`, `PROVIDER_TIMEOUT`) or invalid output returns the job to `PENDING` with a doubling delay, up to `AI_EVALUATION_MAX_ATTEMPTS`. Permanent ones (`PROVIDER_REJECTED`, `INPUT_TOO_LARGE`, `EVIDENCE_UNAVAILABLE`) fail at once.
* Only the attempt that holds the lease can complete a job, so a late stale worker changes nothing.
* After a failure the user may retry up to `AI_EVALUATION_MAX_MANUAL_RETRIES` times. Each retry counts against the daily budget.

## The evidence package (whitelist)

Sent: question title, difficulty, statement, constraints, expected complexity, acceptable approaches, common mistakes; per graded submission its verdict, test counts, runtime, memory, language, time into the interview and the code (clipped); progress per question; for Stress the five scores and behaviour event counts.

Never sent: hidden or visible test data, expected outputs, reference solutions, program output (stdout, stderr, compiler output, diagnostics can echo test data), user id, email or sign-in subject, any secret. Candidate code is untrusted: it travels as escaped JSON inside `EVIDENCE_BEGIN` and `EVIDENCE_END`, the markers are made impossible to forge from inside it, and the rules tell the model to treat it as data.

## Output validation

Strict zod schema (`ai-interview-v1.0` / `ai-practice-v1.0`, prompt `ai-prompt-v1.0`): unknown keys refused, every string bounded. The model may analyse only questions it was shown, once each. Behavioural analysis exists only for monitored Stress interviews and always carries the server's fixed caveat (client-reported, not proof of misconduct), whatever the model wrote. Anything else is `INVALID_OUTPUT` and is retried, never shown.

## Limits and configuration

`AI_EVALUATIONS_ENABLED` (kill switch), `AI_EVALUATIONS_PER_USER_PER_DAY` (5), `AI_EVALUATIONS_GLOBAL_PER_DAY` (100), `AI_EVALUATION_MAX_INPUT_CHARS` (60000), `AI_EVALUATION_MAX_ATTEMPTS` (3), `AI_EVALUATION_MAX_MANUAL_RETRIES` (2), `AI_EVALUATION_REQUEST_TIMEOUT` (120000 ms), `AI_EVALUATION_LEASE_SECONDS` (210). `JOB_PROCESSING_ENABLED=true` turns on the background poller (default false); reads trigger work either way. **Gemini's free-tier quota is not recorded in the repository: check it and set the two daily caps to fit.**

## Findings from the live check

One real call with a harmless snippet passed our validator, but took **about 47 seconds** for a tiny request on `gemini-3.6-flash`, longer than the 30 s chat timeout. Evaluations therefore use their own 120 s timeout, no retries inside the call (the job retries itself) and a 210 s lease. Real interview evaluations will be slower; the first user will wait. The `.env` file defines `AI_API_KEY` twice and the later line is an invalid placeholder, so the app loads an invalid key until the duplicate is removed.

## Starting by itself (added after Phase 5)

Opening the report of a finished interview (`GET /interviews/{id}/report`) starts its evaluation in the background, once per interview. It never delays or fails the report: AI being off, a spent budget or a provider error are ignored there. `GET /interviews/{id}/ai-evaluation` still creates it too, so either path works. Creating it at the moment of completion (inside the finalisation lock) was not done, to leave the lifecycle code untouched.

## The live assistant routes

`POST /ai/explain` and `POST /ai/review` (already used by the frontend's assistant panel) now use `AI_ASSISTANT_MODEL` (falls back to `AI_MODEL`) and `AI_ASSISTANT_REQUEST_TIMEOUT` (60 s), and require the CSRF token. They had no CSRF check, which let another site make a signed-in user's browser spend AI quota; the frontend already sends the token on both calls.

## Model latency (measured 2026-12-15, same one-sentence prompt, free tier)

| Model | Result |
|---|---|
| `gemini-3.6-flash` (configured) | 14.8 s with 275 hidden reasoning tokens; the next call timed out at 90 s; earlier calls returned 503 (overloaded) |
| `gemini-flash-lite-latest` | 8.8 s, no reasoning tokens |
| `gemini-flash-latest` | 503 |
| `gemini-2.5-flash` | 404 for this key, although it is listed |

`gemini-3.6-flash` is a reasoning model: slow and highly variable. That suits a background evaluation with retries, not a person waiting. Suggested setting: keep it (or another capable model) in `AI_MODEL` for evaluations and put a lighter model such as `gemini-flash-lite-latest` in `AI_ASSISTANT_MODEL`. Quality of the lighter model's answers has not been compared.

## Known limits

* The evaluation is created when the report is first opened or its status first read, not at the instant of completion.
* The daily budget is checked, then the job inserted, without a lock: two simultaneous first requests from one user near the cap could exceed it by one.
* AI text is not verified: observed facts can still be wrong. The UI must show the notes that say so.
* Prompts and results are stored (`AiEvaluation.result`) and are part of the account export. There is no retention or deletion processor.
* Not covered: streaming, chat and the other `/ai/*` assistant routes, admin retry, admin AI configuration.
