# Phase 6: profile rating, leaderboard and read-only administration

Status: implemented and verified locally. Migration `20261223000000_leaderboard_preference` is **not** applied to Neon.

## What was already done (Phase 1) and is only reused

The official rating (`rating-v1.0`, Elo transition), the tier (`tierFor`: Beginner to Elite on the current 400 to 3000 scale, decision D1), rating history, the factor breakdown and topic mastery already exist: `GET /ratings/me`, `/ratings/current`, `/ratings/history`, `/ratings/breakdown`, `/mastery`, `/mastery/insights`. Phase 6 does not change the rating calculation. The tier shown on the leaderboard is the same function.

## Decisions (D10)

| Question | Decision |
|---|---|
| Leaderboard name | A separate opt-in leaderboard name chosen by the user. Everyone else, and anyone who has not chosen one, is shown as an anonymous code `Candidate-xxxxxx` derived from a hash of their id. The sign-in (Google) name is never used |
| Admin settings | Environment variables and constants in code. No settings table and no audit table |

## Leaderboard

* **Opt-in.** No row, or `visible = false`, means never listed. Turning visibility off removes the user at once (the list is computed on read).
* **Who is listed.** Opted in, account `ACTIVE`, and at least `LEADERBOARD_MIN_RATED_ACTIVITIES` (default 1) rated activities, so a rating that never moved from 1200 is not a ranking.
* **Order.** Rating, highest first. Equal ratings share a rank (1, 2, 2, 4). Order inside a tie is stable but arbitrary.
* **What is shown.** Rank, name, rating, tier and `isYou`. Never an id, email, picture, bio, sign-in name or activity.
* **Who can read it.** Signed-in users only (the blueprint says "public"; I chose not to expose it to anonymous visitors and crawlers; the opt-in names are still the only thing shown).
* **Names.** 3 to 24 characters of letters, digits, spaces, dots, underscores and hyphens; unique ignoring case and separators (`Ada_L`, `ada l` and `ADA-L` are one name), enforced by a unique key so simultaneous choices settle correctly. Refused: names that look like staff (admin, support, ...), like an anonymous code (`Candidate...`), or like an address or link. Profanity is not filtered.

## Routes

| Method | Path | Purpose |
|---|---|---|
| GET | `/leaderboard` | One page of the ranking (`page`, `limit` up to 50) |
| GET | `/leaderboard/me` | Your rank, or the reason you are not listed |
| GET | `/users/me/leaderboard-preference` | Your visibility and name |
| PATCH | `/users/me/leaderboard-preference` | Opt in or out, set or clear the name (CSRF) |
| GET | `/admin/stress/config` | Effective Stress settings, read-only |
| GET | `/admin/ai/config` | Effective AI settings and 24-hour usage, read-only |
| GET | `/admin/evaluations/{id}` | An evaluation's bookkeeping |
| POST | `/admin/evaluations/{id}/retry` | Retry a FAILED evaluation (CSRF) |

## Administration

Administrators only (`UserRole ADMIN`; others get 403). Because settings live in the environment and in code, **there are no PATCH routes for settings**: a change needs a configuration change and a redeploy. Because nothing can be changed through the API, there is nothing to audit, so no audit table exists; this does **not** meet the blueprint's "audit administrative changes" requirement. The one action, an evaluation retry, writes an `admin.evaluation.retry` entry with the administrator's id and the evaluation id to the server log (no email, no content).

The AI view reports whether a key is configured and the provider host only. The evaluation view never returns the candidate's code or the AI's text. An admin retry only works on FAILED jobs and does not spend the user's daily budget or manual retries.

## Storage

`LeaderboardPreference` (user id, visible, leaderboard name, name key unique). Additive, cascades with the user, included in the account export. Missing table: every leaderboard route answers `503 FEATURE_UNAVAILABLE`; the export still works.

## Finding fixed on the way

`isMissingSchema` recognised only the query builder's missing-table errors. Raw SQL reports a missing table as `P2010` with the database code nested in the driver error, so the AI worker's own check could never fire and a raw query would have answered 500. The shared helper now covers both.

## Known limits

* No audit trail and no runtime-changeable settings (decision D10).
* The ranking is computed on every request over all opted-in users. Fine for thousands; at larger scale it needs a cached or materialised ranking.
* Names are not screened for profanity or impersonation of real people beyond the rules above.
* There is no admin view of a Stress event timeline (the blueprint mentions one in its visibility table, but lists no route).
* Employer and institution roles get no access to anything here (employer access is off by default).
