# Frontend integration requirements: interview lifecycle (Phase 2)

For whoever changes `frontend/`. The backend does not edit frontend files. Contract details and real examples: [INTERVIEW_LIFECYCLE_API.md](INTERVIEW_LIFECYCLE_API.md). Rules: [INTERVIEW_LIFECYCLE_PHASE2.md](../specifications/INTERVIEW_LIFECYCLE_PHASE2.md).

The backend change is additive in its fields, but four behaviours differ from what the current screens assume. They are marked **breaking assumption**.

## 1. Dynamically assigned Stress questions: **breaking assumption**

A Stress interview is created with **one** question; further questions are assigned when needed (after an accepted submission, `next` or a skip), from the stage the clock is in.

- Do not use `questions.length` as the number of questions in a Stress session, in progress text ("2 of 3"), in a progress bar, or to decide whether there is a "next". The list grows. Show the count so far and the time left; do not promise a total.
- Re-read `GET /interviews/{id}` after every accept, `next` and skip; do not predict the next question.
- Questions not yet reached have no content (`question` is absent). Never render them.
- Each question's `selection` (from `/summary` or the report) says its stage (`WARM_UP`, `CORE`, `PEAK`) and, for a fallback, `fallback.label` ("Medium fallback for a hard stage"). Show the label where the difficulty is shown, so a candidate is not told a Hard question is Hard when it is not.
- `GET /stress/config` describes the stages, selection, navigation, pause, completion, timeout and interruption rules in text the UI can reuse.

## 2. Auto-advance: **breaking assumption**

An accepted official submission (`kind: "SUBMIT"`) closes the question and starts the next in the same step.

- Read `data.advance` in the submission response:
  `{ closed, advanced, nextInterviewQuestionId, allQuestionsClosed, completed, skippedInterviewQuestionIds }`.
- **Do not call `POST /interviews/{id}/next` after an accepted answer.** It would set aside the question that has just been started. `next` is now only "give up on the current question and move on".
- On `advanced`, move the editor to `nextInterviewQuestionId` (re-read the interview). Show a short "Accepted. Next question." state, not a confirmation dialog.
- A submission to a closed, pending or skipped question is refused: `409 QUESTION_NOT_ACTIVE`. Disable Submit for any question that is not the one being worked on.
- `advance` is absent for `RUN` and for an internal error (not an attempt).

## 3. Auto-completion: **breaking assumption**

When the final question is accepted, nothing further can be assigned, and no skipped question is still open, `advance.completed` is `true` and the interview is already `COMPLETED` and rated.

- Go straight to the report. Do not show a "Complete interview" button for it, and do not call `complete` (it answers 409).
- If `allQuestionsClosed` is false because of `skippedInterviewQuestionIds`, tell the candidate which questions are still open and offer to return to them. The interview is still running.
- In Stress "final" means the unused pool is exhausted; in practice most Stress sessions end by the timer or by the candidate.
- A manual `complete` is still available while questions remain, and sets aside what is open as before.

## 4. Skip and return

- `POST /interviews/{id}/questions/{questionId}/skip` and `/return` (the id is the interview question id). Replace local state with the returned interview.
- Skipped questions keep their code, attempts and time; they stay open and can be returned to until the interview ends. Show them in a "Set aside" list (`status: "SKIPPED"` and `finishedAt: null`).
- Skip is only for the question being worked on; return only for a set-aside one. Returning sets the current unsolved question aside in its place.
- Stress: at most **3** questions can be set aside at once (`409 SKIP_LIMIT_REACHED`). Show how many places are left; disable Skip at three with the reason.
- Both are refused unless the interview is ACTIVE (`409 INVALID_INTERVIEW_TRANSITION`).
- In Stress, skipping never moves the stage; only the clock does. Do not imply that skipping makes the next question easier.
- Save a snapshot (section 6) before skipping.

## 5. Pause: **breaking assumption**

- A Stress interview cannot be paused: `POST /interviews/{id}/pause` answers `409 PAUSE_NOT_ALLOWED`. Hide or disable Pause for `mode === "STRESS"`, and drop any keyboard shortcut or menu command for it in that mode.
- Adaptive and Company interviews pause and resume as before.
- A Stress interview that is already `PAUSED` (created before this rule) can still be resumed: keep the Resume control for any `PAUSED` interview.

## 6. Snapshots

`PUT /interviews/{id}/questions/{questionId}/snapshot` with `{ language, sourceCode }`. Last write wins.

- Autosave the editor: debounce, about 10 to 20 seconds of inactivity or a meaningful change, and always on skip, on switching question, on submit and when the page is hidden (`visibilitychange`). Send one request at a time per question (queue the latest); do not fire on every keystroke. The general rate limit (600 requests per 15 minutes per IP) is shared with everything else the client does.
- Send the whole editor contents, in the language the editor is set to (`c`, `cpp`, `java`, `python`, `javascript`; judging at timeout supports Python and JavaScript only, other languages are stored and reported as `UNSUPPORTED_LANGUAGE`).
- Size limit is the same as for a submission (`limits.maxSourceBytes` in `GET /config`); `400 INVALID_SNAPSHOT` beyond it.
- Handle: `409 INTERVIEW_FINALIZED` is terminal (stop saving, go to the timeout flow); `409 QUESTION_NOT_ACTIVE` (not reached or finished); `409 INTERVIEW_NOT_ACTIVE` (not started); `503 FEATURE_UNAVAILABLE` means autosave is off on this server (show "your code is not being saved automatically").
- There is no endpoint to read a snapshot back. Keep the editor's own copy (local storage) for restoring a draft after a reload.
- A snapshot is never judged except at timeout, and is never shown to anyone.

## 7. Timeout

When time runs out the server settles the interview by judging the latest snapshot of the question that was being worked on, once.

- Treat `status: "EXPIRED"` from any read, or a `409 INTERVIEW_EXPIRED` from a submission, as the end. Stop the editor and timers.
- Read `timeout` on `GET /interviews/{id}`: `state` is `PENDING` then `SETTLED`; `outcome` is one of `SUBMITTED`, `NO_SNAPSHOT`, `NO_QUESTION`, `UNSUPPORTED_LANGUAGE`, `NOT_JUDGEABLE`, `PROVIDER_FAILURE`.
- While `PENDING` show "Judging your final code" and poll `GET /interviews/{id}` every 2 to 3 seconds (not the report: `GET .../report` and `/stress` answer `409 REPORT_NOT_AVAILABLE` until settled). A read can itself take as long as one judge call, and it is the read that triggers settlement; there is no background job yet.
- On `SETTLED` fetch the report. Use `outcome` for the message ("Your last saved code was submitted", "No code was saved for the last question", and so on). The submission, when there is one, appears in `GET /submissions`.
- Never show the outcome of a timeout submission as the candidate's own submit action.

## 8. Interruptions (Stress)

- When a submission fails with `error.details.interruption`, the platform was verified to have failed: say so, show `grantedSec`, and use the new `expiresAt`. The failed attempt is not counted against the candidate.
- No `details` means no time was granted (a provider timeout, an unreadable reply, any other provider failure, a candidate-code error or an unverified failure). Show the plain error and let the candidate retry. Do not promise extra time.
- Use `GET /interviews/{id}/timer` (`remainingSec`, `expiresAt`, `serverTime`) as the clock; correct local drift against `serverTime`. After a grant the deadline moves later: never cache it.
- `extensions` on a Stress interview lists the grants (`grantedSec` in total, at most 120). A lost connection never grants time: do not offer a "report a problem" shortcut that suggests otherwise.

## 9. Errors to handle

`QUESTION_NOT_ACTIVE`, `NOT_CURRENT_QUESTION`, `QUESTION_NOT_RETURNABLE`, `SKIP_LIMIT_REACHED`, `PAUSE_NOT_ALLOWED`, `INTERVIEW_FINALIZED`, `INTERVIEW_STATE_CHANGED` (the interview ended while code ran: re-read it), `INVALID_INTERVIEW_TRANSITION`, `NO_NEXT_QUESTION`, `REPORT_NOT_AVAILABLE`, `FEATURE_UNAVAILABLE`, `INVALID_SNAPSHOT`. All use the usual `{ error: { code, message, details? } }` envelope; show `message`, branch on `code`.

## 10. Report

`summary.questions[].selection` (stage, served difficulty, fallback), `summary.timeout` (outcome) and `summary.interruptions` (grants). Show a fallback question's label; show the timeout line only when `outcome` is present.

## 11. Existing screens affected

The current Interview screen was read, not changed. Known places to revisit: any use of the question count for Stress, the "Next problem" confirm button (must not follow an accepted answer), any Complete button shown after the last accept, the Pause button and its shortcuts for Stress, and the expiry screen (needs the `PENDING` state).

## 12. Stress measures

`policyVersion` is `stress-v1.1` or `stress-v1.0` per interview; show it with the figures. In v1.1 `timeManagement` is "of the questions you reached, how many you submitted": use `questionsReached` and `questionsWithSubmission` for the wording, not `questions.length`. Do not compare or chart a v1.0 and a v1.1 `timeManagement` as one series; `GET /stress/analytics` already separates them (`timeManagementByPolicy`, `averages.timeManagement.policyVersion`). `averages.timeManagement.sessions` may be smaller than `sessions`.

## 13. Focus monitoring (Phase 3): **breaking assumption**

Full contract: [BEHAVIOUR_API.md](BEHAVIOUR_API.md). Rules: [BEHAVIOUR_MONITORING_PHASE3.md](../specifications/BEHAVIOUR_MONITORING_PHASE3.md). Stress interviews only.

1. **Starting a Stress interview now needs an acknowledgement first.** Before `POST /interviews/{id}/start`, show `GET /stress/config` → `monitoring.disclosure` (all of `text`), get an explicit tick or button, then `POST /interviews/{id}/monitoring/acknowledge` with `{ disclosureVersion, acknowledged: true }`. Otherwise start answers `409 MONITORING_ACKNOWLEDGEMENT_REQUIRED`. Use `interview.monitoring.acknowledged` to skip it when already done. Do not pre-tick or auto-send it. On `DISCLOSURE_VERSION_MISMATCH` re-fetch the text.
2. **Report only these browser signals:** `visibilitychange` (`TAB_HIDDEN`/`TAB_VISIBLE`), window `blur`/`focus`, `fullscreenchange` (`FULLSCREEN_EXIT`/`FULLSCREEN_ENTER`), your own reconnect (`CLIENT_RECONNECTED`) and a detected interruption (`TECHNICAL_INTERRUPTION`). Do not send keystrokes, page contents, URLs or other-tab information, and no inactivity events. `metadata` may only carry a short `reason` or `code`.
3. **Batching:** keep a per-interview counter for `sequenceNumber` (starting at 1 or 0, never reused) and send events in batches every 10 s or so, plus immediately on a tab or fullscreen change when you want the warning promptly. Keep unsent events and resend the same batch (same sequence numbers) after a network error: duplicates are ignored. At most 50 events and 16 KB per batch; the rate limit is about 300 batches per 15 minutes per address.
4. **Show warnings** from the `warnings` array of the response (`message`, `level`, `severity`; scale the styling by severity). They are only returned in the response that crossed the threshold; keep them on screen yourself. `GET /interviews/{id}/behavior-summary` lists all warnings issued so far. Warnings never end the session, so do not show them as the end of the interview. Do not invent warnings from your own counts.
5. **Never compute or send a Focus Score.** A body containing `focusScore` is rejected. Read it from `behavior-summary` (`focus.score`, null when unmonitored, `provisional: true`). Show it as provisional, with `notes`, and never as evidence of cheating.
6. **Errors:** `409 INTERVIEW_FINALIZED` means stop sending focus events (after the end only `CLIENT_RECONNECTED` and `TECHNICAL_INTERRUPTION` are taken, for 5 minutes); `503 FEATURE_UNAVAILABLE` means monitoring is off on this server, so stop retrying and do not block the interview; `400 INVALID_EVENT_TIMESTAMP` means the device clock is off by more than a few seconds, so send server-corrected times (use `serverTime` from `GET /interviews/{id}/timer` to correct drift); `429`: slow down. Events that fail validation are refused with the whole batch.
7. **Interviews created before this phase** are unmonitored (`monitoring.acknowledged` false and already started): do not send events for them (`409 MONITORING_NOT_ACKNOWLEDGED`).
8. Use the existing flow for everything else (timer, snapshots, submissions). Pause is not available in Stress.


## 14. Stress metrics and report (Phase 4)

Use `GET /interviews/{id}/stress/metrics` for the five scores and `GET /interviews/{id}/stress/report` for the full report. Full examples: `docs/api/STRESS_METRICS_API.md`.

* **Show five separate measures. Do not add, average or rank them into one number**, and do not invent a "Stress Index".
* **`null` means "not enough evidence"**, show "Not enough data", never 0 or 100. Pressure and Clutch are null whenever the candidate finished before the last third or fifth of the timer. Focus is null when the session was not monitored.
* **`panicScore` is lower-is-better** and the other four are higher-is-better. Read `evidence.metrics.<name>.direction` and `definition` to label each, and show `definition` as the explanation.
* Show `scoringVersion` somewhere reachable. Treat values as final: a score never changes after it is first shown.
* Focus is client-reported and provisional (`evidence.metrics.focus.provisional`). Show the `limitations` text and never describe any score as proof of cheating or as a psychological assessment.
* Handle `409 REPORT_NOT_AVAILABLE` by retrying after a few seconds (final code still being judged) and `409 NOT_A_STRESS_INTERVIEW` by not offering the screen. The backend alone calculates these; never compute scores in the browser.
* `report.questions` lists only questions the candidate reached; show `verdicts` as counts, there is no code in the report.


## 15. AI evaluation (Phase 5)

Full contract: `docs/api/AI_EVALUATION_API.md`.

* Show the AI review as **a separate section of the report**, after the deterministic Stress report. Never merge AI text into the scores and never present it as a verdict, rating or proof of anything.
* Opening the finished interview's report (`GET /interviews/{id}/report`) already starts the evaluation in the background. Call `GET /interviews/{id}/ai-evaluation` to read it (the first call also starts it if nothing has). **Poll every 3 to 5 seconds** while `status` is `PENDING` or `PROCESSING` and stop on `COMPLETED` or `FAILED`; an evaluation can take a minute or two. Show a progress state, not an error.
* `FAILED`: show `failure.message` (never invent text) and, if the code is not `PROVIDER_REJECTED`, `INPUT_TOO_LARGE` or `EVIDENCE_UNAVAILABLE`, a "Try again" button calling `POST .../ai-evaluation/retry` (send the CSRF token). Handle `409 RETRY_LIMIT_REACHED` by hiding the button. A failed evaluation never blocks the rest of the report.
* Handle `409 REPORT_NOT_AVAILABLE` (retry shortly), `429 AI_DAILY_LIMIT` / `AI_CAPACITY_REACHED` (show "try again tomorrow"), and `503 AI_DISABLED` / `FEATURE_UNAVAILABLE` (hide the section).
* Render `result.questionAnalysis[].observedFacts` and `interpretation` as visibly different things (facts versus the reviewer's reading). Show `result.behaviouralAnalysis.caveat` right next to any behavioural text. Show `notes`.
* Practice: `POST /questions/{slug}/ai-analysis` after an accepted or graded submission, then poll `GET`. Offer it only once the user has a graded submission.
* Never send source code or evidence to the AI from the browser; the backend builds it.


## 16. Leaderboard and profile (Phase 6)

Full contract: `docs/api/LEADERBOARD_API.md`.

* **Opt-in, off by default.** Show a clear choice (for example in Settings) with the privacy text from `GET /users/me/leaderboard-preference` (`privacy`), then `PATCH` it. Never opt a user in silently.
* **Names.** Offer an optional leaderboard name with the rules from `nameRules`; show `shownAs` as the preview. Handle `400 INVALID_LEADERBOARD_NAME` (show the message) and `409 LEADERBOARD_NAME_TAKEN`. Never display the Google name on the leaderboard.
* **The list.** `GET /leaderboard?page=&limit=` (max 50). Show `rank`, `name`, `rating`, `tier`; highlight `isYou`. Equal ranks are normal (1, 2, 2, 4), do not renumber. An empty list is a valid state, not an error.
* **Your place.** `GET /leaderboard/me`: when `rank` is null show `notListedBecause` and, if the user is not opted in, a link to the preference control. `tier.next` gives the points to the next tier.
* **Rating, history, breakdown and tier** use the existing `/ratings/me`, `/ratings/history`, `/ratings/breakdown` routes. Do not compute tiers or ranks in the browser.
* `503 FEATURE_UNAVAILABLE`: hide the leaderboard section.
* **Admin screens** (only if a role-gated admin area is wanted): the four `/admin/...` routes are read-only plus one retry button for failed AI evaluations. Settings cannot be edited from the UI; say so.
