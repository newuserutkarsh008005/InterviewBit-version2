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

## OnlineCompiler code execution

Set `EXECUTION_PROVIDER=onlinecompiler` after checking available free usage.

| Variable | Required | Default | Sensitive | Purpose |
|---|---|---|---|---|
| `EXECUTION_PROVIDER` | No | `disabled` | No | Select `disabled` or `onlinecompiler` |
| `ONLINECOMPILER_BASE_URL` | When enabled | `https://api.onlinecompiler.io` | No | Official REST API base URL |
| `ONLINECOMPILER_API_KEY` | When enabled | Empty | Yes | Bare API key in `Authorization` header |
| `ONLINECOMPILER_REQUEST_TIMEOUT` | No | `10000` ms | No | HTTP timeout |
| `ONLINECOMPILER_MAX_SOURCE_BYTES` | No | `100000` | No | Maximum source code size |
| `ONLINECOMPILER_MAX_STDIN_LENGTH` | No | `5242880` | No | Maximum stdin length |
| `ONLINECOMPILER_MAX_TEST_CASES` | No | `100` | No | Maximum hidden-test batch size |

Official REST contract:

- `POST https://api.onlinecompiler.io/api/run-code-sync/`
- Header `Authorization: <API_KEY>`; no `Bearer` prefix
- JSON fields `compiler`, `code`, `input`, optional `time_limit` and `memory_limit`
- Response fields include `output`, `error`, `status`, `exit_code`, `signal`, `truncated`, `time`, `total`, `memory`, `time_limit`, and `memory_limit`

Officially documented compiler IDs used by the implementation:

- C: `gcc-15`
- C++: `g++-15-cpp20`
- Java: `openjdk-25`
- Python: `python-3.14`
- JavaScript: `nodejs-24`

Only Python 3.14 is live-execution-verified. C, C++, Java and JavaScript are not live-verified and must not be used for live checks until explicitly tested.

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
npm run onlinecompiler:live
```

The live command consumes one small Python 3.14 execution and runs only when `ONLINECOMPILER_LIVE_TEST=true` and `ONLINECOMPILER_API_KEY` is configured. Do not treat other compiler IDs as live-verified.
