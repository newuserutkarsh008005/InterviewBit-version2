# Phase 4: Stress metrics and report

Status: implemented, verified locally. The migration is **not** applied to Neon.

## What it adds

Five independent scores for a finished Stress interview, a stored record of them, and a complete report. There is **no combined Stress Index**, in the data, the routes or the documentation. None of the five affects the coding rating (`rating-v1.0` is unchanged).

| Score | Meaning | Direction | Source |
|---|---|---|---|
| `pressureScore` | Percent of official submissions in the final third of the timer that were accepted | higher is better | submissions |
| `panicScore` | Percent of retries made within 30 s of a failed submission | **lower is better** | submissions |
| `recoveryScore` | Percent of questions with a failed submission that were later accepted | higher is better | submissions |
| `clutchScore` | Percent of questions tried in the final 20% of the timer, unsolved until then, that were accepted | higher is better | submissions |
| `focusScore` | `focus-v1.0` score of the client-reported browser events (Phase 3) | higher is better | behaviour events |

Each is an integer 0 to 100, or **null when there was no evidence** (an interview finished early has nothing in its last third; an unmonitored interview has no Focus). Null is never shown as 0 or 100.

Pressure, Panic, Recovery and Clutch are exactly the timing measures of `stress-v1.1` (`interviews/metrics.ts`), so `GET /interviews/{id}/stress` and the new routes agree. The existing `/stress` view and `/stress/analytics` are unchanged.

## Scoring version

`stress-v2.0` (`src/modules/stress/scoring.ts`): the five scores above. Every stored row carries its `scoringVersion`. Older versions keep their meaning; a later version adds a row beside the old one and never edits it.

## Storage

Table `StressMetric` (migration `20261221000000_stress_metrics`, additive): scores, `scoringVersion`, `calculatedAt`, `evidenceSummary` (JSON). Unique on `(interviewId, scoringVersion)`; cascades with the interview; `userId` is restrict like `Interview`.

* Calculated **once**, on the first read after the interview finished and its final code was judged; later reads return the stored row. A score cannot drift when more events arrive or data changes.
* Concurrent first reads: `createMany skipDuplicates` plus the unique key store one row; every request returns it.
* Not available yet (timeout still being judged, or the interview is not finished): `409 REPORT_NOT_AVAILABLE`. Not a Stress interview: `409 NOT_A_STRESS_INTERVIEW`. Someone else's interview or unknown id: `404`.
* **Table missing** (migration not yet applied): both routes still answer, labelled `persisted: false`, storing nothing. If the behaviour table is missing, Focus is null with a reason and nothing is stored, so the full result is stored once the data can be read.

## Evidence

`evidenceSummary` holds, for each score, its definition, direction, numerator and denominator (or, for Focus, the policy, provisional flag, evaluation time and per-event-type deductions), the parameters used, a behaviour count summary and the `timeManagement` context measure. It contains no code, test data or reference solutions.

## Report sections

`summary` (duration, end reason `COMPLETED` or `TIMEOUT`, questions assigned, reached and solved, official attempts, timeout outcome, technical extension seconds), `questions` (only those reached: stage, status, attempts, time spent, verdict counts), `behaviour` (counts, warnings issued, event window, labelled client-reported), and `limitations`.

## Phase 3 audit (done in the same change)

| # | Finding | Fix |
|---|---|---|
| F1 | `GET /users/me/export` omitted behaviour events and saved code | Export now includes `behaviourEvents`, `codeSnapshots` and `stressScores` for that user only |
| F2 | The client chooses `occurredAt`, so a violation could be backdated so that it had already decayed | Focus counts an event as no older than 5 minutes before the server **received** it (`maxReportDelayMs`); `focus-v1.0` numbers for honest data are unchanged |
| F3 | The CSRF test used a bogus cookie | New test: a valid session with no or a forged token is refused (403) on both write routes; cross-user reads and writes return 404 |

Checked and found sound: every query is scoped by user; the lock, unique key and `skipDuplicates` make batches idempotent and race-safe; acknowledgement cannot be added after the start; self-reported interruption events cannot earn timer extensions; `configuration` writers preserve `monitoring`.

## Known limits

* Events are untrusted client evidence: a client can omit events or squat sequence numbers. Focus is never proof of misconduct.
* Focus constants are provisional and uncalibrated.
* The rate limiter is per IP and runs before authentication.
* There is no retention or deletion processor: `DELETE /users/me/data` only records a request. `StressMetric` and `BehaviourEvent` rows belong to that manual process.
* Nothing computes metrics proactively at finalisation; they are computed on first read. This keeps finalisation unchanged. Moving it into finalisation is a small follow-up if wanted.
