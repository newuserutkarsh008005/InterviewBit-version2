# InterviewBit Environment Setup

Copy `.env.example` to `.env`. Never commit `.env` or real API keys.

## Required authentication variables

| Variable | Purpose | Obtain from |
|---|---|---|
| `GOOGLE_CLIENT_ID` | Google OAuth client ID | Google Cloud Console OAuth credential |
| `GOOGLE_CLIENT_SECRET` | Google OAuth server secret | Google Cloud Console OAuth credential |
| `GOOGLE_CALLBACK_URL` | Google callback | Register local or production redirect URI |
| `JWT_ACCESS_SECRET` | Short-lived access JWT signing secret | `openssl rand -hex 48` |
| `CSRF_SECRET` | OAuth state and CSRF signing secret | `openssl rand -hex 48` |
| `DATABASE_URL` | PostgreSQL connection | Local Docker or PostgreSQL provider |

## OneCompiler code execution

Set `EXECUTION_PROVIDER=onecompiler` only after verifying account availability and API credits.

| Variable | Required | Default | Sensitive | Purpose |
|---|---|---|---|---|
| `EXECUTION_PROVIDER` | No | `disabled` | No | Select `disabled` or `onecompiler` |
| `ONECOMPILER_BASE_URL` | When enabled | `https://api.onecompiler.com` | No | Official API base URL |
| `ONECOMPILER_API_KEY` | When enabled | Empty | Yes | `X-API-Key` credential |
| `ONECOMPILER_REQUEST_TIMEOUT` | No | `10000` ms | No | HTTP timeout |
| `ONECOMPILER_MAX_SOURCE_BYTES` | No | `200000` | No | Maximum submitted source size |
| `ONECOMPILER_MAX_STDIN_LENGTH` | No | `1000000` | No | Maximum stdin length |
| `ONECOMPILER_MAX_TEST_CASES` | No | `100` | No | Maximum hidden-test batch size |

Get the API key from the OneCompiler API Console. New accounts have 100 free credits. Check the API Console usage/credits page before testing. Never enable paid top-ups or automatic billing. Development must use one small live test and no large batches.

Official contract:

- `POST /v1/run`
- Header `X-API-Key`
- JSON `language`, `files`, and `stdin`
- Supported initial identifiers: `c`, `cpp`, `java`, `python`, `javascript`
- `/api/v1/languages` is available for official language verification
- `stdin` may be a string or array for batch execution

API `status: success` means the API request succeeded. It does not prove that submitted code compiled or produced the expected output. `status: failed` may indicate invalid keys or quota exhaustion. `exception: E001` indicates timeout.

## Refresh and security variables

- `JWT_ACCESS_TTL_SECONDS=900`
- `JWT_ISSUER=interviewbit`
- `JWT_AUDIENCE=interviewbit-api`
- `REFRESH_TOKEN_TTL_DAYS=30`
- `REFRESH_TOKEN_ROTATION_ENABLED=true`
- `COOKIE_DOMAIN=`
- `COOKIE_SECURE=false` locally; `true` in production
- `COOKIE_SAMESITE=lax` locally; use `strict` or `none` according to deployment
- `OAUTH_STATE_TTL_SECONDS=300`
- `RATE_LIMIT_WINDOW_MS=900000`
- `RATE_LIMIT_MAX_REQUESTS=100`

## Optional integrations

AI, email, SMTP, transcription, voice storage, file storage, background jobs, monitoring, and ML variables remain disabled or optional.

## Verification

```text
npm run env:check
```

```text
npm run onecompiler:live
```

The live command consumes only one small Python execution and runs only when `ONECOMPILER_LIVE_TEST=true` and `ONECOMPILER_API_KEY` is configured.
