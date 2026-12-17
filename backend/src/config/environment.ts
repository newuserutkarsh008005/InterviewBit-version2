import { z } from "zod";
import { randomBytes } from "node:crypto";

const optionalUrl = z.string().url().optional().or(z.literal(""));
const optionalSecret = z.string().optional().or(z.literal(""));

export const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_BASE_URL: z.string().url().default("http://localhost:4000/api/v1"),
  FRONTEND_URL: z.string().url().default("http://localhost:5173"),
  BACKEND_URL: z.string().url().default("http://localhost:4000"),
  CORS_ORIGINS: z.string().default("http://localhost:5173"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

  DATABASE_URL: z.string().optional().or(z.literal("")),
  DIRECT_URL: z.string().optional().or(z.literal("")),

  GOOGLE_CLIENT_ID: optionalSecret,
  GOOGLE_CLIENT_SECRET: optionalSecret,
  GOOGLE_CALLBACK_URL: optionalUrl,
  GOOGLE_SCOPES: z.string().default("openid,email,profile"),
  GOOGLE_OIDC_CLOCK_SKEW_MS: z.coerce.number().int().min(0).default(5000),

  JWT_ACCESS_SECRET: optionalSecret,
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(900),
  JWT_ISSUER: z.string().default("interviewbit"),
  JWT_AUDIENCE: z.string().default("interviewbit-api"),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  REFRESH_TOKEN_ROTATION_ENABLED: z.enum(["true", "false"]).default("true"),
  COOKIE_DOMAIN: z.string().optional().or(z.literal("")),
  COOKIE_SECURE: z.enum(["true", "false"]).default("true"),
  COOKIE_SAMESITE: z.enum(["lax", "strict", "none"]).default("lax"),
  CSRF_SECRET: optionalSecret,
  OAUTH_STATE_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),

  EXECUTION_PROVIDER: z.enum(["disabled", "onlinecompiler"]).default("disabled"),
  ONLINECOMPILER_BASE_URL: z.string().url().default("https://api.onlinecompiler.io"),
  ONLINECOMPILER_API_KEY: optionalSecret,
  ONLINECOMPILER_REQUEST_TIMEOUT: z.coerce.number().int().min(100).max(120000).default(10000),
  ONLINECOMPILER_MAX_SOURCE_BYTES: z.coerce.number().int().min(1024).max(100000).default(100000),
  ONLINECOMPILER_MAX_STDIN_LENGTH: z.coerce.number().int().min(1).max(5242880).default(5242880),
  ONLINECOMPILER_MAX_TEST_CASES: z.coerce.number().int().min(1).max(500).default(100),

  AI_PROVIDER: z.enum(["disabled", "gemini", "openai-compatible", "anthropic", "custom"]).default("disabled"),
  AI_API_KEY: optionalSecret,
  AI_MODEL: z.string().optional().or(z.literal("")),
  AI_BASE_URL: optionalUrl,
  AI_REQUEST_TIMEOUT: z.coerce.number().int().min(100).default(30000),
  AI_MAX_RETRIES: z.coerce.number().int().min(0).default(2),
  // AI evaluation (Phase 5): the budget that bounds cost. Gemini's free-tier quota is not recorded in the repository, so check it and set these to fit.
  // The live assistant (/ai/explain, /ai/review) answers a person who is waiting, so it may use a faster model and has its own timeout.
  AI_ASSISTANT_MODEL: z.string().optional().or(z.literal("")),
  // The spoken interviewer needs the quickest model you have (a "lite" or "flash" one). Empty: the assistant model, then AI_MODEL. The final report always uses AI_MODEL.
  VOICE_TURN_MODEL: z.string().optional().or(z.literal("")),
  AI_ASSISTANT_REQUEST_TIMEOUT: z.coerce.number().int().min(1000).max(300000).default(60000),
  // Voice interviews: an AI interviewer that speaks with a candidate about their resume and a target role, then watches live coding.
  VOICE_INTERVIEWS_ENABLED: z.enum(["true", "false"]).default("true"),
  // A natural neural voice for the interviewer. Only the interviewer's own words are sent for speaking; the candidate's audio never leaves the browser.
  VOICE_TTS_ENABLED: z.enum(["true", "false"]).default("true"),
  // Tried in this order; one that is out of quota or down hands over to the next. Azure is used only when its key is set.
  VOICE_TTS_PROVIDERS: z.string().default("azure,gemini,groq"),
  AZURE_SPEECH_KEY: optionalSecret,
  GROQ_API_KEY: optionalSecret,
  VOICE_TTS_GROQ_MODEL: z.string().default("canopylabs/orpheus-v1-english"),
  VOICE_TTS_GROQ_VOICE: z.string().default("troy"),
  AZURE_SPEECH_REGION: z.string().optional().or(z.literal("")),
  VOICE_TTS_AZURE_VOICE: z.string().default("en-IN-NeerjaNeural"),
  // Gemini speech models share the key but each has its own free allowance, so they are tried in turn.
  VOICE_TTS_MODELS: z.string().default("gemini-3.8-flash-lite-tts,gemini-3.1-flash-tts-preview,gemini-2.5-flash-preview-tts"),
  VOICE_TTS_VOICE: z.string().default("Achird"),
  VOICE_TTS_LANGUAGE: z.string().default("en-IN"),
  VOICE_TTS_TIMEOUT: z.coerce.number().int().min(2000).max(60000).default(20000),
  VOICE_SESSIONS_PER_USER_PER_DAY: z.coerce.number().int().min(0).default(3),
  VOICE_MAX_TURNS: z.coerce.number().int().min(4).max(500).default(30),
  VOICE_RESUME_PDF_BYTES: z.coerce.number().int().min(10_000).max(20_000_000).default(5_242_880),
  VOICE_MAX_AI_CALLS: z.coerce.number().int().min(4).max(1000).default(120),
  VOICE_RESUME_MAX_CHARS: z.coerce.number().int().min(1000).max(100000).default(20000),
  VOICE_NUDGE_MIN_INTERVAL_SEC: z.coerce.number().int().min(5).max(600).default(45),
  AI_EVALUATIONS_ENABLED: z.enum(["true", "false"]).default("true"),
  AI_EVALUATIONS_PER_USER_PER_DAY: z.coerce.number().int().min(0).default(5),
  AI_EVALUATIONS_GLOBAL_PER_DAY: z.coerce.number().int().min(0).default(100),
  AI_EVALUATION_MAX_INPUT_CHARS: z.coerce.number().int().min(2000).max(400000).default(60000),
  AI_EVALUATION_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  AI_EVALUATION_MAX_MANUAL_RETRIES: z.coerce.number().int().min(0).max(10).default(2),
  // Background evaluations may take far longer than a chat answer (a live call with this model took about 47 s for a tiny request), and the job retries itself, so the call is not retried inside.
  AI_EVALUATION_REQUEST_TIMEOUT: z.coerce.number().int().min(1000).max(600000).default(120000),
  // A user appears on the leaderboard only after this many rated activities (a rating that has never moved from its starting value is not a ranking).
  LEADERBOARD_MIN_RATED_ACTIVITIES: z.coerce.number().int().min(0).max(1000).default(1),
  // Roadmap project reviews: a student submits a public GitHub repo and the AI scores it against the project's rubric (feedback only).
  ROADMAP_REVIEWS_PER_USER_PER_DAY: z.coerce.number().int().min(0).max(100).default(5),
  ROADMAP_REVIEW_MAX_INPUT_CHARS: z.coerce.number().int().min(5000).max(200000).default(60000),
  ROADMAP_REVIEW_MAX_REPO_KB: z.coerce.number().int().min(100).max(2_000_000).default(51_200),
  ROADMAP_INTERVIEWS_PER_USER_PER_DAY: z.coerce.number().int().min(0).max(50).default(3),
  // Optional. Without it GitHub allows 60 requests an hour for the whole server; with a token with no scopes it allows 5,000.
  GITHUB_TOKEN: optionalSecret,
  AI_EVALUATION_LEASE_SECONDS: z.coerce.number().int().min(10).max(3600).default(210),

  EMAIL_PROVIDER: z.enum(["disabled", "smtp", "resend", "brevo", "sendgrid", "ses"]).default("disabled"),
  EMAIL_API_KEY: optionalSecret,
  EMAIL_FROM: z.string().optional().or(z.literal("")),
  EMAIL_FROM_NAME: z.string().optional().or(z.literal("")),
  // What the provider allows in a day; an administrator's send that would pass it is refused.
  EMAIL_DAILY_LIMIT: z.coerce.number().int().min(1).default(300),
  SMTP_HOST: z.string().optional().or(z.literal("")),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  SMTP_USER: optionalSecret,
  SMTP_PASSWORD: optionalSecret,

  TRANSCRIPTION_PROVIDER: z.enum(["disabled", "groq", "deepgram", "openai-compatible", "custom"]).default("disabled"),
  TRANSCRIPTION_API_KEY: optionalSecret,
  TRANSCRIPTION_MODEL: z.string().optional().or(z.literal("")),
  VOICE_STORAGE_PROVIDER: z.enum(["disabled", "local", "s3-compatible"]).default("disabled"),
  VOICE_STORAGE_BUCKET: z.string().optional().or(z.literal("")),
  VOICE_STORAGE_ACCESS_KEY: optionalSecret,
  VOICE_STORAGE_SECRET_KEY: optionalSecret,

  STORAGE_PROVIDER: z.enum(["local", "s3-compatible"]).default("local"),
  STORAGE_BUCKET: z.string().optional().or(z.literal("")),
  STORAGE_REGION: z.string().optional().or(z.literal("")),
  STORAGE_ACCESS_KEY: optionalSecret,
  STORAGE_SECRET_KEY: optionalSecret,
  STORAGE_ENDPOINT: optionalUrl,

  ENCRYPTION_KEY: optionalSecret,
  WEBHOOK_SECRET: optionalSecret,

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(900000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().min(1).default(100),
  BEHAVIOR_ANALYTICS_ENABLED: z.enum(["true", "false"]).default("false"),
  BEHAVIOR_DATA_RETENTION_DAYS: z.coerce.number().int().min(1).default(30),

  JOB_PROCESSING_ENABLED: z.enum(["true", "false"]).default("false"),
  JOB_POLL_INTERVAL: z.coerce.number().int().min(100).default(1000),
  JOB_MAX_RETRIES: z.coerce.number().int().min(0).default(3),

  ML_PROVIDER: z.enum(["local-deterministic", "disabled"]).default("local-deterministic"),
  ML_MODEL_PATH: z.string().optional().or(z.literal("")),
  ML_PREDICTION_ENABLED: z.enum(["true", "false"]).default("false"),
  ML_CONFIDENCE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.7),

  SENTRY_BACKEND_DSN: optionalUrl,
  VITE_SENTRY_DSN: optionalUrl,
  SENTRY_ENVIRONMENT: z.string().default("development"),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.1),
  SENTRY_DSN: optionalUrl,
  OTEL_EXPORTER_OTLP_ENDPOINT: optionalUrl,
  HEALTH_CHECK_ENABLED: z.enum(["true", "false"]).default("true")
});

export type Environment = z.infer<typeof environmentSchema>;

export function loadEnvironment(input: NodeJS.ProcessEnv = process.env): Environment {
  const parsed = environmentSchema.parse(input);
  if (parsed.NODE_ENV === "development") {
    if (!parsed.JWT_ACCESS_SECRET) parsed.JWT_ACCESS_SECRET = randomBytes(48).toString("hex");
    if (!parsed.CSRF_SECRET) parsed.CSRF_SECRET = randomBytes(48).toString("hex");
  }
  if (parsed.NODE_ENV === "production") {
    if (!parsed.JWT_ACCESS_SECRET) throw new Error("JWT_ACCESS_SECRET is required in production");
    if (!parsed.CSRF_SECRET) throw new Error("CSRF_SECRET is required in production");
  }
  return parsed;
}
