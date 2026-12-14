# InterviewBit Backend Implementation Log

## Current status

- Current phase: Phase 1 — environment and authentication foundation
- Current module: Google OIDC authentication and session security
- Overall progress: Foundation and authentication implemented; database/live verification pending
- Last updated: 2026-12-14

## Completed work

- Inspected the repository and recorded the original 160-question bank state.
- Added typed environment validation and `npm run env:check`.
- Added `ENV_SETUP.md`, `.env.example`, and local `.env` setup.
- Added Passport.js and Google OAuth 2.0 / OpenID Connect dependencies.
- Added Prisma models for `User`, `Identity`, `RefreshSession`, and `RevokedToken`.
- Added an initial authentication migration.
- Implemented Google stable-`sub` synchronization without email-only identity linking.
- Implemented short-lived JWT access tokens and rotating refresh-session families.
- Added secure hashing for refresh tokens at rest.
- Implemented logout, session listing, individual revocation, and revoke-all sessions.
- Implemented RBAC and resource ownership middleware.
- Implemented signed OAuth state and CSRF token validation.
- Added HttpOnly access/refresh cookies, secure-cookie configuration, SameSite support, Helmet, CORS, and rate limiting.
- Updated the README and implementation plan for Passport/Google authentication.

## Verification

- `npm ci` completed with 349 packages and no vulnerabilities.
- Backend TypeScript typecheck passed.
- Prisma authentication client generated successfully.
- Backend security unit tests passed: 4/4.
- `npm run env:check` reported:
  - Application configuration: VALID
  - Database configuration: VALID
  - Google OAuth configuration: VALID
  - JWT configuration: MISSING
  - Judge0: OPTIONAL
  - AI: DISABLED
  - Email: DISABLED
  - Voice: DISABLED
  - OneCompiler: DISABLED

## Known issues

- `JWT_ACCESS_SECRET` and `CSRF_SECRET` are blank and must be set with independent high-entropy values.
- Google OAuth credentials are configured for local callback use.
- PostgreSQL migration has not been applied because the database service is not confirmed running.
- Live OAuth, refresh reuse, logout, and database integration tests remain pending.

## Current blockers

- JWT and CSRF secrets are needed for secure production session operation.
- PostgreSQL must be running to apply the migration and execute database integration tests.
- Google callback is provider-credential-dependent live testing.

## Next actions

1. Set stable `JWT_ACCESS_SECRET` and `CSRF_SECRET` values.
2. Start PostgreSQL and apply `202612140001_init_auth`.
3. Add database-backed authentication integration tests.
4. Continue independent backend foundation and module implementation.

## Resume instructions

Read this log and `IMPLEMENTATION_PLAN.md`. The authentication foundation is complete; continue with database verification and integration tests before extending domain modules.

---

## 2026-12-14 — Judge0 replaced by OneCompiler

- Removed Judge0 variables, scripts, Docker profile, and environment validation.
- Added `EXECUTION_PROVIDER=onecompiler` and OneCompiler configuration variables.
- Implemented official identifier support for `c`, `cpp`, `java`, `python`, and `javascript`.
- Implemented the `/v1/run` provider adapter using `X-API-Key`, files array, and string/array stdin.
- Added official `/api/v1/languages` verification support.
- Added separate provider success and program verdict handling.
- Added batch hidden-test evaluation and server-side expected-output comparison.
- Added normalized Accepted, Wrong Answer, Compilation Error, Runtime Error, Time Limit Exceeded, Provider Error, and Internal Error verdicts.
- Added request limits, source/stdin/test-case validation, execution-specific rate limiting, and provider error mapping.
- Added unit tests and a live-test gate for one small Python execution.
- Removed the real API key from `.env.example`; the live test requires a key in `.env` or process environment.

## Verification status

- OneCompiler unit tests are included and pending execution.
- Live integration is intentionally opt-in through `ONECOMPILER_LIVE_TEST=true`.
- No live batch or paid billing operation is enabled.

## Known issues

- OneCompiler API key and available credit balance were not available for a live execution in the local `.env` during this batch.
- Live testing must be run with `npm run onecompiler:live` only after verifying free credits in the OneCompiler API Console.

---

## 2026-12-14 — Final platform handoff audit

- Audited configured Neon, Google, JWT, OneCompiler, Gemini, Sentry, email, Groq, local storage, analytics and ML variables.
- Added Gemini to typed provider validation and implemented a modular Gemini REST adapter.
- Added provider-verified Gemini model discovery; available generateContent models include `gemini-2.5-flash`.
- Added backend Sentry initialization and frontend Sentry SDK integration scaffold.
- Added candidate-safe question listing/detail APIs from the existing 160-question JSON bank.
- Added React/Vite candidate dashboard, question browser, Monaco workspace, interview mode screen, and report empty state.
- Confirmed Neon connectivity and existing database tables; applied the additive auth migration successfully.
- Preserved existing Neon `User` and core interview/question tables; did not reset or drop data.
- Existing migration history is incomplete in the workspace, so additional core schema migrations are pending careful reconciliation.

## Verification

- Backend and frontend TypeScript typechecks pass.
- 8 unit/security/provider tests pass; 1 live integration test is skipped.
- Neon migration `202612140001_init_auth` applied successfully.
- Gemini model discovery returned HTTP 200.
- OneCompiler language verification returned HTTP 200.
- No live OneCompiler code execution or paid/API top-up operation was performed.

## Known issues

- Additional core modules are not yet persisted through the workspace migration history.
- Frontend authentication UI, interview lifecycle, rating/mastery, reports, and advanced modules remain incomplete.
- Existing Neon core schema differs from the workspace Prisma schema and needs reconciliation before applying further migrations.
- Live Gemini and OneCompiler operations should use small test quotas and no large batches.

## Next actions

1. Reconcile the workspace Prisma schema with the read-only Neon database pull.
2. Implement database-backed interview, submission, rating, mastery and selection services.
3. Implement remaining frontend interview/report workflows and API state.
4. Add remaining provider adapters and module tests.
