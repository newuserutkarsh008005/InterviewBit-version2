# Phase 8: backend requirements (for the backend team)

The frontend made no backend changes. Everything below is something the UI could use but the current API does not provide. The UI shows an honest "unavailable" or omits the figure instead of inventing data.

## Blockers on the currently running server
- The server on :4000 is an older build. `GET /stress/config` and `GET /stress/analytics` return 404 there, so Stress Lab shows its error state until the current backend is run.
- `/practice/*` returns 503 until the `20261217000000_add_platform_features` migration is applied. Practice Mode depends on it.

## Missing or limited endpoints
| Need | Current state | Frontend behavior |
|---|---|---|
| Pattern on a question | `/questions` accepts `pattern` as a filter, but the question payload has no pattern field | Pattern filter works; the detail pane cannot show a question's pattern |
| Per-question progress status | None. Interview submissions carry no question slug | Status (solved/attempted) is derived from the user's most recent practice submissions only, and the UI says so |
| Interview timer endpoint | No `/interviews/:id/timer` | Uses `remainingSec` from `GET /interviews/:id`, resyncs every 20 s and on tab focus |
| Hints, solutions, similar problems | No `/questions/:slug/hints`, `/solutions`, `/similar` | Not shown |
| Bookmarks | List only; no create or delete | Not shown |
| Practice session lifecycle | Only create and end; no start/pause/complete and no per-session summary | Session summary is computed from `GET /practice/sessions/:id` submissions |
| Company data | No company tags exist in the question bank, so `/companies` is empty. No frequency figures or interview experiences | Company Lab says preparation is unavailable |
| Stress idle time and hesitation metrics | Not recorded | Not shown; only scores the server returns are displayed |
| Backward navigation in interviews | `next` is forward-only by design | Finished questions are read-only |
| Pagination metadata | `api()` returns `data` only; `/questions` returns `pagination` beside it | Frontend pages until a short page |
| Avatar upload, extra preference fields | Carried over from Phase 7 | Not shown |

## Contract notes
- Hidden tests are never exposed. Expected outputs for visible samples are not published, so Examples show inputs only.
- Only Python and JavaScript are graded; other languages run but cannot be submitted in interviews.
