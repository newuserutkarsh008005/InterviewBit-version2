# Voice Interview — frontend plan and API contract

An AI interviewer that speaks and listens. It starts from the candidate's resume and target role, asks spoken questions, then runs a live
coding session where it watches the code and reacts. The browser does speech-to-text and text-to-speech; only text reaches the backend.

Status: the backend database models and stage rules exist. The endpoints below are the design the backend is being built to. Design against them.

## Screens

### 1. Setup
```
┌ Voice Interview ───────────────────────────────────────┐
│ Target role   [ Backend Engineer          ]            │
│ Level         (•) Junior  ( ) Mid  ( ) Senior          │
│ Resume        [ Upload PDF ]  or paste text:           │
│               ┌──────────────────────────────┐         │
│               │ extracted text, editable     │ 4,210 / │
│               └──────────────────────────────┘ 20,000  │
│ Job description (optional)  [ paste ... ]              │
│ [x] I agree my resume text, job text and answers are   │
│     sent to the AI provider for this interview only.   │
│ Microphone: ● ready   Voice: ● supported               │
│                              [ Start interview ]       │
└────────────────────────────────────────────────────────┘
```

### 2. Live conversation
```
┌ Stage: INTRO › RESUME › ROLE › CODING › WRAP-UP ───────┐
│        ( animated orb: idle / AI speaking / listening ) │
│  AI: "Tell me about the payments project you led."     │
│  You: "We built a retry queue..."   (live, greyed)     │
│  [ Hold to talk ]  [ Type instead ]  [ Mute AI ]       │
│  [ End interview ]                          timer 12:40 │
└────────────────────────────────────────────────────────┘
```

### 3. Coding stage
The conversation shrinks to a side panel. The existing Code Studio editor opens with the problem.
```
┌ transcript / orb ─┬ Problem + Code Studio editor ───────┐
│ AI: "What is the  │ (same editor, Run tests, Submit)     │
│ time complexity?" │                                      │
│ [mic] [type]      │ AI reactions appear as a bubble      │
└───────────────────┴──────────────────────────────────────┘
```

### 4. Report
Overall summary, the scores (which can be "not enough evidence"), strengths and concerns, resume observations, coding results, and the full transcript.

## Browser behaviour
- Listening: browser speech recognition. Speaking: browser speech synthesis. Our servers never receive or store audio. Chrome and Edge send speech to their vendor's cloud service to transcribe it, so the consent text says "your browser's speech service may process your voice". Show the text from `GET /config` (`consentText`) and send back `consent: true`.
- Speech recognition works in Chrome, Edge and Safari, not Firefox. Fall back to typing where it is missing.
- The editor sends code changes every few seconds. The server decides whether the AI reacts, at most once per `limits.reactionMinIntervalSec` (default 45). A `null` reaction means silence.
- The candidate can talk over the AI: stop speech synthesis as soon as recognition hears speech.
- Make one `clientTurnId` (a UUID) per answer, and reuse the same one when you retry that answer.

## API
Base path `/api/v1/voice-interviews`. Signed in. Writes need the CSRF token like every other write. Responses are `{ data }` or `{ error: { code, message, details? } }`.

| Call | Request | Response |
|---|---|---|
| `GET /config` | none | `{ enabled, levels, stages, limits, consentVersion, consentText }` |
| `GET /active` | none | `{ active, session: { id, stage, status, targetRole, startedAt } \| null }` |
| `POST /resume` | raw PDF body, `Content-Type: application/pdf` | `{ text, pages, truncated }` |
| `POST /` | `{ targetRole, level, jobDescription?, resumeText, consent: true }` | `201 { id, stage, turn: { position, text }, speak }` |
| `GET /:id` | none | `{ id, status, stage, targetRole, level, startedAt, finishedAt, turns[], question \| null, readyToFinish, resumeChars }` |
| `POST /:id/turns` | `{ clientTurnId, text }` (spoken or typed) | `{ turn, stage, stageChanged, question \| null, readyToFinish, replayed }` |
| `POST /:id/turns/stream` | same as `/turns` | server-sent events: `{type:"sentence",text}` as each sentence is ready, then `{type:"done",data}` (the `/turns` body), or `{type:"error",code,message}`. Errors before the first event are normal JSON. |
| `POST /:id/code-events` | `{ event: "edit" \| "run" \| "stuck", language, sourceCode }` | `{ reaction: string \| null }` |
| `POST /:id/finish` | none | `{ report }` |
| `GET /:id/report` | none | `{ report }` (409 `VOICE_REPORT_NOT_READY` while ACTIVE) |
| `DELETE /:id` | none | `{ deleted: true }` (removes transcript and report; safe to repeat) |

`limits` is `{ resumeCharacters, jobDescriptionCharacters, answerCharacters, sourceCodeCharacters, dailySessions, maxTurns, resumePdfBytes, reactionMinIntervalSec }`. `maxTurns` is the most answers one interview takes (default 30). Use these numbers, not constants in the UI.

- `level` is `junior`, `mid` or `senior`.
- On opening the app, call `GET /active`. If a session is open, offer "Continue" (`GET /:id` gives the transcript) or "Delete". `POST /` while one is open returns 409 `VOICE_SESSION_ACTIVE` with `error.details.sessionId`. Interviews open for more than 6 hours are closed by the server.
- A turn: `turns[]` items are `{ position, speaker: "AI" | "CANDIDATE", stage, text, at }`. Speak `turn.text` aloud.
- `question` is set when the stage becomes CODING, and in `GET /:id` while in CODING. It is the same shape Code Studio uses (`slug, title, difficulty, statement, starterCode, generatedStarters, visibleTests, languages, ...`) and never has hidden tests or a reference solution. Run and Submit use the existing `/execution` and `/practice` endpoints, not this API.
- `GET /:id` returns only `resumeChars`, never the resume text. The server clears the resume text and the code when the interview finishes, is abandoned or is deleted.
- Stages in order: `INTRO`, `RESUME`, `ROLE`, `CODING`, `WRAPUP`. The server decides when to move on, not the model. Wrap-up happens when you call `finish`; show the Finish button when `readyToFinish` is true, though it works at any time.
- Prefer `/turns/stream`: speak each `sentence` event as it arrives so the interviewer starts talking sooner. If it ends without `done`, retry with the same `clientTurnId` (the reply is replayed). `/turns` stays available as the plain fallback.
- Retrying a `POST /:id/turns` with the same `clientTurnId` returns the original reply (`replayed: true`) and changes nothing. If the AI fails (502), nothing was saved, so send the same answer again with the same `clientTurnId`.

### Report
`finish` and `GET /:id/report` return `{ report }`:
- `status`: `COMPLETED`, or `PARTIAL` when the written assessment could not be generated (the transcript and coding results are still there).
- `scores`: `communication`, `technicalKnowledge`, `problemSolving`, `coding`, `overall`. The first four are whole numbers 1 to 5 or `null` (not enough evidence; show "Not enough evidence", never 0). `coding` is `null` when no code was attempted. `overall` is the server's mean of the scores that exist, to one decimal, or `null`.
- `summary`, `assessments { communication, technicalReasoning }`, `strengths[]`, `concerns[]`, `resumeObservations[]`, `evidenceQuality { level: SUFFICIENT | LIMITED | INSUFFICIENT, notes[] }`.
- `codingResults { question: { slug, title, difficulty } | null, attempts[] }`: the judge's real submissions for that question during the interview (`kind, language, verdict, passedTests, totalTests, at`). These are facts, not AI opinions.
- `transcript[]`, `candidateTurns`, `version`.

### Errors the UI should handle
- `AI_DISABLED` (503): AI is not configured.
- `VOICE_LIMIT` (429): daily session cap reached.
- `VOICE_SESSION_ACTIVE` (409): one is already open; `details.sessionId`.
- `VOICE_TURN_LIMIT` (409): the interview is full, finish now.
- `VOICE_TURN_IN_PROGRESS` (409): the previous answer is still being handled; wait and retry with the same `clientTurnId`.
- `VOICE_SESSION_CLOSED` (409): the interview has ended; open the report.
- `VOICE_NOT_CODING` (409): code events are only for the coding stage.
- `VOICE_REPORT_IN_PROGRESS` (409): the report is being built; retry shortly.
- `VOICE_REPORT_NOT_READY` (409), `VOICE_SESSION_NOT_FOUND` (404).
- `RESUME_TOO_LONG` (400), `NOT_A_PDF`, `PDF_TOO_LARGE`, `PDF_NO_TEXT`, `PDF_UNREADABLE` (400): resume problems.
- `AI_PROVIDER_FAILURE` (502): retry the same turn.
- `NO_QUESTIONS_AVAILABLE` (422).

## States to design
- Setup: no microphone permission, unsupported browser, AI not configured, PDF failed to read.
- Live: AI thinking, AI speaking, listening, candidate talking over the AI, network error with retry, a session already open (resume or abandon).
- Coding: editor busy, AI reaction bubble, interviewer asked to wait.
