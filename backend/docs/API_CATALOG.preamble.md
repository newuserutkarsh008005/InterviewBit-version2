# InterviewBit API catalog

Base URL `/api/v1`. The machine-readable contract is [openapi.yaml](openapi.yaml), also served at `/api/v1/openapi.json`,
`/api/v1/openapi.yaml` and, as a readable page, `/api/v1/docs`. Edit `src/modules/system/openapi.ts` (the endpoint
tables) or `API_CATALOG.preamble.md` (this text), then run `npm run docs -w backend`.

## Conventions

- Success: `{"data": ...}`. Errors: `{"error": {"code", "message", "details?"}}` with the matching HTTP status.
- Paged lists take `page` and `limit` (max 100) and return `data: {items, page, limit, total}`.
  `GET /questions` keeps its original shape: `data: [...]` with a sibling `pagination`.
- Signed-in requests use the `access_token` cookie or `Authorization: Bearer`. Every POST, PATCH and DELETE
  except `/ai/*` also needs `x-csrf-token` matching the `csrf_token` cookie from `GET /auth/csrf`.
- A record that belongs to someone else answers 404, the same as one that does not exist.
- The older `GET /health` (outside `/api/v1`) still works.

## Using the API without a frontend

```bash
curl http://localhost:4000/api/v1/questions?limit=2
curl http://localhost:4000/api/v1/config
# Signed-in calls need a session: sign in at /api/v1/auth/google in a browser, then reuse the cookies.
curl -c jar -b jar http://localhost:4000/api/v1/auth/csrf
curl -b jar -c jar -H "x-csrf-token: $TOKEN" -H "content-type: application/json" \
  -d '{"mode":"ADAPTIVE"}' http://localhost:4000/api/v1/interviews
```

## Status by domain

| Domain | Status | Notes |
|---|---|---|
| Authentication and users | Implemented | Google only; no password authentication. |
| Question bank | Implemented | 20 questions are active (all linked list); 140 drafts stay unpublished. |
| Practice, preferences | Implemented, **needs migration** | `20261216000000_add_practice_and_preferences`. Until applied: sessions, submissions and preferences answer 503 `FEATURE_UNAVAILABLE`; history-based figures use interview data only. |
| Rating history sources | Implemented, **needs migration** | `20261218000000_rating_history_sources` (additive: optional `interviewQuestionId`, new `sourceType`, `sourceKey`, `questionSlug`, `performanceScore`). |
| Bookmarks, notifications, focus, contests, revision queue, target companies, data export and deletion request | Implemented, **needs migration** | `20261217000000_add_platform_features` (new tables and one nullable `User.bio` column). Until applied these answer 503 `FEATURE_UNAVAILABLE`; interviews and submissions are unaffected and simply store no notification. |
| Topics, patterns, knowledge graph | Implemented | Only `CONTAINS` and `USES_PATTERN` relations exist in the data. Prerequisite and related-pattern endpoints are not offered. |
| Contests | Implemented | `contest-v1.0` (see policies). Contests are created by an ADMIN; none exist until one is. |
| Skill DNA | Implemented | `skilldna-v1.0`: ratios over your own records, each with its evidence count and confidence. Hint use and complexity choices are not recorded and are reported as not measured. |
| Interviews | Implemented, **snapshots need migration** | Auto-advance after an accepted submission, skip and return, Stress stages, timeout submission and interruption extensions: [INTERVIEW_LIFECYCLE_PHASE2.md](specifications/INTERVIEW_LIFECYCLE_PHASE2.md), [INTERVIEW_LIFECYCLE_API.md](api/INTERVIEW_LIFECYCLE_API.md); for the frontend, [FRONTEND_INTEGRATION_PHASE2.md](api/FRONTEND_INTEGRATION_PHASE2.md). Snapshot storage is `20261219000000_interview_question_snapshots` (additive); without it expiry still works and the snapshot route answers 503. |
| Adaptive | Implemented | Deterministic `selection-v2` and `rating-v1.0`. No trained model. |
| Company preparation | **Partial: no data** | Built from a `companies` array on question records. No question has one, so lists are empty and company pages answer 404. A COMPANY interview without `companySlug` draws from the whole active bank. |
| Stress | Implemented. **Focus monitoring (Phase 3) needs migration `20261220000000_behaviour_events`**: [BEHAVIOUR_MONITORING_PHASE3.md](specifications/BEHAVIOUR_MONITORING_PHASE3.md), [BEHAVIOUR_API.md](api/BEHAVIOUR_API.md). | `stress-v1.1` for interviews created from now on (`stress-v1.0` interviews keep their version), timing counts only; `timeManagement` counts reached questions only, see [INTERVIEW_LIFECYCLE_PHASE2.md](specifications/INTERVIEW_LIFECYCLE_PHASE2.md) section 11. Pauses made before this version are not recorded, so their time counts as used. |
| Rating and mastery | Implemented, **needs migration for practice rating** | `rating-v1.0` and `elo-v1.0` per [RATING_V1_SPECIFICATION.md](specifications/RATING_V1_SPECIFICATION.md); see [RATING_API.md](api/RATING_API.md). Needs `20261218000000_rating_history_sources`; until it is applied, interview rating works as before and practice is not rated. |
| Analytics and reports | Implemented | Computed on request from stored rows. |
| AI assistance | Existing, not re-verified | Needs `AI_PROVIDER` and a key; disabled answers 503. |

## Not available

- See [ROUTE_STATUS.md](ROUTE_STATUS.md) for every route in the product specification, with its status.
- Hints, public solutions, interview experiences, announcements, avatar upload, pattern prerequisites.
- AI tutor endpoints, algorithm visualizer, career readiness, project lab, interview replay and multiplayer (excluded from this phase).
- Password accounts, admin question management, company frequency data, leaderboards, notifications.
- Judging in C, C++ and Java (raw runs only).
- Swagger UI (not added, to avoid a dependency); use `/api/v1/docs` or load the YAML into any OpenAPI viewer.

## Policies

- **Rating (`rating-v1.0`, `elo-v1.0`):** one rating change per **finished question**, from its best result across all
  graded submissions. A question finishes when it is accepted, when the interview moves past it, completes, is abandoned or
  expires, or (practice) when its session ends. Interview and practice, in every mode, count; contests do not. A repeated practice question is rated again only when its score beats the best earlier one by 10 points (`practice-improvement-v1.1`), and then only the improvement is credited, rounded once on the cumulative total. Each change is
  at most 30 points; the rating stays between 400 and 3000. Interview mastery tables update at the same moment; practice does not
  update them. Rows written before the approved formula was implemented are kept and reported as `legacy-pre-v1.0`.
  Tiers: Beginner 400-999, Intermediate 1000-1399, Advanced 1400-1799, Expert 1800-2299, Elite 2300-3000. The time, runtime and
  memory factors have no benchmarks yet and are excluded (listed in the breakdown) with the other weights scaled up.
- **Practice and interview results** both count towards solved, accuracy, streak and weak areas, and both now contribute to rating.
- **Selection (`selection-v2`):** unseen questions first, then weak topics and patterns (solved below 60%), then
  closest rating, then slug. STRESS aims at the lowest rating instead.
- **Reveal rule:** an interview shows a question's content only once it has been reached; later questions appear as position and status. `GET /interviews/{id}/questions/{questionId}` answers 403 `QUESTION_NOT_REVEALED` until then.
- **Contests (`contest-v1.0`):** a problem is solved by your first accepted submission during your attempt. Score is the sum of solved points. Penalty is whole minutes from your start to each acceptance, plus 5 minutes per earlier graded failure on that problem (compile and internal errors excluded). Rank is score, then lower penalty, then earlier last acceptance, then user id. Your timer is the contest's `durationSec`, capped at its end, and a result that arrives after your deadline does not count. Contests do not change your rating.
- **Revision (`revision-v1.0`):** a solved question is due 3, 7, 14, 30 then 60 days after you last solved or revised it. There is no forgetting model.
- **Notifications** are created when an interview completes or expires, when a rating changes, and when a contest attempt is finished.
- **Data deletion** only records a request; an operator must process it.
- **Rate limits** per IP per window (default 15 minutes): 600 requests overall; 100 for sign-in, refresh and logout;
  100 for AI; 5 for the data export; 20 shared by everything that runs code (interview, practice, contest and ad-hoc runs).
- **Streaks and daily progress** use UTC days.
- The limits above are held in memory: they reset on restart and are not shared between server instances.
