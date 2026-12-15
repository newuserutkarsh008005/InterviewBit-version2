# Admin Console and telemetry: API contracts

The Admin Console calls only the paths below, through `services/admin.ts`. Anything marked **planned** is not served by the backend yet.
The console treats a generic 404, 405 or 501 as "Not available yet" and shows a plain message, never fake data. When the backend ships a
route, that screen starts working with no frontend change, provided the shape below holds. **Every "assumed" line is a guess to confirm.**

## Live (read from backend code)

| Screen | Call | Notes |
| --- | --- | --- |
| Audit log | `GET /admin/audit` (actor, action prefix, targetType, targetId, from, to, page, limit up to 100), `GET /admin/audit/export` (CSV) | |
| Users | `GET /admin/users`, `GET /admin/users/:id`, `PATCH /admin/users/:id/role {role, reason}`, `POST /admin/users/:id/suspend`, `POST /admin/users/:id/restore` `{reason}` | reason 5 to 1000 characters. Errors shown by code: CANNOT_CHANGE_OWN_ROLE, ROLE_UNCHANGED, LAST_ADMIN, CANNOT_CHANGE_OWN_STATUS, STATUS_UNCHANGED, AMBIGUOUS_USER |
| AI & Voice | `GET/PUT /admin/settings[/:key]` (voice_interviews_enabled, contests_enabled, site_analytics_enabled), `GET /admin/ai/config`, `GET /admin/stress/config` | PUT body `{value, reason?}`; the console always sends a reason |
| Failures (retry) | `GET /admin/evaluations/:id`, `POST /admin/evaluations/:id/retry` | |
| Contests | `GET /contests`, `GET /contests/:id`, `POST /contests`, `POST /contests/from-company`, `POST /contests/:id/publish`, `GET /contests/:id/leaderboard` | |

## Planned (assumed shapes)

| Screen | Call | Assumed |
| --- | --- | --- |
| Contests | `GET /admin/contests`, `GET/PATCH/DELETE /admin/contests/:id`, `PUT /admin/contests/:id/problems`, `POST /admin/contests/:id/cancel`, `GET …/registrations`, `GET …/flags`, `POST …/disqualify` | paged list with `phase`, `problemCount`, `participants`. **`POST /contests/from-company` needs `dryRun: true`** to preview without creating |
| Questions | `GET /admin/questions`, `GET/PATCH /admin/questions/:slug`, `POST …/status`, `POST/PATCH …/tests[/:id]`, `POST …/validate` | status changes send a `reason`; the editor publishes only after validation returns passing; hidden-test content is never fetched, only a "hidden" flag |
| Companies | `GET /admin/companies` (`slug`, `name`, `questionCount`, `lastImport?`), `PATCH /admin/companies/:slug`, `GET …/questions` | |
| AI usage | `GET /admin/ai/usage` | `{days:[{day,calls,failures}], features:[{feature,calls,avgMs,p95Ms}], failuresByCode, voice:{started,finished}}` |
| Announcements | `GET/POST /admin/announcements`, `dryRun` preview returning a recipient count | send must echo `expectedRecipients`; no email, in-app only |
| Failures | `GET /admin/failures` | rows `{id, kind, summary, at, ref?}`; only `kind: "ai_evaluation"` with a `ref` can be retried |
| Site analytics | `GET /admin/site/{overview,series,pages,apps,referrers,geo,devices,realtime,funnels,retention,performance,api-latency,errors,errors/:hash,journey}` | range as `7d` or `YYYY-MM-DD..YYYY-MM-DD`; series metrics visitors, pageViews, sessions, signups, submissions, interviews, errors |

The exact shapes the screens read are the types exported from `services/admin.ts`; the section tests in `sections.test.tsx` use matching fixtures.

## Telemetry: `POST /api/v1/telemetry/events` (planned, no route yet)

Until it exists the browser gets a 404, which the client treats as "the server does not want these": it stops for that page load, queues nothing more and never shows an error.

```json
{
  "visitorId": "32 hex chars, omitted in anonymous mode",
  "sessionId": "32 hex chars, omitted in anonymous mode",
  "context": { "screen": "phone|tablet|desktop", "language": "en-GB", "referrerHost": "other.site", "utm": { "utm_source": "…" } },
  "events": [ { "type": "page_view", "ts": 0, "route": "/studio/:slug" } ]
}
```

Event types (all in `telemetry/schema.ts`): `page_view {route}`, `app_open {app}`, `app_close {app,durationMs}`, `feature {name}` (interview_started, voice_started, voice_finished, contest_registered), `vital {route,metric,value}` (LCP, INP, CLS, FCP, TTFB, about 25% of loads), `api_timing {route,method,status,durationMs}` (about 10% of calls, route templated), `error {route,source,message,hash}` (js, promise, api; at most 10 per session; message with emails, URLs and long numbers removed).

Limits the client keeps: at most 20 events and 8 KB per batch (envelope included), flush every 10 s and on page hide (beacon), retry with backoff to 5 minutes, queue capped at 100. Suggested server checks: same limits, reject unknown event types and feature names, and take the country from the request, not the body. The server should never need an IP address stored.

Privacy: opt-out, with a first-visit notice and a switch in System Settings, Privacy. Do Not Track or Global Privacy Control reduces it to anonymous `page_view` events with no ids. `contest_registered` is not sent yet: the register call does not exist in the frontend.
