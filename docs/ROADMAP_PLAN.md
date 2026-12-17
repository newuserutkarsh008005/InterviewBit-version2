# Roadmap plan: guided learning paths

Status: design, awaiting approval. No code written. Section 1 of Full Stack is drafted in `docs/roadmap/fullstack.json`.

Source: the Full-Stack Development Roadmap 2027 PDF (kept in `docs/content/`, not committed). Cloud and ML follow once Full Stack works.

## What the student sees

`Roadmap → Section → Stage (one batch) → Task → Submission → Score`

- A **section** is a block of the PDF, with a milestone ("can write JavaScript independently").
- A **stage** is one batch: the topics to learn, curated videos and notes, 3–4 mini projects, 2 major projects.
- A **task** is one project. It has a brief, a rubric, and help links (for example a payment-gateway task links to a tutorial and the gateway's docs).
- A **submission** is a public GitHub link. The AI reads the repo and scores it against the rubric.
- After the sections, **capstones** end in a project interview on the student's own repo.

## Unlocking

Only an MCQ test qualifies a student for the next level. Projects never block progress.

| Rule | Detail |
| --- | --- |
| Each stage has its own stored MCQ bank | Written by us, with answers and explanations, kept in the database |
| Pass | Over **50%** on that stage's test opens the next stage |
| Normal path | Learn the stage, take its test, pass, move on |
| Jump ahead | Pick any later stage. Take the tests of the stages you skipped. Passing all of them (over 50% each) opens it |
| Failing | Retake with a different mix of questions from the bank, after a short cooldown |
| Projects | Optional practice. The AI scores them and the score shows on the student's profile and roadmap. They are never required to qualify |
| Section completion | Passing the tests of all its stages |

Questions are drawn at random from the stage's bank, so each attempt differs. The bank needs at least double the questions served per test; Section 1 has 5 per stage and needs about 20 per stage before launch.

## AI review

1. Student submits a public repo URL (and optionally a deployed URL).
2. Server checks it: GitHub only, public, size and file-count limits, not already submitted by someone else, commit history shows work over time.
3. Server picks the files that matter (README, entry points, folder tree, dependency file, tests) within a token budget.
4. Gemini scores each rubric criterion with a short reason and a file reference, and returns JSON.
5. The score is feedback only: stored and shown with reasons. It never affects unlocking.

Rubric per task: criteria written by us, adding to 100. The PDF's engineering standards (README, tests, error states, responsive, deployment) are shared criteria added to every project, lighter for minis.

For design tasks ("build this in these colours"), the review also gets a screenshot of the deployed page and the reference colours and layout from the brief.

Guards: daily review cap per user, queued background jobs, one resubmission per task per day, same repo cannot be reused across tasks.

## Project interview

The student gives a public repo. The server builds a map: folders, routes, models, dependencies. The existing voice interview then asks about that map: why this structure, how auth works, what breaks at scale. It follows the same rules as other interviews: AI feedback never changes rating.

## Tables

| Table | Holds |
| --- | --- |
| `Roadmap` | A track: full stack, cloud, ML |
| `RoadmapSection` | Title, objective, milestone, order |
| `RoadmapStage` | A batch: topics, order, pacing hint |
| `RoadmapTask` | Kind (mini, major, capstone), brief, rubric JSON, order |
| `RoadmapResource` | Video or notes: creator, language, URL, topic, status (verified, broken), order |
| `RoadmapTopic` | A major topic or a subtopic of one. A major topic can carry one video |
| `RoadmapTopicCheck` | A student's tick on a topic or subtopic. Their own checklist; it never unlocks anything |
| `RoadmapQuestion` | An MCQ for a stage: options, answer, explanation |
| `RoadmapProgress` | Per user and stage: locked, open, done, how it was unlocked |
| `RoadmapSubmission` | Repo URL, deployed URL, status, per-criterion scores, reasons |
| `UnlockAttempt` | One MCQ test for a stage: questions served, answers, percent, time |

Reuses the existing user, AI client and voice interview. Content is loaded by an import script from the JSON, the same way the earlier content import worked.

## Topics and ticks

Each stage lists major topics with subtopics. Ticking a major topic ticks its subtopics, and a major topic is ticked only when all of its subtopics are. The count shows on the stage card. Ticks are for the student's own tracking: only the stage test opens the next stage.

## Resources policy

- Each stage lists videos in Hindi and English where both exist, plus official docs.
- Creators: CodeWithHarry, Apna College, Chai aur Code, Thapa Technical (Hindi); freeCodeCamp, Traversy Media, The Net Ninja, Web Dev Simplified, Fireship, Kevin Powell (English); MDN, web.dev and the PDF's own links for notes.
- Resource status: `official` (a link taken from the PDF), `found` (a search result that names the creator, not yet opened), `verified` (opened and checked by a person), `unverified` (no link yet). Students see only `official` and `verified`. A "report broken link" button flips an entry for admin review.
- The AI never invents links at runtime.

## Build order

| Phase | Work |
| --- | --- |
| 0 | Tables, import script, roadmap page with locked and open stages |
| 1 | Task page with resources, GitHub submit, AI review with rubric |
| 2 | Unlock test, section completion and score |
| 3 | Project interview on a repo |
| 4 | Full content for sections 2–7 and capstones |
| 5 | Cloud, then ML roadmaps |

Each phase ships on its own. Production database changes wait for approval.

## Open questions

- Should the cooldown after a failed unlock test be short (10 minutes) or longer?
- Do students get one roadmap at a time, or can they follow several?

## Phase 1 built: project submissions and AI review

- A student hands in a public GitHub repository (and optionally a live address) for any project in a stage they can open. The review is feedback only and never opens a stage.
- Only `https://github.com/owner/repo` addresses are accepted. The server talks only to `api.github.com` and `raw.githubusercontent.com`, with size, file-count and time caps. No cloning, no running of student code.
- It reads the README, manifest, entry points and other source within a character budget (`ROADMAP_REVIEW_MAX_INPUT_CHARS`), plus commit count and active days.
- The AI marks each rubric criterion. The server clamps every score to its maximum, adds the total itself, drops invented criteria, and checks cited files exist. Repo text is fenced as data so it cannot steer the marks.
- Limits: one review per project per day, `ROADMAP_REVIEWS_PER_USER_PER_DAY` (default 5), reviews run one at a time. A repository cannot be used by another student or for another project. Failed reviews (private repo, GitHub or AI down) do not count.
- Optional `GITHUB_TOKEN` raises GitHub's limit from 60 to 5,000 requests an hour.
- Not yet: the project interview (Phase 3), checking the live address, and a similarity check against other students' code.

## Phase 3 built: the project interview

- After a project is reviewed, the student can start a written interview about their own repository: five questions drawn from specific files, answered in writing (up to 1,200 characters each), then marked 0 to 10 each with a short note on the right idea. The total is a percentage.
- Same rules as the review: feedback only, repo and answers fenced as data, scores clamped and totalled by the server, an empty answer is always 0, answers are sent once.
- Limits: one open interview per project, `ROADMAP_INTERVIEWS_PER_USER_PER_DAY` (default 3), failed ones do not count.
- Still to build: a spoken version, and the Cloud and ML roadmaps and the rest of the Full Stack content.

## Content status (Full Stack)

- All 7 sections are written, plus a final capstones section: 22 stages, 126 projects, 440 MCQs. Each of the 21 regular stages has 6 projects; the last stage holds the 3 capstones, with 20 integrating questions as its test.
- Sections 3 to 7 carry official notes links (shown in the in-app Reader window). Every major topic in all four roadmaps (Full Stack, Cloud, ML, Cloud+ML) now has one video link, taken from search results and not opened (status found). Hindi where one was found, otherwise English; some topics share a broad course or playlist.
- Videos open in the Video Player window and notes in the Reader window. A few sites (MDN, web.dev) refuse to be shown inside another page, so the Reader always has an Open in browser button.
- `roadmaps:import --check` warns when a stage's correct option is clearly the longest (over 15% longer than every other option) in more than 40% of questions. No stage triggers it now. Keep it that way when adding questions.
