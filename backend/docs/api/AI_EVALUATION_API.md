# AI evaluation API

All routes need a session. POST routes need the CSRF token. Envelope `{ "data": ... }`. Content below was produced by a scripted test provider, so the wording is placeholder; the shape and fields are exactly what the API returns.

## GET /api/v1/interviews/{id}/ai-evaluation

The first call creates the evaluation job and returns `PENDING`; poll (every few seconds, evaluations can take a minute or more) until `COMPLETED` or `FAILED`.

| Status | Code | When |
|---|---|---|
| 200 | | job exists or was just created |
| 404 | `INTERVIEW_NOT_FOUND` | unknown, malformed or someone else's |
| 409 | `REPORT_NOT_AVAILABLE` | interview not finished, or final code still being judged |
| 429 | `AI_DAILY_LIMIT` / `AI_CAPACITY_REACHED` | budget used (not charged for reading an existing evaluation) |
| 503 | `AI_DISABLED` | no provider configured or switched off |
| 503 | `FEATURE_UNAVAILABLE` | table not created yet |

Just created:

```json
{
  "data": {
    "id": "acccfb7e-5158-4449-a251-04af9a3254ba",
    "kind": "INTERVIEW",
    "status": "PENDING",
    "evaluationVersion": "ai-interview-v1.0",
    "promptVersion": "ai-prompt-v1.0",
    "provider": "gemini",
    "model": "test-model",
    "requestedAt": "2026-12-15T14:00:39.003Z",
    "completedAt": null,
    "result": null,
    "failure": null,
    "retrying": false,
    "notes": [
      "This is a qualitative review. It does not change the judge's verdicts, any test result or your rating.",
      "Observed facts come from the evidence; interpretations are the reviewer's reading of it and may be wrong."
    ]
  }
}
```

Completed (one question shown):

```json
{
  "data": {
    "id": "acccfb7e-5158-4449-a251-04af9a3254ba",
    "kind": "INTERVIEW",
    "status": "COMPLETED",
    "evaluationVersion": "ai-interview-v1.0",
    "promptVersion": "ai-prompt-v1.0",
    "provider": "gemini",
    "model": "test-model",
    "requestedAt": "2026-12-15T14:00:39.003Z",
    "completedAt": "2026-12-15T14:00:39.030Z",
    "result": {
      "strengths": [
        "Clear"
      ],
      "weaknesses": [
        "Little evidence"
      ],
      "codeQuality": "Readable.",
      "evidenceQuality": {
        "level": "LIMITED",
        "notes": [
          "One question reached."
        ]
      },
      "questionAnalysis": [
        {
          "approach": "Direct.",
          "position": 1,
          "complexity": {
            "time": "O(n)",
            "space": "O(1)",
            "matchesExpected": "UNCLEAR"
          },
          "codeQuality": "Readable.",
          "observedFacts": [
            "It was submitted."
          ],
          "interpretation": [
            "Looks careful."
          ],
          "algorithmicReasoning": "Sound.",
          "debuggingAndRecovery": "None needed.",
          "optimizationRecommendations": [
            "None."
          ]
        }
      ],
      "overallAssessment": "A reasonable attempt.",
      "complexityAnalysis": "Linear.",
      "improvementRoadmap": [
        {
          "focus": "Practice",
          "action": "Try harder questions.",
          "priority": 1
        }
      ],
      "behaviouralAnalysis": {
        "caveat": "These are browser signals reported by the candidate's own client. They can be incomplete or wrong, and they are not proof of misconduct.",
        "observedFacts": [
          "One tab switch was reported."
        ],
        "interpretation": [
          "Possibly a brief distraction. Unverified."
        ]
      },
      "algorithmicReasoning": "Sound.",
      "debuggingAndRecovery": "No failures to recover from.",
      "problemSolvingApproach": "Direct.",
      "interviewerObservations": [
        "Concise."
      ],
      "optimizationRecommendations": [
        "None."
      ]
    },
    "failure": null,
    "retrying": false,
    "notes": [
      "This is a qualitative review. It does not change the judge's verdicts, any test result or your rating.",
      "Observed facts come from the evidence; interpretations are the reviewer's reading of it and may be wrong."
    ]
  }
}
```

Failed (generic text only, never the provider's message):

```json
{
  "data": {
    "id": "aa81ec65-ba4d-41ed-a83a-7dd57ef5c00e",
    "kind": "INTERVIEW",
    "status": "FAILED",
    "evaluationVersion": "ai-interview-v1.0",
    "promptVersion": "ai-prompt-v1.0",
    "provider": "gemini",
    "model": "test-model",
    "requestedAt": "2026-12-15T14:00:39.358Z",
    "completedAt": "2026-12-15T14:00:39.373Z",
    "result": null,
    "failure": {
      "code": "PROVIDER_REJECTED",
      "message": "The AI service could not evaluate this request."
    },
    "retrying": false,
    "notes": [
      "This is a qualitative review. It does not change the judge's verdicts, any test result or your rating.",
      "Observed facts come from the evidence; interpretations are the reviewer's reading of it and may be wrong."
    ]
  }
}
```

Not finished:

```json
{
  "error": {
    "code": "REPORT_NOT_AVAILABLE",
    "message": "This is available once the interview has finished"
  }
}
```

`retrying: true` means a failed attempt is waiting to run again by itself. Failure codes: `PROVIDER_QUOTA`, `PROVIDER_UNAVAILABLE`, `PROVIDER_TIMEOUT`, `PROVIDER_REJECTED`, `INVALID_OUTPUT`, `INPUT_TOO_LARGE`, `EVIDENCE_UNAVAILABLE`, `LEASE_EXPIRED`.

## POST /api/v1/interviews/{id}/ai-evaluation/retry

Only while `FAILED` and not permanently failed. Returns the evaluation (back to `PENDING`). Errors: `404 EVALUATION_NOT_FOUND`, `409 EVALUATION_NOT_FAILED`, `409 EVALUATION_NOT_RETRYABLE`, `409 RETRY_LIMIT_REACHED`, `429`, `503`, `403` without CSRF.

## GET and POST /api/v1/questions/{slug}/ai-analysis

POST analyses your latest graded practice submission to the question, once; repeating returns the same job. GET reads it. Result fields: `summary`, `observedFacts`, `strengths`, `issues`, `complexity`, `optimizationRecommendations`, `nextStep`, `evidenceQuality`. Errors: `404 QUESTION_NOT_FOUND`, `404 ANALYSIS_NOT_FOUND` (GET before any request), `409 NO_SUBMISSION`, plus the same `429`/`503` as above. The practice analysis uses the same polling and failure model.

## Account export

`GET /users/me/export` also returns `aiEvaluations` (own data only).
