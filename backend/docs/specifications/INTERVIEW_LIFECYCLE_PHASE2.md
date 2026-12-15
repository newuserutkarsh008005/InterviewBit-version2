# Interview lifecycle and Stress mode: Phase 2 specification

Policy versions: `stress-selection-v1.1`, `interruption-v1.1` (both revised after the Phase 2 review; the v1.0 of each was never released). Rating (`rating-v1.0`, `elo-v1.0`, `practice-improvement-v1.1`) and judging are unchanged.
Contract: [INTERVIEW_LIFECYCLE_API.md](../api/INTERVIEW_LIFECYCLE_API.md). Tests: `test/stress.stages.test.ts` (pure), `test/interview.phase2.db.test.ts` (real PostgreSQL).

## 1. One rule for changing an interview

Everything that changes an interview takes the same row lock first (`SELECT ... FOR UPDATE` on the `Interview` row, `lockInterview`) and then reads the
interview again under it: a transition (start, pause, resume, next, complete, abandon), a skip or return, a graded submission being counted, a
snapshot being saved, expiry, and an interruption grant. Two of them at once are applied one after the other, each on what the last left. This is
what makes the rest of this document safe under concurrency.

## 2. Auto-advance after an accepted submission

When a graded official submission (`kind = SUBMIT`) is stored, it is counted against its question in the **same transaction** (`recordGradedSubmission`):

| Verdict | Effect on the question | Moves on? |
|---|---|---|
| ACCEPTED, question open | attempts +1, status SOLVED, `finishedAt` set, time since the segment began credited to it | Yes: the next pending question is started; in STRESS a new one is assigned for the stage |
| ACCEPTED, question already finished (a second submission that raced the first) | attempts +1 only | No: it closed and advanced once |
| not accepted | attempts +1, stays IN_PROGRESS | No |
| RUN, or an internal error | not an attempt | No |

- The submission row and its counting are written in one transaction. If the interview is no longer ACTIVE at that moment the whole thing rolls back, the submission is marked FAILED and the response is `409 INTERVIEW_STATE_CHANGED`.
- A repeated idempotency key returns the stored result and does nothing else, so it cannot advance twice.
- The question's rating event still happens once, when it finishes (unchanged).
- **Auto-completion (product decision, after review).** When an accepted submission closes the final assigned question, so that nothing further can be started or assigned and no skipped question is still open, the same transaction sets the interview to `COMPLETED` (with `completedAt`). The response says `advance.completed: true`; rating of the interview and the completion notice then follow exactly as for a manual `complete`. In Adaptive and Company modes "final" is the last of the questions chosen at creation. In Stress it is the point where the unused pool is empty (each accept otherwise assigns another). A skipped question that is still open keeps the interview ACTIVE: the candidate returns to it and, once it is accepted, the interview completes. A question closed by a wrong answer is not accepted, so it never completes the interview.
- `POST /interviews/{id}/next` is unchanged (it answers 409 once the interview has completed): it closes the current question as it is and moves on. After an accepted submission the current question is already the next one, so `next` skips that one, as it always skipped the current one.
- A finished question, a pending one and a skipped one take no submissions (`409 QUESTION_NOT_ACTIVE`).

## 3. Navigation

`POST /interviews/{id}/questions/{questionId}/skip` and `/return` (`questionId` is the interview question id). Same behaviour in every mode. Only for an ACTIVE interview.

- **Skip** is allowed only for the question being worked on. It becomes `SKIPPED` with `finishedAt = null`: set aside, still open. Attempts, submissions, snapshot and time are kept. The interview then moves to the next pending question (in STRESS, to a new one for the current stage).
- **Return** is allowed only for a `SKIPPED` question with no `finishedAt`. The question being worked on, if any, is set aside the same way, and the returned one becomes IN_PROGRESS. Its original `startedAt` is kept.
- A skipped question is not "current" anywhere (`active-question`, timer credit, expiry). When the interview ends, open skipped questions are closed as FAILED if they had a graded attempt and SKIPPED if not, as before.
- Time: the time since the current segment began is credited to the question being left, and the segment restarts for the one now being worked on.
- **Stage never changes by navigating.** In STRESS the stage follows the clock only (section 4).
- **Skip cap (Stress).** Each skip draws a new question, so at most **3** questions may be set aside (open) at once; a fourth skip is refused with `409 SKIP_LIMIT_REACHED` and changes nothing. Returning to a skipped question sets the current one aside in its place, so the count stays; finishing one frees a place. The number 3 is a chosen limit (`STRESS_MAX_SET_ASIDE`), not taken from an earlier requirement.

## 4. Stress selection: `stress-selection-v1.1`

The timer is split 20% / 40% / 40%: stage 1 `WARM_UP` (Easy) for the first 20%, stage 2 `CORE` (Medium) up to 60%, stage 3 `PEAK` (Hard) for the rest.
Elapsed time is measured against `durationSec` from the pause-adjusted deadline, with granted extensions added back, so an extension does not move a boundary.

- A STRESS interview is created with **one** question (stage 1). Each further question is assigned when the candidate needs one: after an accepted submission, `next` or a skip. It is chosen for the stage the clock is in at that moment.
- **The difficulty comes from the stage and nothing else.** It does not look at the candidate's weak topics, rating or history of mistakes.
- **Variety inside a difficulty (new in v1.1).** Among the unused questions of the difficulty a stage calls for, the order is:
  1. questions this candidate was **not served in any of their earlier Stress interviews** come first;
  2. then a fixed order derived from `sha256(interviewId + ":" + slug)`: identical every time for one interview (reproducible, testable) and different for every interview. It is not random and it is not a difficulty rule; it only chooses among questions the stage already allows. Ties break by slug.
  v1.0 took the lowest-rated (Easy, Medium) or highest-rated question, which gave every candidate the same sequence. Rating no longer orders questions; the selection reason still records the question's rating.
- **Hard fallback:** the bank has no active Hard question. In stage 3 an unused **Medium** question is served (by the variety order) and the selection reason records
  `fallback: { requested: "HARD", used: "MEDIUM", label: "Medium fallback for a hard stage", reason: "No unused active HARD question is available" }`.
  It appears in `GET /interviews/{id}/summary` and in the report's question entries (`selection`). When a Hard question is later published the fallback stops by itself. (The earlier wording "highest-rated unused Medium" is superseded by the variety order, as approved.)
- If a stage's own difficulty is used up, the next difficulty in a fixed order serves it (Easy: Easy, Medium, Hard; Medium: Medium, Hard, Easy; Hard: Hard, Medium, Easy), recorded the same way. When nothing is left, no question is assigned (`next` answers `NO_NEXT_QUESTION`; after an accepted answer the interview completes, section 2).
- No question is served twice in one interview. Draft questions are never used.
- The reason also records `servedInEarlierStressSession` and a plain-language `ordering`.
- Other modes still use `selection-v2` and the questions picked at creation.

## 5. Snapshots

`PUT /interviews/{id}/questions/{questionId}/snapshot` stores the latest editor contents `{ language, sourceCode }` for a question.

- Storage: table `InterviewQuestionSnapshot`, one row per interview question (primary key `interviewQuestionId`), separate from `CodeSubmission`, which stays immutable history. Deleted with its question.
- **Last write wins**; `revision` counts writes. There is no ordering by client time.
- Accepted while the interview is ACTIVE (before its deadline) or PAUSED, for a question that has been reached and is not finished (including a skipped one).
- Refused with `409 INTERVIEW_FINALIZED` once the interview is COMPLETED, ABANDONED or EXPIRED. The check is made under the interview lock, the same lock expiry takes, so a snapshot is either stored before the deadline or refused after it.
- Size limit is `ONLINECOMPILER_MAX_SOURCE_BYTES`, as for submissions. A snapshot is never judged, counted or shown back by the API.

## 6. Timeout

When the deadline passes (found by any read, as before) the interview becomes EXPIRED under the lock and records `configuration.timeout = { state: "PENDING", deadline, interviewQuestionId }`, the question being worked on at that moment. Its time is credited up to the deadline and open questions are closed as before.

Settlement (`settleTimeout`) then runs:

| Situation | `timeout.outcome` |
|---|---|
| no question was being worked on | `NO_QUESTION` |
| no snapshot for it (or the snapshot table is not there yet) | `NO_SNAPSHOT` |
| snapshot in a language the judge does not handle (C, C++, Java) | `UNSUPPORTED_LANGUAGE` |
| the question has no tests, or more than the limit | `NOT_JUDGEABLE` |
| judged | `SUBMITTED` |
| the judge failed | `PROVIDER_FAILURE` |

- The snapshot is submitted as a normal official submission through the same `judge`: `kind SUBMIT`, `idempotencyKey = timeout:<interviewQuestionId>`, `createdAt` = the deadline, `diagnostics.source = TIMEOUT_SNAPSHOT`. It counts as an attempt on the question (SOLVED if accepted, otherwise FAILED) and is rated with the interview.
- **Idempotent:** the key is unique per question, so concurrent or repeated settlement submits once. The submission, its effect on the question and the `SETTLED` mark are written in one transaction. A claim that has been running over 3 minutes belongs to a process that died; it is closed as failed and the interview is settled.
- **A provider failure at timeout is not retried.** The failed row stays on record (an internal error is not an attempt) so history is never rewritten.
- Only the question being worked on is submitted. A skipped question's snapshot is not.
- Rating and the report wait for settlement: `GET /interviews/{id}/report` and `/stress` answer `409 REPORT_NOT_AVAILABLE` ("still being judged") until `timeout.state` is `SETTLED`.
- Settlement runs on the first read after expiry, because there is no background worker (AI/job execution is a later decision). An interview nobody reads is settled when it is next read. Reads (`GET /interviews/{id}`) therefore may take as long as one judge call.

## 7. Technical interruptions: `interruption-v1.1`

Only in a **STRESS** interview that is ACTIVE and before its deadline. Time is given back only for a failure of the platform that the server itself **verified**. A failure that cannot be verified, or that the candidate's own code could cause, gives nothing.

| Qualifies (verified) | Does not qualify |
|---|---|
| the provider answered that our key is rejected, missing, or its quota is spent (`ONLINECOMPILER_INVALID_KEY`, `_KEY_MISSING`, `_QUOTA_EXCEEDED`) | a client disconnect (the server cannot see one) |
| the provider itself answered 503 (`ONLINECOMPILER_UNAVAILABLE`, status 503) | the provider could not be reached, **but an independent check says it is up** (a single dropped request) |
| the provider could not be reached **and** an independent check also fails: the public compiler list does not answer within 5 s (costs no quota) | `ONLINECOMPILER_TIMEOUT` (a candidate's program can cause it) |
| the question has no usable tests (`QUESTION_NOT_JUDGEABLE`, our own data) | an unreadable or non-JSON reply (`ONLINECOMPILER_INVALID_RESPONSE`), any other provider status (`ONLINECOMPILER_REQUEST_FAILED`), an "Internal Error" verdict |
| | an unexpected exception while judging, any validation error, an unsupported language, any other mode |

v1.0 also granted for `INVALID_RESPONSE`, `REQUEST_FAILED` and any unexpected exception; those are removed.

- Grant = the time the failed call took, rounded up, at least 1 s, **at most 60 s per interruption and 120 s per session**. `expiresAt` moves later by exactly that. A failure after the budget is spent is recorded with `grantedSec: 0`.
- One submission is counted once (the grant is keyed by its id). Concurrent grants cannot exceed the budget.
- The failed submission stays on record as FAILED and is not an attempt. The error response carries `error.details.interruption`; `GET /interviews/{id}` shows `extensions` for STRESS interviews and the report lists them.
- Recorded in `Interview.configuration.interruptions`; no schema change.

## 8. Schema and migration

One additive migration, `20261219000000_interview_question_snapshots`: a new table and its foreign key. Nothing existing is altered. Not applied to Neon.
The code tolerates the table being absent: expiry still settles (`NO_SNAPSHOT`) and `PUT .../snapshot` answers `503 FEATURE_UNAVAILABLE`.
No `StressSession` table; stress data stays on `Interview`.

## 9. Compatibility notes

- Existing interviews: a `SOLVED` question with no `finishedAt` (the old "solved but still current" state) is still treated as current, so an interview in progress at deploy time behaves as before until the candidate moves on.
- STRESS interviews now hold one assigned question at a time, so `questions` grows as the session goes. `/stress/config` no longer says "three questions".
- Responses only gain optional fields (`advance`, `timeout`, `extensions`, report `selection`, `timeout`, `interruptions`).
- **Pause (product decision, after review):** `POST /interviews/{id}/pause` is refused for STRESS (`409 PAUSE_NOT_ALLOWED`); the clock runs without a break. Adaptive and Company interviews pause and resume as before. A Stress interview that is already PAUSED (made before this rule) can still be resumed.

## 10. Not in this phase

Behavioural events, warnings and Focus Score (D8), AI evaluation jobs (D9), leaderboard and admin configuration (D10), a background worker for timeouts, and any frontend change.

## 11. Stress measures: `stress-v1.1`

Why: `stress-v1.0` divided by all questions of the interview. When every question was assigned at creation that was the number the candidate faced; with one-at-a-time assignment it would change with how many questions the system happened to assign.

**`timeManagement` = questions you reached that received an official submission / questions you reached.**

| Question state | In the numerator | In the denominator |
|---|---|---|
| Reached and submitted: solved, failed, or set aside after a submission | yes | yes |
| Reached, skipped without a submission | no | yes |
| Reached, left unanswered (current at the end, or timed out with nothing submitted) | no | yes |
| Not reached: assigned or pending, never started, no attempt (including one closed as `SKIPPED` by the end of the interview) | no | no |

- **Reached** = the question has a start time, or an official attempt. The status is not used for this: ending an interview closes never-started questions as `SKIPPED`.
- **A submission counts for you whatever its verdict.** The measure is about whether the candidate worked the questions they were given, not whether they were right (that is the rating's job). A solved question is always submitted.
- A skip hands over a new question that is reached at once, so skipping without a submission can only lower the score; it cannot be used to raise it. Assigning questions the candidate never reaches changes nothing.
- No reached question gives `score: null`.
- Added fields: `questionsAssigned`, `questionsReached`, `questionsWithSubmission`, `questionsUnanswered`; `perQuestion` lists reached questions only.
- The other four scores (pressure, recovery, clutch, panic) are computed exactly as in v1.0.

**Versions and history.** `configuration.stress.metrics` records the version when a Stress interview is created. An interview without it is measured as `stress-v1.0`, with its original denominator and definition, and is never inferred to be v1.1; its response says `policyVersion: "stress-v1.0"`. There is no migration and no stored score to rewrite: measures are computed on read from the rows, so the version marker is what keeps an old interview's number from changing. Stored reports (`report-v1.0`) do not hold these measures and are unchanged.
`GET /stress/analytics`: `averages.timeManagement` averages `stress-v1.1` interviews only (it carries its `policyVersion`); `timeManagementByPolicy` shows each version separately, and each `history` item carries its `policyVersion`. The four other averages mix both versions because their definition did not change. For a user with older sessions `averages.timeManagement.sessions` is therefore smaller than the number of sessions.
Interviews created during local Phase 2 testing before this change have no marker and would read as v1.0; none exist on Neon, because Phase 2 has not been deployed.

## 12. Verification

Tests: `test/stress.stages.test.ts`, `test/interview.phase2.db.test.ts` (including auto-completion, Stress pause, Company navigation, interruption classification, races and legacy data), and the updated `lifecycle`, `api`, `platform`, `rating` DB suites and `submission.routes` unit test.
