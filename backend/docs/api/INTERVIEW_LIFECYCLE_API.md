# Interview lifecycle API (Phase 2)

Paths are under `/api/v1`. Mutating calls need the session cookie and the `x-csrf-token` header, as everywhere. Responses use the usual `{ data }` / `{ error }` envelope.
The examples below are real responses captured from the running API (ids and source code shortened). Behaviour: [INTERVIEW_LIFECYCLE_PHASE2.md](../specifications/INTERVIEW_LIFECYCLE_PHASE2.md).

## `POST /submissions`, graded submission: new `data.advance`

On a `SUBMIT` that was graded and counted, the response also carries what happened to the question:

```json
{ "closed": true, "advanced": true, "nextInterviewQuestionId": "2de08610-db4d-458f-ac8b-1dde7c08f73a", "allQuestionsClosed": false, "completed": false, "skippedInterviewQuestionIds": [] }
```

| Field | Meaning |
|---|---|
| `closed` | this submission was accepted and closed the question |
| `advanced` | the next question was started in the same step |
| `nextInterviewQuestionId` | the question now being worked on, or null |
| `allQuestionsClosed` | every question is finished |
| `completed` | this was the final question and the interview **completed itself** (status `COMPLETED`, rated). Go to the report. Never set while a skipped question is still open |
| `skippedInterviewQuestionIds` | questions set aside and still open |

Absent for a `RUN` and for an internal error. A repeated `idempotencyKey` returns the stored submission without it.
Errors added: `409 QUESTION_NOT_ACTIVE` also for a skipped or finished question; `409 INTERVIEW_STATE_CHANGED` if the interview ended while the code ran.

## `POST /interviews/{id}/questions/{questionId}/skip`

Sets the question being worked on aside, still open, and moves on. `questionId` is the interview question id. Returns the interview.

```json
{ "questions": [
  { "position": 1, "status": "SOLVED",      "finishedAt": "2026-12-15T12:39:59.018Z", "attempts": 1 },
  { "position": 2, "status": "SKIPPED",     "finishedAt": null,                       "attempts": 0 },
  { "position": 3, "status": "IN_PROGRESS", "finishedAt": null,                       "attempts": 0 } ] }
```

Errors: `404 INTERVIEW_NOT_FOUND`, `404 QUESTION_NOT_FOUND`, `409 NOT_CURRENT_QUESTION` (only the question being worked on can be skipped), `409 INVALID_INTERVIEW_TRANSITION` (not ACTIVE, e.g. paused), `409 SKIP_LIMIT_REACHED` (Stress only: 3 questions are already set aside).

## `POST /interviews/{id}/questions/{questionId}/return`

Reopens a skipped question that is still open; the current unsolved question is set aside in its place. Returns the interview.
Errors: as above, and

```json
{ "error": { "code": "QUESTION_NOT_RETURNABLE", "message": "Only a skipped question that is still open can be returned to" } }
```

## `PUT /interviews/{id}/questions/{questionId}/snapshot`

Body `{ "language": "c|cpp|java|python|javascript", "sourceCode": "<=ONLINECOMPILER_MAX_SOURCE_BYTES" }`. Last write wins.

```json
{ "data": { "interviewQuestionId": "a63273b6-e1fc-4152-8244-07ca1e14a16e", "language": "PYTHON", "revision": 1, "bytes": 13, "updatedAt": "2026-12-15T12:39:58.984Z" } }
```

| Status | Code | When |
|---|---|---|
| 400 | `INVALID_SNAPSHOT` | missing or oversized code, unknown language |
| 404 | `INTERVIEW_NOT_FOUND`, `QUESTION_NOT_FOUND` | not yours, or not in this interview |
| 409 | `INTERVIEW_NOT_ACTIVE` | the interview has not been started |
| 409 | `QUESTION_NOT_ACTIVE` | the question has not been reached, or is finished |
| 409 | `INTERVIEW_FINALIZED` | the interview is COMPLETED, ABANDONED or EXPIRED (also if the deadline has just passed) |
| 503 | `FEATURE_UNAVAILABLE` | the snapshot migration has not been applied |

```json
{ "error": { "code": "INTERVIEW_FINALIZED", "message": "The interview has ended, so code snapshots are no longer accepted" } }
```

## `POST /interviews/{id}/pause`: refused for Stress

```json
{ "error": { "code": "PAUSE_NOT_ALLOWED", "message": "A Stress interview cannot be paused" } }
```

`409`, and the interview is unchanged. Adaptive and Company interviews pause and resume as before. `resume` still works for a Stress interview that was paused before this rule.

## Timeout: new `timeout` on `GET /interviews/{id}`

```json
{ "status": "EXPIRED", "timeout": { "state": "SETTLED", "outcome": "SUBMITTED", "submissionId": "c6d2ad70-185d-440f-b202-3a124649c390" } }
```

`state` is `PENDING` while the last snapshot is being judged, then `SETTLED`. `outcome`: `SUBMITTED`, `NO_SNAPSHOT`, `NO_QUESTION`, `UNSUPPORTED_LANGUAGE`, `NOT_JUDGEABLE`, `PROVIDER_FAILURE`.
While `PENDING`, `GET /interviews/{id}/report` and `/stress` answer `409 REPORT_NOT_AVAILABLE`; poll `GET /interviews/{id}`. The submission appears in `GET /submissions` like any other. The report's `summary.timeout.outcome` repeats the outcome.

## Interruptions (STRESS only)

When the server observes the execution platform fail on a submission, the error carries the grant:

```json
{ "error": { "code": "ONLINECOMPILER_UNAVAILABLE", "message": "…", "details": { "interruption": {
  "policy": "interruption-v1.1", "grantedSec": 1, "totalGrantedSec": 1, "remainingBudgetSec": 119, "expiresAt": "2026-12-15T13:10:00.108Z" } } } }
```

`GET /interviews/{id}` (STRESS) then shows:

```json
{ "extensions": { "policy": "interruption-v1.1", "perInterruptionMaxSec": 60, "perSessionMaxSec": 120, "grantedSec": 1,
  "events": [ { "at": "2026-12-15T12:39:59.117Z", "kind": "EXECUTION_PROVIDER_FAILURE", "grantedSec": 1 } ] } }
```

Time is granted only for failures the server verified: the provider rejecting our key or quota, answering 503, or being unreachable while an independent check also fails, or a question with no usable tests. No `details` means no time was granted: another mode, a provider timeout, an unreadable reply, any other provider failure, an unexpected error, a candidate-code error, or an unreachable provider that the independent check says is up. When the budget is spent the event is listed with `grantedSec: 0`.

## Stress selection reason

`GET /interviews/{id}/summary` (STRESS), question in the Hard stage with no Hard question active:

```json
{ "policy": "stress-selection-v1.1", "stage": { "name": "PEAK", "number": 3, "elapsedFraction": 0.7, "targetDifficulty": "HARD" }, "difficulty": "MEDIUM",
  "fallback": { "requested": "HARD", "used": "MEDIUM", "label": "Medium fallback for a hard stage", "reason": "No unused active HARD question is available" } }
```

`servedInEarlierStressSession` and `ordering` explain the variety rule. The report's `summary.questions[].selection` has `stage`, `servedDifficulty` and `fallback` for STRESS interviews. `GET /stress/config` describes the stages, selection, navigation, timeout and interruption rules.

## Stress measures: `stress-v1.1`

`GET /interviews/{id}/stress` carries `policyVersion`, the version the interview was created under. For `stress-v1.1` the `timeManagement` measure counts only questions the candidate reached:

```json
{ "policyVersion": "stress-v1.1", "timeManagement": { "score": 50, "numerator": 1, "denominator": 2,
  "definition": "Percent of the questions you reached that received an official submission. …",
  "questionsAssigned": 9, "questionsReached": 2, "questionsWithSubmission": 1, "questionsUnanswered": 1, "perQuestion": [ … two entries … ] } }
```

An interview from before this version answers `"policyVersion": "stress-v1.0"` with the original denominator (all its questions) and no `questions*` fields; it is never rescored. `GET /stress/analytics` averages `timeManagement` over `stress-v1.1` interviews only (`averages.timeManagement.policyVersion`), shows both versions in `timeManagementByPolicy`, and tags each `history` item with its `policyVersion`. Rules: [INTERVIEW_LIFECYCLE_PHASE2.md](../specifications/INTERVIEW_LIFECYCLE_PHASE2.md) section 11.
