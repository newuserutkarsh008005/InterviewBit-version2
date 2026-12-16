# InterviewBit

An adaptive coding-interview practice platform. It runs as a desktop-style web app ("InterviewBit OS") with windows, a dock, a menu bar and a command palette, and brings together a question bank, a code editor with real execution, timed interviews, skill analytics and AI-assisted practice.

> **Status:** active development. The product plan and original roadmap are in [docs/PRODUCT_PLAN.md](docs/PRODUCT_PLAN.md).

## What it does

- **Practice and interviews.** A bank of 160 questions across topics, subtopics and patterns, with a Monaco editor, run and submit, and timed interview sessions. Hidden tests and reference solutions stay on the server.
- **Three interview modes.** Adaptive (questions chosen from your rating and weak areas), Company (company-tagged questions and a readiness view per company) and Stress (timed sessions with pressure and recovery metrics).
- **Skill intelligence.** Rating history, mastery by topic and pattern, strengths and weaknesses, recommendations, a leaderboard and contests.
- **Voice interviews.** A spoken mock interview with an AI interviewer. A resume is used only with per-session consent and is deleted when the interview ends.
- **AI assistance.** Hints and code evaluation through Gemini, with daily limits per user and overall. AI never decides a code verdict; the judge does.
- **Admin Console and site analytics.** Admin-only screens for users, questions, contests, companies, feature switches, failures, an audit log and first-party site analytics.
- **A desktop shell.** 24 apps in one registry (Dashboard, Problem Explorer, Code Studio, Knowledge Graph, Skill DNA, Developer Twin, Company Lab, Contest Arena, Stress Lab, Voice Interview, Deep Work, Algorithm Visualizer, Terminal, System Monitor and more), with a site tour under Help.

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

## Repository layout

```
backend/            Express API (modular monolith)
  src/modules/      admin, ai, analytics, auth, behaviour, catalog, companies, contests,
                    execution, focus, health, intelligence, interviews, leaderboard,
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
git clone <your-fork-or-repo-url>
cd InterviewBit-app
npm install

cp .env.example .env        # then fill in the values; see below
npm run env:check           # reports missing or invalid settings without printing secrets

npm run db:up               # local PostgreSQL in Docker (skip if you use Neon)
npm run db:generate         # generate the Prisma client
npm run db:migrate          # apply migrations (prisma migrate deploy)
npm run questions:import    # import the question bank from /question

npm run dev                 # API and web app together
```

The web app runs on `http://localhost:5173` and proxies `/api` to the backend.

> **Warning:** `npm run dev`, `npm start` and the database scripts read the root `.env`. Check which `DATABASE_URL` it holds before running anything that writes, especially `db:migrate` and the imports.

### Environment

Copy `.env.example` to `.env`. **Never commit `.env` or real secrets.** It is git-ignored. [ENV_SETUP.md](ENV_SETUP.md) explains each variable and where to get it. The groups are:

- **Core:** ports, URLs, CORS, log level, `DATABASE_URL` and `DIRECT_URL`.
- **Auth:** Google OAuth client, JWT and cookie settings, CSRF secret.
- **Code execution:** provider, base URL and API key, size and test-count limits.
- **AI and voice:** provider, key, model, timeouts, daily caps and the voice interview settings.
- **Optional:** email, storage, Sentry, speech providers and others. Leave the ones you don't use empty.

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
| `docs` | Regenerate the API docs |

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

The reference setup uses free tiers only:

- **Frontend:** Vercel. `vercel.json` sends `/api/*` to the backend and everything else to the single-page app.
- **Backend:** a Node host such as Render (`npm run build -w backend`, then `npm start -w backend`).
- **Database:** Neon PostgreSQL. Apply migrations with `npm run db:migrate` from a machine whose `.env` points at it.

Free tiers have limits: sleeping services start slowly after being idle, and databases can suspend and wake. A backend and database in different regions make every query slower, so put them in the same region.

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
