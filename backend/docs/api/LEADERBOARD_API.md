# Leaderboard and administration API

Signed-in session required for every route. Writes need the CSRF token. Envelope `{ "data": ... }`. Examples were captured from the running API.

## GET /api/v1/leaderboard

Query: `page` (default 1), `limit` (default 20, at most 50). Unknown parameters are refused (400). `isYou` marks your own entry.

```json
{
  "data": {
    "items": [
      {
        "rank": 1,
        "name": "Ada L",
        "rating": 1500,
        "tier": "Advanced",
        "isYou": false
      },
      {
        "rank": 2,
        "name": "Grace",
        "rating": 1400,
        "tier": "Advanced",
        "isYou": false
      },
      {
        "rank": 2,
        "name": "Candidate-9ed805",
        "rating": 1400,
        "tier": "Advanced",
        "isYou": false
      },
      {
        "rank": 4,
        "name": "Me Too",
        "rating": 1250,
        "tier": "Intermediate",
        "isYou": true
      }
    ],
    "page": 1,
    "limit": 20,
    "total": 4,
    "minimumRatedActivities": 1,
    "ranking": "Rating, highest first. Equal ratings share a rank."
  }
}
```

Note the shared rank for equal ratings (1, 2, 2, 4). `Candidate-xxxxxx` is the anonymous name of someone who opted in without choosing one.

## GET /api/v1/leaderboard/me

```json
{
  "data": {
    "rank": 4,
    "outOf": 4,
    "rating": 1250,
    "tier": {
      "name": "Intermediate",
      "min": 1000,
      "max": 1399,
      "next": {
        "name": "Advanced",
        "at": 1400,
        "pointsToNext": 150
      }
    },
    "shownAs": "Me Too",
    "visible": true,
    "eligible": true,
    "notListedBecause": null,
    "ratedActivities": 1,
    "minimumRatedActivities": 1
  }
}
```

When you are not listed, `rank` is null and `notListedBecause` says why:

```json
{
  "data": {
    "rank": null,
    "outOf": null,
    "rating": 1100,
    "tier": {
      "name": "Intermediate",
      "min": 1000,
      "max": 1399,
      "next": {
        "name": "Advanced",
        "at": 1400,
        "pointsToNext": 300
      }
    },
    "shownAs": "Candidate-15a0fd",
    "visible": false,
    "eligible": false,
    "notListedBecause": "You have not opted in to the leaderboard",
    "ratedActivities": 1,
    "minimumRatedActivities": 1
  }
}
```

## GET and PATCH /api/v1/users/me/leaderboard-preference

Default (before any change), then after `PATCH { "visible": true, "leaderboardName": "Me Too" }`:

```json
{
  "data": {
    "visible": false,
    "leaderboardName": null,
    "shownAs": "Candidate-60bd2a",
    "anonymous": true,
    "listedNow": false,
    "ratedActivities": 1,
    "minimumRatedActivities": 1,
    "nameRules": {
      "minLength": 3,
      "maxLength": 24,
      "allowed": "Letters, digits, spaces, dots, underscores and hyphens; it must start and end with a letter or digit",
      "reserved": "Names that look like staff or like the anonymous codes (Candidate-...) are not available"
    },
    "privacy": "Only a rank, your leaderboard name (or an anonymous code), your rating and your tier are shown. Your sign-in name, email, picture and activity are never shown. Turning visibility off removes you at once."
  }
}
```

```json
{
  "data": {
    "visible": true,
    "leaderboardName": "Me Too",
    "shownAs": "Me Too",
    "anonymous": false,
    "listedNow": true,
    "ratedActivities": 1,
    "minimumRatedActivities": 1,
    "nameRules": {
      "minLength": 3,
      "maxLength": 24,
      "allowed": "Letters, digits, spaces, dots, underscores and hyphens; it must start and end with a letter or digit",
      "reserved": "Names that look like staff or like the anonymous codes (Candidate-...) are not available"
    },
    "privacy": "Only a rank, your leaderboard name (or an anonymous code), your rating and your tier are shown. Your sign-in name, email, picture and activity are never shown. Turning visibility off removes you at once."
  }
}
```

PATCH body: `visible` (boolean) and/or `leaderboardName` (string, or `null` to clear). At least one is required and unknown fields are refused. Errors:

| Status | Code | When |
|---|---|---|
| 400 | `INVALID_REQUEST` | empty body, wrong types, unknown fields |
| 400 | `INVALID_LEADERBOARD_NAME` | name breaks the rules |
| 403 | | missing CSRF token |
| 409 | `LEADERBOARD_NAME_TAKEN` | someone else has it, ignoring case and separators |
| 503 | `FEATURE_UNAVAILABLE` | table not created yet |

```json
{
  "error": {
    "code": "LEADERBOARD_NAME_TAKEN",
    "message": "That name is already taken"
  }
}
```

```json
{
  "error": {
    "code": "INVALID_LEADERBOARD_NAME",
    "message": "Names that look like staff or like the anonymous codes (Candidate-...) are not available"
  }
}
```

## Administration (read-only)

Administrators only; anyone else gets:

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "Insufficient permissions"
  }
}
```

`GET /admin/stress/config` returns `readOnly`, `changeProcess`, `versions`, `durationSec`, `stages`, `skipLimit`, `interruptions`, `monitoring.limits` and `focus`. `GET /admin/ai/config` (excerpt):

```json
{
  "data": {
    "readOnly": true,
    "changeProcess": "Settings are environment variables and versioned constants in code. Changing one needs a configuration change and a redeploy; this API only reads them.",
    "provider": {
      "name": "gemini",
      "model": null,
      "host": "generativelanguage.googleapis.com",
      "apiKeyConfigured": true,
      "available": true
    },
    "versions": {
      "interviewEvaluation": "ai-interview-v1.0",
      "practiceAnalysis": "ai-practice-v1.0",
      "prompt": "ai-prompt-v1.0"
    },
    "enabled": true,
    "budget": {
      "perUserPerDay": 5,
      "globalPerDay": 100,
      "maxInputChars": 60000
    },
    "retries": {
      "maxAttempts": 3,
      "maxManualRetries": 2
    },
    "timing": {
      "requestTimeoutMs": 120000,
      "leaseSeconds": 210,
      "backgroundWorker": false,
      "pollIntervalMs": 1000
    },
    "usage": {
      "last24Hours": {
        "requested": 31,
        "byStatus": {
          "FAILED": 7,
          "PENDING": 6,
          "COMPLETED": 18
        }
      }
    }
  }
}
```

`GET /admin/evaluations/{id}`:

```json
{
  "data": {
    "id": "e60be8b3-148c-441a-b5ed-524cb9b04b87",
    "kind": "INTERVIEW",
    "status": "FAILED",
    "userId": "aa73d098-21a0-4ba1-88af-86ad259d6aad",
    "interviewId": "afbba43a-e317-4272-b64c-b5c5d2cd1883",
    "practiceSubmissionId": null,
    "questionSlug": null,
    "evaluationVersion": "ai-interview-v1.0",
    "promptVersion": "ai-prompt-v1.0",
    "provider": "gemini",
    "model": "gemini-3.6-flash",
    "attempts": 3,
    "maxAttempts": 3,
    "manualRetries": 0,
    "runAfter": "2026-12-15T14:10:47.407Z",
    "lockedUntil": null,
    "failureCode": "PROVIDER_UNAVAILABLE",
    "inputTokens": null,
    "outputTokens": null,
    "resultStored": false,
    "requestedAt": "2026-12-15T14:10:47.407Z",
    "startedAt": null,
    "completedAt": null
  }
}
```

`POST /admin/evaluations/{id}/retry` returns the same object with `status: "PENDING"` and `attempts: 0`. Errors: `404 EVALUATION_NOT_FOUND`, `409 EVALUATION_NOT_FAILED`, `503 AI_DISABLED`, `403` without CSRF.

## Account export

`GET /users/me/export` also returns `leaderboardPreference` (`visible`, `leaderboardName`, `updatedAt`) or `null`.
