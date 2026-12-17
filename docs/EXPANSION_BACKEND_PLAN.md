# Expansion: backend plan

Read with [EXPANSION_PLAN.md](EXPANSION_PLAN.md). Built so far: the Aptitude parts (steps B1–B4 and F1–F3).

## 1. Rules

- DSA tables and routes do not change. All migrations only add.
- Answers, explanations and hidden checks are not sent before the user submits.
- Only server-checked work changes a rating. AI output never does.
- Production migrations and imports run only after approval.

## 2. Modules

```
backend/src/modules/
  tracks/     tracks.routes.ts, serialize.ts, grade.ts, rating.ts
  papers/     papers.routes.ts, session.service.ts
  content/    parse.ts, import.ts, import.cli.ts, admin.content.routes.ts
```

`grade.ts` and `rating.ts` are pure functions, so they can be tested without a database. Routes use the existing `guards`, `parse` and `fail` helpers and the response shape `{ data }`.

## 3. Data model

| Model | Main fields | Key rules |
| --- | --- | --- |
| `Track` | slug, name, position, enabled | unique slug. DSA is not a row |
| `Skill` | trackId, slug, name, section, position | unique (trackId, slug) |
| `Passage` | trackId, externalId, text, table or chart data | shared by several items |
| `Item` | skillId, passageId?, externalId, type, prompt, options, answer, explanation, difficulty, rating, data (JSON), status | unique externalId; status DRAFT, PUBLISHED, ARCHIVED |
| `Resource` | skillId or itemId, kind, title, creator, url, language, priority | https links only |
| `Attempt` | userId, itemId, paperSessionId?, response, correct?, score, timeSpentSec | append-only; idempotency key per submit |
| `Paper` | trackId, slug, title, company?, negativeMarking, status | |
| `PaperSection` | paperId, name, position, durationSec | |
| `PaperItem` | sectionId, itemId, position, marks, penalty | |
| `PaperSession` | userId, paperId, status, section, sectionDeadline, snapshot, score | one open session per user |
| `TrackRating` | userId, trackId, rating | starts at 1200 |
| `SkillMastery` | userId, skillId, attempts, correct, mastery | |

A paper session stores a snapshot of its questions and answers, so editing a question later does not change past results. New user data is added to account export and deletion.

## 4. API

All under `/api/v1`, signed in. Writes need CSRF.

| Method and path | Purpose |
| --- | --- |
| `GET /tracks` | Enabled tracks with the user's rating and progress |
| `GET /tracks/:slug` | Sections, skills, mastery |
| `GET /tracks/:slug/items?skill=&difficulty=&page=` | Published items, without answers |
| `GET /items/:id` | One item, without answer |
| `POST /items/:id/attempts` | Check an answer; returns result and explanation |
| `GET /skills/:id/resources` | Videos and notes, by priority |
| `GET /tracks/:slug/papers` | Mocks and company papers |
| `POST /papers/:id/sessions` | Start a run |
| `GET /paper-sessions/:id` | Current section and time left, to resume |
| `PUT /paper-sessions/:id/answers/:itemId` | Save an answer |
| `POST /paper-sessions/:id/next-section` | Close a section |
| `POST /paper-sessions/:id/submit` | Finish and score |
| `GET /paper-sessions/:id/result` | Score, per-section breakdown, explanations |

Admin (`/admin/content`): list, create, edit, publish and archive items, skills, resources and papers; upload a file with a preview; audit log entry for every change.

### Timers
The server owns the deadline. A late answer is refused. Expired sections close when the session is next read or written, so no background job is needed.

### Rating
Updated from the first attempt on each item, using the item's rating against the user's track rating. Repeats update mastery only, so ratings cannot be farmed.

## 5. Content import

`npm run content:import -- <folder> [--apply] [--confirm-host <host>]`

- Reads CSV or JSON from a folder outside the repository.
- Without `--apply` it only reports what would change and every invalid row.
- Matches on `externalId`, so running it twice adds nothing twice.
- Everything arrives as `DRAFT`. An admin publishes it.

## 6. Special tools

| Tool | Server work |
| --- | --- |
| API building | `api_logic` items reuse the existing judge and execution rate limit |
| UI, JavaScript, SQL, command | Serve the task data and save progress. No rating |
| Diagram | Save `{ nodes, edges }`, size-limited. Optional AI comments through the evaluation queue |
| AI interview | Add `trackSlug` to `VoiceInterview`, a prompt and rubric per track, and make the resume optional for these. Existing consent and daily limits stay |

## 7. Limits and security

- New rate limiter for attempts; code and AI routes use the existing ones.
- Zod validation on every body; request body stays at 1 MB.
- A feature switch per track, so an unfinished track stays hidden.
- OpenAPI entries and the docs test updated with each route.

## 8. Delivery

| Step | Work | Done when |
| --- | --- | --- |
| B1 | Models, migration, grading and rating functions | Unit tests pass; migration applies to a local database |
| B2 | Track, item, attempt and resource routes | Database tests show no answer leaks |
| B3 | Importer and admin content routes | A sample file imports twice with no duplicates |
| B4 | Papers and timed sessions | Tests cover expiry, resume, penalties, double submit |
| B5 | AI interview per track | Works with a fake AI provider in tests |
| B6 | Diagram, API building, progress for browser tools | Route tests pass |
