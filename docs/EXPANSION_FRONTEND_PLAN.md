# Expansion: frontend plan

Read with [EXPANSION_PLAN.md](EXPANSION_PLAN.md) and [EXPANSION_BACKEND_PLAN.md](EXPANSION_BACKEND_PLAN.md). Built so far: the Aptitude parts (steps B1–B4 and F1–F3).

## 1. Navigation

One new app, **Modes**, is added to the app registry (`os/desktop/apps.ts`), so the dock, menus and search pick it up. The user picks a mode first; each mode has its own home, progress and rating. Choosing DSA opens the existing apps, which do not change.

| Route | Screen |
| --- | --- |
| `/modes` | Mode picker: a card per mode with rating and progress |
| `/modes/:track` | Mode home: continue, sections, skill progress, tools |
| `/modes/:track/skills/:skill` | Resources and a practice button |
| `/modes/:track/practice/:skill` | One question at a time, with explanation |
| `/modes/:track/papers` | Mocks and company papers |
| `/modes/:track/sessions/:id` | Timed test |
| `/modes/:track/sessions/:id/result` | Score and review |
| `/modes/:track/tools/:tool/:id` | Diagram, UI builder, JavaScript, SQL, API, command |
| `/voice?track=:track` | AI interview for a mode |

## 2. Files

```
frontend/src/
  services/tracks.ts            typed calls
  apps/modes/
    ModePicker, ModeHome, SkillPage, Practice, Papers, Session, Result
    questions/                  SingleChoice, MultiChoice, Numeric, Written, Passage
    tools/                      Diagram, UiBuilder, JsLab, SqlLab, ApiLab, CommandLab
    logic.ts                    timer, palette and scoring display, unit tested
    modes.css
  apps/admin/sections/Content.tsx
```

`VideoSolution` is reused for video resources. Every tool is lazy-loaded, so it adds nothing to the first load.

## 3. Main screens

**Practice.** Question, options, submit, then correct or wrong with the explanation and a video link. Keys 1–4 choose, Enter submits.

**Timed test.** Section timer at the top, a question palette (answered, unanswered, marked for review), save on every choice, a warning before closing a section, resume after reload. The time shown comes from the server's deadline.

**Result.** Total, per-section score, accuracy, time taken, and a review of each question.

## 4. Special tools

| Tool | Build | Safety |
| --- | --- | --- |
| Diagram board | Palette of parts, drag, connect, label; SVG or React Flow (a new dependency) | Text labels only |
| UI builder | Monaco editors for HTML, CSS, JS and a live preview. React later | Frame with `sandbox="allow-scripts"` and no same-origin access |
| JavaScript coding | Monaco and a test list, run in a Web Worker | Stopped after a time limit |
| SQL practice | SQLite compiled for the browser; result table compared with expected | Nothing runs on the server |
| API building | The existing editor and run panel, on the server judge | Existing limits |
| Command practice | A terminal-style box with a fixed set of tasks | Commands are never executed for real |

Tools that run in the browser are labelled **Practice, not rated**.

## 5. Every screen

- Loading, empty, error and "not available yet" states; no made-up data.
- Uses the existing theme variables, so light and dark both work.
- Works by keyboard and on a narrow window; timers are announced to screen readers without repeating every second.
- Drafts of code and written answers are kept with the existing draft store.

## 6. Delivery

| Step | Work | Needs backend |
| --- | --- | --- |
| F1 | Modes app, picker, mode home, practice screen | B2 |
| F2 | Admin content screen with file upload and preview | B3 |
| F3 | Resources, timed test, results | B4 |
| F4 | AI interview entry per mode | B5 |
| F5 | Diagram board | B6 |
| F6 | UI builder and JavaScript coding | B6 |
| F7 | SQL, API building, command practice | B6 |

Each step ships with logic tests, a type check and a production build.

## 7. First release

B1–B4 with F1–F3 gives a complete Aptitude mode. That is the first thing to ship.
