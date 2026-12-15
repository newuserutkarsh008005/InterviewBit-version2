# Behavioural monitoring API (Phase 3)

Paths are under `/api/v1`. Mutating calls need the session cookie and `x-csrf-token`. The examples are real responses from the running API (ids shortened). Rules: [BEHAVIOUR_MONITORING_PHASE3.md](../specifications/BEHAVIOUR_MONITORING_PHASE3.md).

## `POST /interviews/{id}/monitoring/acknowledge`

Body `{ "disclosureVersion": "monitoring-disclosure-v1.0", "acknowledged": true }`. STRESS only, before the interview starts. The text to show is `GET /stress/config` → `monitoring.disclosure`.

```json
{ "data": { "acknowledged": true, "disclosureVersion": "monitoring-disclosure-v1.0", "acknowledgedAt": "2026-12-15T13:34:10.593Z" } }
```

| Status | Code | When |
|---|---|---|
| 400 | `INVALID_REQUEST` | `acknowledged` is not exactly `true`, or an extra field |
| 404 | `INTERVIEW_NOT_FOUND` | not yours |
| 409 | `DISCLOSURE_VERSION_MISMATCH` | stale text; `details.currentVersion` |
| 409 | `MONITORING_NOT_APPLICABLE` | not a Stress interview |
| 409 | `ACKNOWLEDGEMENT_TOO_LATE` | the interview already started unmonitored |

Starting without it:

```json
{ "error": { "code": "MONITORING_ACKNOWLEDGEMENT_REQUIRED", "message": "Acknowledge the focus-monitoring disclosure before starting a Stress interview" } }
```

## `POST /interviews/{id}/behavior-events`

Body `{ "events": [ { "sequenceNumber": 1, "eventType": "TAB_HIDDEN", "occurredAt": "2026-12-15T13:34:10.619Z", "durationMs": 800, "metadata": { "reason": "visibilitychange" } } ] }`. `durationMs` and `metadata` are optional; `metadata` allows only `reason` and `code`. 1 to 50 events, 16 KB. Pick `sequenceNumber` yourself (increasing per interview) and keep it across retries.

```json
{ "data": { "accepted": 3, "duplicates": 0, "totalStored": 3, "warnings": [
  { "type": "TAB_HIDDEN", "atCount": 1, "level": "INITIAL", "severity": 1, "message": "You switched away from the interview tab. Please stay on this tab. Your session continues." },
  { "type": "FULLSCREEN_EXIT", "atCount": 1, "level": "IMMEDIATE", "severity": 1, "message": "You left fullscreen. Please return to fullscreen. Your session continues." } ] } }
```

A later batch that crosses the 3rd and 5th tab switch returns both, in order (`REPEATED` severity 3, `SERIOUS` severity 5). A resent batch returns `accepted: 0`, `duplicates: n`, `warnings: []`.

| Status | Code | When |
|---|---|---|
| 400 | `INVALID_REQUEST` | unknown type or field (including `focusScore`), bad sequence/date/duration, empty or over 50 events, disallowed `metadata` |
| 400 | `INVALID_EVENT_TIMESTAMP` | before the interview started or in the future; `details.eventIndexes` |
| 401, 403 | | no session or CSRF token |
| 404 | `INTERVIEW_NOT_FOUND` | not yours |
| 409 | `MONITORING_NOT_APPLICABLE`, `MONITORING_NOT_ACKNOWLEDGED` | not Stress; or it started unmonitored |
| 409 | `INTERVIEW_NOT_ACTIVE` | not started, or paused |
| 409 | `INTERVIEW_FINALIZED` | ended; only `CLIENT_RECONNECTED` and `TECHNICAL_INTERRUPTION` are taken, for 5 minutes |
| 409 | `EVENT_LIMIT_REACHED` | 2000 events already kept |
| 413 | `PAYLOAD_TOO_LARGE` | over 16 KB |
| 429 | `RATE_LIMITED` | too many batches |
| 503 | `FEATURE_UNAVAILABLE` | the monitoring migration is not applied |

```json
{ "error": { "code": "INVALID_REQUEST", "message": "Invalid request", "details": [ { "code": "unrecognized_keys", "keys": ["focusScore"], "path": [], "message": "Unrecognized key: \"focusScore\"" } ] } }
```

```json
{ "error": { "code": "INVALID_EVENT_TIMESTAMP", "message": "An event happened before the interview started or in the future", "details": { "eventIndexes": [0] } } }
```

```json
{ "error": { "code": "INTERVIEW_FINALIZED", "message": "The interview has ended, so behavioural events are no longer accepted" } }
```

## `GET /interviews/{id}/behavior-events?page=&limit=`

Your own events, oldest first, as reported. `limit` up to 100.

```json
{ "data": { "items": [ { "sequenceNumber": 1, "eventType": "TAB_HIDDEN", "occurredAt": "2026-12-15T13:34:10.619Z", "receivedAt": "2026-12-15T13:34:10.631Z", "durationMs": null, "metadata": null } ], "page": 1, "limit": 2, "total": 7 } }
```

## `GET /interviews/{id}/behavior-summary`

```json
{ "data": {
  "interviewId": "564bd2c5-…", "status": "ACTIVE", "monitored": true,
  "disclosure": { "version": "monitoring-disclosure-v1.0", "acknowledgedAt": "2026-12-15T13:34:10.593Z" },
  "counts": { "TAB_HIDDEN": 5, "TAB_VISIBLE": 1, "WINDOW_BLUR": 0, "WINDOW_FOCUS": 0, "FULLSCREEN_EXIT": 1, "FULLSCREEN_ENTER": 0, "CLIENT_RECONNECTED": 0, "TECHNICAL_INTERRUPTION": 0 },
  "warnings": [ { "type": "TAB_HIDDEN", "atCount": 1, "level": "INITIAL", "severity": 1, "message": "…" }, { "type": "TAB_HIDDEN", "atCount": 3, "level": "REPEATED", "severity": 3, "message": "…" }, { "type": "TAB_HIDDEN", "atCount": 5, "level": "SERIOUS", "severity": 5, "message": "…" }, { "type": "FULLSCREEN_EXIT", "atCount": 1, "level": "IMMEDIATE", "severity": 1, "message": "…" } ],
  "events": { "total": 7, "first": "2026-12-15T13:34:10.619Z", "last": "2026-12-15T13:34:10.645Z" },
  "focus": { "policy": "focus-v1.0", "provisional": true, "score": 65, "evaluatedAt": "2026-12-15T13:34:10.684Z", "reason": null,
    "evidence": { "TAB_HIDDEN": { "counted": 5, "ignoredAsDuplicate": 0, "rawDeduction": 30, "remainingDeduction": 30, "capped": false }, "FULLSCREEN_EXIT": { "counted": 1, "ignoredAsDuplicate": 0, "rawDeduction": 5, "remainingDeduction": 5, "capped": false }, "WINDOW_BLUR": { "counted": 0, "ignoredAsDuplicate": 0, "rawDeduction": 0, "remainingDeduction": 0, "capped": false } },
    "notes": [ "A count of browser events the client reported. It is not evidence of cheating and does not affect your rating.", "…" ] } } }
```

`focus.score` is `null` with a `reason` for an interview that was not monitored. For a finished interview `evaluatedAt` is the moment it ended and the score does not change on later reads.

## `GET /interviews/{id}` (STRESS) and `GET /stress/config`

The interview carries `monitoring: { required: true, disclosureVersion, acknowledged, acknowledgedAt }`. `GET /stress/config` has `monitoring: { required, disclosure: { version, title, text[] }, events, warnings, focusScore }`.
