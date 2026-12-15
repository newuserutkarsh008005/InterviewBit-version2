# Rating API

Base path `/api/v1`. Both endpoints require sign-in and are read-only, so no CSRF token is needed. Responses use `{ "data": ... }`.
Another user's records are never returned. Nothing here exposes hidden tests, reference solutions or judge output.
The machine-readable contract is `openapi.yaml`. Calculation rules: [RATING_V1_SPECIFICATION.md](../specifications/RATING_V1_SPECIFICATION.md).

| Method | Path | Purpose |
|---|---|---|
| GET | `/ratings/me` | Profile rating, tier and the ten most recent changes |
| GET | `/ratings/breakdown` | Factor-level explanation of one rating change |
| GET | `/ratings/current` | Existing: rating, policy, counts, last change |
| GET | `/ratings/history` | Existing: paged changes, newest first |

`/ratings/history` and `/ratings/current` now include `source`, `performanceScore`, nullable `interviewId` and `question`, and report
rows from before rating-v1.0 as `policyVersion: "legacy-pre-v1.0"`.

## GET /ratings/me

Errors: 401 unauthenticated, 429 rate limited.

Real response from the test database (a practice question failed once, then solved; `reasons` omitted from `recent`):

```json
{
  "data": {
    "rating": 1219,
    "tier": { "name": "Intermediate", "min": 1000, "max": 1399, "next": { "name": "Advanced", "at": 1400, "pointsToNext": 181 } },
    "startingRating": 1200, "minimumRating": 400, "maximumRating": 3000,
    "ratedQuestions": 1, "highest": 1219, "lowest": 1200,
    "lastUpdatedAt": "2026-12-15T09:41:34.700Z",
    "formulaVersion": "rating-v1.0", "transitionVersion": "elo-v1.0", "benchmarkVersion": "benchmarks-none-v1",
    "recent": [
      { "createdAt": "2026-12-15T09:41:34.700Z", "ratingBefore": 1200, "ratingAfter": 1219, "delta": 19, "policyVersion": "rating-v1.0",
        "source": "PRACTICE_QUESTION", "performanceScore": 84, "interviewId": null, "question": { "slug": "reverse-linked-list" } }
    ]
  }
}
```

A new user: `rating` 1200, `ratedQuestions` 0, `recent` empty, `lastUpdatedAt` null.

## GET /ratings/breakdown

Query: `historyId` (uuid, optional). Defaults to the latest change. Errors: 400 invalid `historyId`; 404 `RATING_RECORD_NOT_FOUND`
(unknown, or someone else's); 401; 429. With no rated question at all it returns `{ "data": null }`.

```json
{
  "data": {
    "historyId": "48c91937-648a-4142-b045-cb4b8b4d5be8", "createdAt": "2026-12-15T09:41:34.700Z",
    "source": { "type": "PRACTICE_QUESTION", "interviewId": null, "question": { "slug": "reverse-linked-list" } },
    "rating": { "before": 1200, "after": 1219, "delta": 19, "tier": { "name": "Intermediate", "min": 1000, "max": 1399, "next": { "name": "Advanced", "at": 1400, "pointsToNext": 181 } } },
    "performanceScore": 84,
    "formulaVersion": "rating-v1.0", "transitionVersion": "elo-v1.0", "benchmarkVersion": "benchmarks-none-v1",
    "factors": {
      "correctness":          { "status": "scored", "value": 100, "weight": 0.45, "effectiveWeight": 0.6,    "contribution": 60,    "detail": "8 of 8 tests passed by the best attempt" },
      "difficulty":           { "status": "scored", "value": 30,  "weight": 0.15, "effectiveWeight": 0.2,    "contribution": 6,     "detail": "EASY question, best attempt passed at least 70% of tests" },
      "timeEfficiency":       { "status": "unavailable", "value": null, "weight": 0.10, "effectiveWeight": 0, "contribution": null, "detail": "No expected-time benchmark exists for this question" },
      "submissionEfficiency": { "status": "scored", "value": 85,  "weight": 0.10, "effectiveWeight": 0.1333, "contribution": 11.33, "detail": "1 failed graded submission before the first acceptance" },
      "runtimeEfficiency":    { "status": "unavailable", "value": null, "weight": 0.08, "effectiveWeight": 0, "contribution": null, "detail": "No runtime benchmark exists for python on this question" },
      "memoryEfficiency":     { "status": "unavailable", "value": null, "weight": 0.07, "effectiveWeight": 0, "contribution": null, "detail": "No memory benchmark exists for python on this question" },
      "debugging":            { "status": "scored", "value": 100, "weight": 0.05, "effectiveWeight": 0.0667, "contribution": 6.67,  "detail": "Pass rate went from 0% on the first failed attempt to 100% at best afterwards: 100% of the initial gap closed" }
    },
    "unavailableFactors": ["timeEfficiency", "runtimeEfficiency", "memoryEfficiency"],
    "notApplicableFactors": [],
    "gradedSubmissions": 2,
    "bestAttempt": { "passedTests": 8, "totalTests": 8, "verdict": "ACCEPTED" },
    "transition": { "transitionVersion": "elo-v1.0", "userRating": 1200, "questionRating": 1400, "expectedScore": 0.2403, "actualScore": 0.84, "rawChange": 19.19, "delta": 19, "ratingAfter": 1219, "capped": false },
    "practice": { "kind": "BASELINE" },
    "note": null
  }
}
```

(Whitespace and the `contribution` rounding in the real response are as returned; the example is reformatted for reading.)

`practice` is `{ "kind": "BASELINE" }` or `{ "kind": "IMPROVEMENT", "baselineHistoryId": "..." }` for practice events and null otherwise. For an improvement, `transition` has `kind: "PRACTICE_IMPROVEMENT"`, `version` (`practice-improvement-v1.1`), `baselinePerformanceScore`, `referencePerformanceScore`, `improvement`, `cumulativeImprovement`, `cumulativeCredit`, `previouslyCredited`, `minImprovement` (10), `rawChange` and `delta` (`cumulativeCredit - previouslyCredited`, limited to 30). A repeated practice attempt that does not beat the best earlier score by 10 points creates no rating event.

For a row from before rating-v1.0: `formulaVersion: "legacy-pre-v1.0"`, `performanceScore`, `factors`, `transition` and `bestAttempt` are
null, and `note` explains why.

## Side effects

None from these endpoints. Ratings change only as a side effect of finishing a question: an accepted submission, `POST /interviews/{id}/next`,
`/complete`, `/abandon`, interview expiry, or ending or abandoning a practice session. Each rating change also creates a `RATING_CHANGED` notification.
