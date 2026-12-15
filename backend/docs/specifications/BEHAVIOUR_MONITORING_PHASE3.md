# Behavioural monitoring and Focus Score: Phase 3 specification

Policy versions: `monitoring-disclosure-v1.0`, `focus-v1.0` (**provisional**). Contract and examples: [BEHAVIOUR_API.md](../api/BEHAVIOUR_API.md). Frontend: [FRONTEND_INTEGRATION_PHASE2.md](../api/FRONTEND_INTEGRATION_PHASE2.md) section 13.
Tests: `test/behaviour.policy.test.ts` (pure), `test/behaviour.db.test.ts` (real PostgreSQL).
Decisions (D8): a warning is returned **inline** by the ingestion response and nothing about it is stored; the Focus Score is a **simple versioned v1.0** with the constants in section 6. Stress interviews only.

## 1. What is and is not monitored

Monitored: the browser's own signals that the page is hidden or shown, that the window loses or regains focus, that fullscreen is left or entered, and that the client reconnected or hit a technical interruption.
Never collected: keystrokes, contents or addresses of other tabs or windows, screen or camera, anything about the user's machine. Inactivity has **no event type**, so it cannot warn or deduct. There is no hidden monitoring: the candidate must acknowledge a disclosure before the interview can start.
All of it is untrusted client evidence. It is never proof of cheating, never feeds the rating (`rating-v1.0` is unchanged), and never ends or alters an interview.

## 2. Disclosure and acknowledgement

- The text is `DISCLOSURE` in `behaviour/policy.ts`, served in `GET /stress/config` (`monitoring.disclosure`) with its version.
- `POST /interviews/{id}/monitoring/acknowledge` with `{ disclosureVersion, acknowledged: true }` (exactly `true`; extra fields are refused). The version must equal the current one (`409 DISCLOSURE_VERSION_MISMATCH`, with `details.currentVersion`), so a client cannot acknowledge text it did not show.
- Stored in `Interview.configuration.monitoring = { disclosureVersion, acknowledgedAt }`; no table. Repeating it returns the original record.
- `POST /interviews/{id}/start` for a STRESS interview answers `409 MONITORING_ACKNOWLEDGEMENT_REQUIRED` until then (checked under the interview lock). Other modes are unaffected and have no `monitoring` field.
- Acknowledgement is possible only before the start (`409 ACKNOWLEDGEMENT_TOO_LATE` otherwise): an interview that began unmonitored (for example one created before this phase) stays unmonitored, rejects events (`409 MONITORING_NOT_ACKNOWLEDGED`), and has `focus.score: null`.
- `GET /interviews/{id}` for a STRESS interview carries `monitoring: { required, disclosureVersion, acknowledged, acknowledgedAt }`.

## 3. Events

Table `BehaviourEvent`: `interviewId`, `userId`, `eventType` (8 values), `sequenceNumber`, `occurredAt` (the client's clock), `receivedAt` (the server's), `durationMs?`, `metadata?`. Unique `(interviewId, sequenceNumber)`.
Event types: `TAB_HIDDEN`, `TAB_VISIBLE`, `WINDOW_BLUR`, `WINDOW_FOCUS`, `FULLSCREEN_EXIT`, `FULLSCREEN_ENTER`, `CLIENT_RECONNECTED`, `TECHNICAL_INTERRUPTION`.

`POST /interviews/{id}/behavior-events` with `{ events: [...] }`:

| Rule | Detail |
|---|---|
| Size | 1 to 50 events and at most 16 KB per batch (`400`, `413 PAYLOAD_TOO_LARGE`). At most 2000 events are kept per interview (`409 EVENT_LIMIT_REACHED`, the batch is refused whole). |
| Shape | Strict: an unknown field anywhere is a `400`, so a score, a warning or any other value the server computes cannot be sent. `metadata` may hold only `reason` and `code` (up to 64 characters of letters, digits, space, `_`, `.`, `-`); a URL, a title or anything else is refused. |
| Timestamps | `occurredAt` must be an ISO date-time with offset, no earlier than the interview's start and no later than now, each with 5 s of clock skew (`400 INVALID_EVENT_TIMESTAMP`, with `details.eventIndexes`). The server also stores its own `receivedAt`. |
| All or nothing | One bad event refuses the whole batch and stores nothing. |
| Deduplication | A sequence number already stored is ignored, in the same batch too (the first wins), and reported in `duplicates`. A retried or concurrent batch is therefore safe and cannot warn twice. Serialised under the interview lock. |
| State | Accepted while the interview is running (ACTIVE and before its deadline). Not started or paused: `409 INTERVIEW_NOT_ACTIVE`. Ended (completed, abandoned, expired, or past its deadline even if expiry is not yet recorded): `409 INTERVIEW_FINALIZED`, **except** `CLIENT_RECONNECTED` and `TECHNICAL_INTERRUPTION`, accepted for 5 minutes after the end. One other event in the batch refuses it. Late telemetry never warns and never changes the score. |
| Who | Your own interview only (`404` otherwise); Stress only (`409 MONITORING_NOT_APPLICABLE`); a session and CSRF token as for any write. |
| Rate | A dedicated limit of 3 times the base request limit per window for batch posts, on top of the general limit. A client should batch every 10 s or so. |

The response is `{ accepted, duplicates, warnings, totalStored }`.

## 4. Warnings

Computed from stored counts at the moment a batch crosses a threshold, returned once in that response, and recomputable at any time from the counts (so `behavior-summary` lists the ones issued so far). Nothing is stored.

| Event (counted as stored) | Warning |
|---|---|
| `TAB_HIDDEN` 1st | `INITIAL`, severity 1 |
| `TAB_HIDDEN` 3rd | `REPEATED`, severity 3 |
| `TAB_HIDDEN` 5th | `SERIOUS`, severity 5 |
| `TAB_HIDDEN` 2nd, 4th, and after the 5th | none (still recorded) |
| `FULLSCREEN_EXIT` 1st | `IMMEDIATE`, severity 1 |
| `FULLSCREEN_EXIT` 2nd to 4th | `INCREASING`, severity 2 to 4 |
| `FULLSCREEN_EXIT` 5th | `SERIOUS`, severity 5 |
| `FULLSCREEN_EXIT` after the 5th | none (still recorded) |
| every other type | none |

Every message says the session continues. No violation ends, pauses or changes the interview. After the fifth the blueprint says only to continue and record, so nothing further is shown.

## 5. Focus Score: `focus-v1.0` (provisional)

The blueprint requires weights and the recovery curve to be calibrated and versioned before production. These are initial constants, **not calibrated against real sessions**, kept together in `FOCUS_POLICY`; any change must change the version. The response says `provisional: true`.

`score = max(0, round(100 - sum over types of min(cap, sum over violations of base x 0.5^(age / 10 min))))`

| Violation | Base deduction | Cap per type |
|---|---:|---:|
| `TAB_HIDDEN` | 6 | 40 |
| `FULLSCREEN_EXIT` | 5 | 30 |
| `WINDOW_BLUR` | 2 | 10 |

- **Time-weighted recovery:** `age` is the time from the event to the evaluation time. A violation counts in full when it has just happened and half after 10 minutes of sustained focus, so recent violations weigh more and old ones fade. The events themselves are never removed or changed; the evidence keeps the undecayed `rawDeduction` next to the `remainingDeduction`.
- **Same occurrence reported twice:** a `WINDOW_BLUR` within 1 s of a `TAB_HIDDEN` is the browser reporting one thing twice and is not counted (shown as `ignoredAsDuplicate`).
- **No deduction:** `TAB_VISIBLE`, `WINDOW_FOCUS`, `FULLSCREEN_ENTER`, `CLIENT_RECONNECTED`, `TECHNICAL_INTERRUPTION`, and anything to do with idleness.
- **Evaluation time:** a running interview is scored now; a finished one at the moment it ended, so reading it later never changes the number. Events dated after that moment do not count.
- **Computed on read** from the stored events: it is not stored, so it cannot be forged or go stale, and a new version can recompute honestly. A score sent by the client is refused.
- The range is 20 to 100 in practice, because of the caps (40 + 30 + 10); the floor of 0 is a safeguard.
- `null` with a `reason` for an interview that was not monitored.

## 6. Schema and migration

One additive migration `20261220000000_behaviour_events`: a new enum `BehaviourEventType` and a new table `BehaviourEvent` with a cascade foreign key to `Interview` and a restrict foreign key to `User`. Nothing existing is altered. **Applied to local databases only, not to Neon.** `prisma migrate diff` reports no drift on the new table.
Without the table: acknowledging and starting still work (they use `Interview.configuration`), and the three routes that touch events answer `503 FEATURE_UNAVAILABLE`. Tested.

## 7. Compatibility

- **Breaking for the unmodified frontend:** starting a Stress interview now needs the acknowledgement first. See the frontend document.
- `GET /interviews/{id}` for STRESS gains `monitoring`. Reports and the rating are unchanged. `GET /stress/config` gains `monitoring`.
- Interviews created before this phase were never acknowledged; they run as before, unmonitored.
- The existing tests that start a Stress interview (`lifecycle`, `platform`, `rating` and the Phase 2 suite) now acknowledge first, and `lifecycle` also asserts the gate; the route list in `openapi.test.ts` includes the new router.

## 8. Not in this phase

The five-metric Stress report and `/stress/metrics`, `/stress/report` (Phase 4), a stored `StressMetric`, AI evaluation (D9), leaderboard and admin configuration (D10), calibration of the Focus constants, retention or deletion of events, an administrator's view of a candidate's events, and any frontend change.
