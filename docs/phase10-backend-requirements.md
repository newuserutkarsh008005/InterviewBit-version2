# Phase 10 — backend gaps found by the frontend

Frontend only. Nothing here was invented client-side; each item is something the Developer Command Center could not show truthfully with the current API. Contracts read: `/notifications*`, `/knowledge-graph*`.

| # | Gap | Effect in the UI today | Suggested contract |
|---|-----|------------------------|--------------------|
| 1 | The knowledge graph has no prerequisite edges (only CONTAINS, USES_PATTERN, PRACTICED_BY). | Constellation shows topics, shared patterns and containment only, and says prerequisites are not in the graph. | Edge type `PREREQUISITE` (`from` must come before `to`), authored in the taxonomy, returned by `/knowledge-graph`. |
| 2 | No pattern → learning-content mapping. | The "Visualize" button is a client-side name match to Algorithm Visualizer ids. | `learning: [{kind, id}]` on pattern nodes. |
| 3 | `/knowledge-graph/user` returns every question node. | Works, but the payload grows with the bank. | `?questions=false` for the personal graph, or a per-node `/nodes/:id` for problems. |
| 4 | Notification types cover only rating, contest and interview events; `data` shapes are only partly documented. | Focus, practice and system events are stored on this device only, labelled "This device". | Documented `data` schemas per type; optional types for revision-due and focus-session end. |
| 5 | No notification preferences endpoint and no push channel. | Preferences (categories, pop-ups, quiet, account on/off) persist in this browser only. | `GET/PUT /notifications/preferences`. |
| 6 | No server record of editor or execution activity. | System Monitor counts edits and runs since the tab opened and says so. | Optional aggregate on `/practice/statistics` (runs by kind, last run time). |
| 7 | Focus sessions store only planned and actual time. | Monitor can show active session and elapsed time; no editor/run telemetry per session. | Counters on a focus session if wanted. |
| 8 | No server state for window layout, workspaces or focus mode. | These live in this browser (per signed-in user). | Optional `PUT /users/me/preferences` blob (the route 404s on the current build). |
| 9 | Not reportable by web pages at all (not an API gap): CPU, RAM, GPU, per-window memory. | Labelled "Not reported" or "not available to web pages". | None. |
| 10 | The running backend on :4000 is an older build: `/knowledge-graph` returns 404. | Constellation shows "Could not load the knowledge graph" with Try again; nothing else breaks. | Deploy the current backend. |

Carry-overs from Phase 9 still apply (`docs/phase9-backend-requirements.md`).
