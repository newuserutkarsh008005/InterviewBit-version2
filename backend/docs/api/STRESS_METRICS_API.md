# Stress metrics and report API

Both routes need a session. They are `GET`s, so no CSRF token. Envelope `{ "data": ... }`. Examples below were captured from the running API.

## GET /api/v1/interviews/{id}/stress/metrics

The five independent scores of a finished Stress interview. Calculated once and stored; later calls return the same numbers.

| Status | Code | When |
|---|---|---|
| 200 | | finished (`COMPLETED` or `EXPIRED`) and final code judged |
| 401 | | no session |
| 404 | `INTERVIEW_NOT_FOUND` | unknown id, malformed id, or another user's interview |
| 409 | `REPORT_NOT_AVAILABLE` | still running, or timeout code still being judged (retry shortly) |
| 409 | `NOT_A_STRESS_INTERVIEW` | other modes |

```json
{
  "data": {
    "interviewId": "ac9e6a0b-fb2b-4191-b957-1e971acf243c",
    "mode": "STRESS",
    "status": "COMPLETED",
    "scoringVersion": "stress-v2.0",
    "pressureScore": null,
    "panicScore": 100,
    "recoveryScore": 100,
    "clutchScore": null,
    "focusScore": 89,
    "calculatedAt": "2026-12-15T13:44:51.591Z",
    "persisted": true,
    "evidence": {
      "context": {
        "timeManagement": {
          "score": 50,
          "numerator": 1,
          "definition": "Percent of the questions you reached that received an official submission. Questions assigned but never reached are not counted; a reached question you skipped or left unanswered counts against you, and a submitted one counts for you whatever its verdict",
          "denominator": 2,
          "durationSec": 1800,
          "perQuestion": [
            {
              "status": "SOLVED",
              "attempts": 2,
              "position": 1,
              "timeSpentSec": 0
            },
            {
              "status": "SKIPPED",
              "attempts": 0,
              "position": 2,
              "timeSpentSec": 0
            }
          ],
          "timeSpentSec": 0,
          "timeUsedRatio": 0,
          "questionsReached": 2,
          "questionsAssigned": 2,
          "questionsUnanswered": 1,
          "questionsWithSubmission": 1
        }
      },
      "metrics": {
        "focus": {
          "score": 89,
          "policy": "focus-v1.0",
          "reason": null,
          "evidence": {
            "TAB_HIDDEN": {
              "capped": false,
              "counted": 1,
              "rawDeduction": 6,
              "ignoredAsDuplicate": 0,
              "remainingDeduction": 6
            },
            "WINDOW_BLUR": {
              "capped": false,
              "counted": 0,
              "rawDeduction": 0,
              "ignoredAsDuplicate": 0,
              "remainingDeduction": 0
            },
            "FULLSCREEN_EXIT": {
              "capped": false,
              "counted": 1,
              "rawDeduction": 5,
              "ignoredAsDuplicate": 0,
              "remainingDeduction": 5
            }
          },
          "direction": "HIGHER_IS_BETTER",
          "definition": "100 minus time-weighted deductions for tab switches, fullscreen exits and window blurs the browser reported; recent violations count more and sustained focus reduces the effect of earlier ones. Inactivity is never counted.",
          "evaluatedAt": "2026-12-15T13:44:51.483Z",
          "provisional": true
        },
        "panic": {
          "score": 100,
          "direction": "LOWER_IS_BETTER",
          "numerator": 1,
          "definition": "Percent of retries made within 30 seconds of a failed submission (higher means faster retrying)",
          "denominator": 1
        },
        "clutch": {
          "score": null,
          "direction": "HIGHER_IS_BETTER",
          "numerator": 0,
          "definition": "Percent of questions tried in the final 20% of the timer, unsolved until then, that were accepted",
          "denominator": 0
        },
        "pressure": {
          "score": null,
          "direction": "HIGHER_IS_BETTER",
          "numerator": 0,
          "definition": "Percent of official submissions in the final third of the timer that were accepted",
          "denominator": 0
        },
        "recovery": {
          "score": 100,
          "direction": "HIGHER_IS_BETTER",
          "numerator": 1,
          "definition": "Percent of questions with a failed submission that were later accepted",
          "denominator": 1
        }
      },
      "behaviour": {
        "counts": {
          "TAB_HIDDEN": 1,
          "TAB_VISIBLE": 1,
          "WINDOW_BLUR": 0,
          "WINDOW_FOCUS": 0,
          "FULLSCREEN_EXIT": 1,
          "FULLSCREEN_ENTER": 0,
          "CLIENT_RECONNECTED": 0,
          "TECHNICAL_INTERRUPTION": 0
        },
        "monitored": true,
        "warningsIssued": 2
      },
      "parameters": {
        "rapidRetryMs": 30000,
        "lateFromFraction": 0.667,
        "timingScoresMatch": "stress-v1.1",
        "clutchFromFraction": 0.8
      },
      "scoringVersion": "stress-v2.0"
    },
    "limitations": [
      "Scores describe submission timing and browser events the client reported. They are not a psychological or medical assessment.",
      "Browser focus and fullscreen events are client-reported and can be incomplete or wrong. They are not proof of misconduct.",
      "The five scores are independent: there is no combined Stress Index, and none of them affects the coding rating.",
      "A score is null when there was not enough evidence to calculate it.",
      "The Focus Score uses provisional constants that have not been calibrated against real sessions."
    ]
  }
}
```

Reading `null`: the score had no evidence. Here nothing happened in the final third of the timer (so `pressureScore` and `clutchScore` are null). `panicScore` is lower-is-better; check `evidence.metrics.<name>.direction`. `persisted: false` appears only if the table is not available yet.

## GET /api/v1/interviews/{id}/stress/report

The same scores and evidence plus `summary`, `questions`, `behaviour` and `limitations`. Same errors.

```json
{
  "interviewId": "ac9e6a0b-fb2b-4191-b957-1e971acf243c",
  "status": "COMPLETED",
  "scoringVersion": "stress-v2.0",
  "pressureScore": null,
  "panicScore": 100,
  "recoveryScore": 100,
  "clutchScore": null,
  "focusScore": 89,
  "summary": {
    "durationSec": 1800,
    "startedAt": "2026-12-15T13:44:51.288Z",
    "endedAt": "2026-12-15T13:44:51.483Z",
    "endReason": "COMPLETED",
    "questionsAssigned": 2,
    "questionsReached": 2,
    "questionsSolved": 1,
    "officialAttempts": 2,
    "timeoutOutcome": null,
    "technicalExtensionSec": 0
  },
  "questions": [
    {
      "position": 1,
      "slug": "merge-two-sorted-lists",
      "title": "Merge Two Sorted Lists",
      "difficulty": "EASY",
      "stage": "WARM_UP",
      "fallback": null,
      "status": "SOLVED",
      "attempts": 2,
      "timeSpentSec": 0,
      "verdicts": {
        "WRONG_ANSWER": 1,
        "ACCEPTED": 1
      }
    },
    {
      "position": 2,
      "slug": "odd-even-linked-list",
      "title": "Odd Even Linked List",
      "difficulty": "EASY",
      "stage": "WARM_UP",
      "fallback": null,
      "status": "SKIPPED",
      "attempts": 0,
      "timeSpentSec": 0,
      "verdicts": {}
    }
  ],
  "behaviour": {
    "monitored": true,
    "counts": {
      "TAB_HIDDEN": 1,
      "TAB_VISIBLE": 1,
      "WINDOW_BLUR": 0,
      "WINDOW_FOCUS": 0,
      "FULLSCREEN_EXIT": 1,
      "FULLSCREEN_ENTER": 0,
      "CLIENT_RECONNECTED": 0,
      "TECHNICAL_INTERRUPTION": 0
    },
    "warnings": [
      {
        "type": "TAB_HIDDEN",
        "atCount": 1,
        "level": "INITIAL",
        "severity": 1,
        "message": "You switched away from the interview tab. Please stay on this tab. Your session continues."
      },
      {
        "type": "FULLSCREEN_EXIT",
        "atCount": 1,
        "level": "IMMEDIATE",
        "severity": 1,
        "message": "You left fullscreen. Please return to fullscreen. Your session continues."
      }
    ],
    "events": {
      "total": 3,
      "first": "2026-12-15T13:44:51.448Z",
      "last": "2026-12-15T13:44:51.448Z"
    },
    "note": "Client-reported browser signals. Not verified, and not proof of misconduct."
  },
  "evidence": "\u2026 same object as /stress/metrics \u2026",
  "limitations": "\u2026 same list as /stress/metrics \u2026"
}
```

The report contains verdict counts only: never source code, test cases, hidden data or reference solutions.

## Refusal example

```json
{
  "error": {
    "code": "REPORT_NOT_AVAILABLE",
    "message": "Stress metrics are available once the interview has finished"
  }
}
```

## Account export additions

`GET /users/me/export` now also returns `behaviourEvents`, `codeSnapshots` and `stressScores` (own data only, no `userId` field).
