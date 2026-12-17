# InterviewBit

An adaptive coding-interview practice platform. It runs as a desktop-style web app, **InterviewBit OS**, with windows, a dock, a menu bar and a command palette. It brings together a question bank with video solutions, a code editor with real execution, timed and voice interviews, contests, skill analytics, AI help and email reminders.

> **Status:** active development. The product plan and original roadmap are in [docs/PRODUCT_PLAN.md](docs/PRODUCT_PLAN.md).

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Repository layout](#repository-layout)
- [Getting started](#getting-started)
- [Commands](#commands)
- [Question bank](#question-bank)
- [Email](#email)
- [Admin Console](#admin-console)
- [Privacy and telemetry](#privacy-and-telemetry)
- [Security notes](#security-notes)
- [Deployment](#deployment)
- [Troubleshooting](#troubleshooting)
- [Documentation](#documentation)

## Features

### Practice
- **160 questions** on two pointers, arrays, binary search, hashing, linked lists, sliding window, stacks and strings.
- **Code Studio** with the Monaco editor: run a program with your own input, run tests, submit, and see past submissions.
- **Python, JavaScript, C++, C and Java.** Any of them can be your default. A problem is graded in a language when it provides the function for it.
- **Video solutions.** Each question has one YouTube walkthrough, shown as a card in the "Video solution" tab. It is left out of interviews and contests.
- **Adaptive practice**: unrated sessions chosen from your rating and weak areas.

### Interviews and contests
- **Adaptive, Company and Stress interviews**, timed and graded, with reports.
- **Voice interviews** with an AI interviewer. A resume is used only with consent for that session and is deleted when the interview ends.
- **Contests** with registration, ranking and rating changes.

### Progress
- Rating history, mastery by topic and pattern, Skill DNA, recommendations, achievements, streaks and an opt-in leaderboard.

### AI assistance
- Hints, explanations and code review through Gemini, with daily limits per user and overall. **AI never decides a verdict; the judge does.**

### Modes beyond DSA
- **Aptitude**: lessons, practice by topic, timed section-wise mock tests and company-style papers, with its own rating. Content is uploaded as CSV files; see [docs/content-template](docs/content-template/README.md).

### Email
- Welcome, contest reminder and streak reminder, plus messages written by an administrator. See [Email](#email).

### Admin Console
- Users, questions, contests, companies, announcements, email, feature switches, failures, an audit log and first-party site analytics.

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, Vite, TypeScript, React Router, Monaco Editor, Recharts (Admin Console only) |
| Backend | Node.js 22+, Express 5, TypeScript, Zod validation, Pino logging |
| Database | PostgreSQL with Prisma 7 (Neon in production, Docker locally) |
| Auth | Google OAuth 2.0 / OIDC, short-lived access JWT, rotating refresh sessions, CSRF protection |
| Code execution | OnlineCompiler provider behind a normalised judge |
| AI | Gemini (configurable provider) |
| Tests | Vitest in both workspaces |

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>React app] -->|/api/v1| A[Express API]
  A --> D[(PostgreSQL)]
  A --> G[Google sign-in]
  A --> C[OnlineCompiler<br/>code execution]
  A --> M[Gemini]
  A --> E[Brevo or Resend<br/>email]
```

The browser only talks to the API. Keys for the outside services stay on the server.

## Repository layout

```
backend/            Express API (modular monolith)
  src/modules/      admin, ai, analytics, auth, behaviour, catalog, companies, contests,
                    email, execution, focus, health, intelligence, interviews, leaderboard,
                    notifications, practice, questions, reports, site, stress,
                    submissions, system, users, voice
  prisma/           schema and migrations
  test/             unit tests, plus *.db.test.ts tests that need a database
  docs/             API catalog, OpenAPI spec, per-feature API and specification notes
frontend/           React app
  src/os/           the desktop shell: windows, dock, menu bar, palette, guide
  src/apps/         the apps; the Admin Console is apps/admin
  src/services/     typed API calls
  src/telemetry/    first-party, opt-out usage measurement
question/           question bank sources (JSON), imported into the database
docs/               product plan and design notes
```

The `question/*.json` files are import sources only. At runtime questions come from the database.

## Getting started

**Requirements:** Node.js 22.12 or newer, npm, and either Docker (for local PostgreSQL) or a PostgreSQL database such as a Neon free project.

```bash
git clone https://github.com/newuserutkarsh008005/InterviewBit-version2.git
cd InterviewBit-version2
npm install

cp .env.example .env        # then fill in the values; see below
npm run env:check           # reports missing or invalid settings without printing secrets

npm run db:up               # local PostgreSQL in Docker (skip if you use Neon)
npm run db:generate         # generate the Prisma client
npm run db:migrate          # apply migrations (prisma migrate deploy)
npm run questions:import    # import the question bank from /question

npm run dev                 # API and web app together
```

The web app runs on `http://localhost:5173` and proxies `/api` to the backend. The API does not reload itself: after changing backend code or `.env`, stop it with `Ctrl+C` and start it again.

> **Warning:** `npm run dev`, `npm start` and the database scripts read the root `.env`. Check which `DATABASE_URL` it holds before running anything that writes, especially `db:migrate` and the imports.

### Environment

Copy `.env.example` to `.env`. **Never commit `.env` or real secrets.** It is git-ignored. [ENV_SETUP.md](ENV_SETUP.md) explains each variable and where to get it. The groups are:

- **Core:** ports, URLs, CORS, log level, `DATABASE_URL` and `DIRECT_URL`.
- **Auth:** Google OAuth client, JWT and cookie settings, CSRF secret.
- **Code execution:** provider, base URL and API key, size and test-count limits.
- **AI and voice:** provider, key, model, timeouts, daily caps and the voice interview settings.
- **Email:** see [Email](#email).
- **Optional:** storage, Sentry, speech providers and others. Leave the ones you don't use empty.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | API and web app together |
| `npm run build` | Build backend and frontend |
| `npm run typecheck` | Type-check both workspaces |
| `npm test` | Backend and frontend tests (no database needed) |
| `npm run test:db` | Backend tests that need a database. Point them at a local or disposable database, never production |
| `npm run db:migrate` | Apply pending migrations |
| `npm run questions:import` | Import the question bank |
| `npm run env:check` | Validate the environment |

Backend-only scripts (run with `npm run <name> -w backend`):

| Script | Purpose |
| --- | --- |
| `companies:import` | Import company data |
| `admin:grant` | Grant or revoke the ADMIN role for an account |
| `site:rollup`, `site:prune`, `site:storage` | Site-analytics maintenance |
| `email:test -- you@example.com` | Send one test email |
| `docs` | Regenerate the API docs |

## Question bank

The sources are the `question/*.json` files, one per topic. Each question holds its statement, constraints, difficulty, rating, starter code, test cases, reference solution, source link and `resources`:

```json
"resources": {
  "solutionVideos": [
    { "creator": "…", "title": "…", "url": "https://www.youtube.com/watch?v=…", "language": "Hindi" }
  ],
  "conceptVideos": []
}
```

The app shows the first solution video, and only if it is a standard YouTube watch link. The videos belong to their creators; the app links to them and does not host them.

Load the files into the database with `npm run questions:import`. At runtime, questions come from the database.

## Email

| Email | When it is sent |
| --- | --- |
| Welcome | Within a minute or so of creating an account |
| Contest reminder | Within the hour before a contest you registered for |
| Streak reminder | From 7 PM IST, if you submitted yesterday but not today (streak days are counted in UTC) |
| Administrator message | When an admin sends one from **Admin Console → Announcements** |

Each automatic email is sent once. Contest, streak and announcement emails have an unsubscribe link and a switch in **System Settings → Account**.

Setup, with [Brevo](https://www.brevo.com) (one verified sender address is enough) or [Resend](https://resend.com) (needs a verified domain):

| Variable | Value |
| --- | --- |
| `EMAIL_PROVIDER` | `brevo`, `resend` or `disabled` |
| `EMAIL_API_KEY` | The provider's API key |
| `EMAIL_FROM` | The verified sender address |
| `EMAIL_FROM_NAME` | Sender name, for example `InterviewBit` |
| `EMAIL_DAILY_LIMIT` | Default `300`; admin sends beyond it are refused |
| `JOB_PROCESSING_ENABLED` | `true` on the server that should send automatic emails |
| `FRONTEND_URL`, `API_BASE_URL` | Public addresses used in the links |
| `CSRF_SECRET` | Must stay the same, as it signs unsubscribe links |

> **Keep `JOB_PROCESSING_ENABLED=false` on your laptop** if its `.env` points at the production database, or it will email real users. It also controls the contest rating and analytics cleanup jobs.

Administrator messages can go to everyone, selected users, people targeting a company or a contest's registrants. They can be sent to users only from a server with a public `API_BASE_URL`; a local server can send a test to yourself.

## Admin Console

Only accounts with the `ADMIN` role see the Admin Console. It does not appear in menus or the dock for anyone else, and opening `/admin` directly shows a "not available" screen. The server enforces the role on every admin route.

Make an account an admin from the command line. It names the database it will change and asks you to type the host back:

```bash
npm run admin:grant -- --confirm-host <database-host> you@example.com
# remove the role again
npm run admin:grant -- --revoke --confirm-host <database-host> you@example.com
```

Admin changes that need a justification require a written reason and are recorded in the audit log. Screens for routes the backend does not serve yet show "Not available yet" rather than fake data. The endpoints the console calls, and which are live, are listed in [frontend/src/apps/admin/CONTRACTS.md](frontend/src/apps/admin/CONTRACTS.md).

## Privacy and telemetry

The app measures its own usage, anonymously, to find slow pages and errors:

- It records page and app views, load timings, failed requests and page errors, using templated routes with no ids or slugs.
- It never records source code, resume text, interview answers, search text or form contents.
- It is opt-out: a notice appears on the first visit, and **System Settings → Privacy** turns it off. Do Not Track and Global Privacy Control reduce it to anonymous page counts.
- When it is off, nothing is sent.

## Security notes

- Hidden test cases and reference solutions are never sent to normal clients.
- Submissions and evaluation history are append-only.
- Behavioural signals such as tab switches are indicators only, never proof of cheating.
- Rate limits apply to all routes, with stricter ones for sign-in, AI and code execution.
- Security headers via Helmet, CSRF tokens on state-changing requests, and `.env` is excluded from git.

## Deployment

The reference setup uses free tiers:

- **Frontend:** Vercel. `vercel.json` sends `/api/*` to the backend and everything else to the single-page app. Change that address to your own backend.
- **Backend:** a Node host such as Render. Build with `npm run build -w backend`, start with `npm start -w backend`.
- **Database:** Neon PostgreSQL. Apply migrations with `npm run db:migrate` from a machine whose `.env` points at it, before deploying code that needs them.

Free tiers have limits: sleeping services start slowly after being idle, **scheduled emails can be delayed or missed while the backend sleeps**, and databases can suspend and wake. Put the backend and database in the same region.

## Troubleshooting

| Problem | What to check |
| --- | --- |
| A new feature answers "Invalid request" locally | Restart the backend; it does not reload itself |
| Brevo answers `401` | The API key, and Brevo's **Security → Authorised IPs** setting |
| Email arrives from a `brevosend.com` address | Brevo rewrites free-mail senders; use your own domain |
| "Send from the live site" | Expected on a local server; see [Email](#email) |
| No automatic emails | `EMAIL_PROVIDER`, `JOB_PROCESSING_ENABLED` and the backend logs |

## Documentation

- [docs/PRODUCT_PLAN.md](docs/PRODUCT_PLAN.md): vision, rules and roadmap
- [backend/docs/API_CATALOG.md](backend/docs/API_CATALOG.md) and [backend/docs/openapi.yaml](backend/docs/openapi.yaml): the API
- [backend/docs/api/](backend/docs/api) and [backend/docs/specifications/](backend/docs/specifications): per-feature notes (interview lifecycle, rating, stress, behaviour, AI evaluation, leaderboard)
- [docs/admin-and-site-analytics-plan.md](docs/admin-and-site-analytics-plan.md): the Admin Console and analytics plan
- [ENV_SETUP.md](ENV_SETUP.md): environment variables

## Contributing

Run `npm run typecheck` and `npm test` before opening a pull request. Keep changes small, never commit secrets, and don't point database tests at a production database.

## License

No license file has been added yet. Until one is, all rights are reserved by the author.
