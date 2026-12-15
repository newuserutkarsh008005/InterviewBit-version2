import { z } from "zod";
import { VITALS } from "./histogram.js";

/** The only feature events the site records. A fixed list: the browser cannot invent new event names. */
export const FEATURES = [
  "signup", "signin", "first_submission", "practice_started", "interview_started", "interview_finished", "voice_started", "voice_finished",
  "contest_registered", "contest_started", "contest_submitted", "company_viewed", "problem_opened"
] as const;

const app = z.string().regex(/^[a-z0-9-]{1,40}$/);
const text = (max: number) => z.string().max(max);
const path = z.string().max(300);
const ts = z.number().optional();
/** The browser's random ids are 32 hex characters; UUIDs are accepted too. */
const id = z.string().regex(/^([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);

/** Event names are the console's own: page_view, api_timing and so on. `pageleave` is also accepted for page durations. */
const event = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("page_view"), ts, route: path }),
  z.strictObject({ type: z.literal("pageleave"), ts, route: path, durationMs: z.number().int().min(0).max(14_400_000) }),
  z.strictObject({ type: z.literal("app_open"), ts, app }),
  z.strictObject({ type: z.literal("app_close"), ts, app, durationMs: z.number().int().min(0).max(14_400_000) }),
  z.strictObject({ type: z.literal("feature"), ts, name: z.enum(FEATURES) }),
  z.strictObject({ type: z.literal("vital"), ts, route: path, metric: z.enum(VITALS), value: z.number().min(0).max(120_000) }),
  z.strictObject({ type: z.literal("api_timing"), ts, route: path, method: z.string().regex(/^[A-Z]{3,7}$/), status: z.number().int().min(0).max(599), durationMs: z.number().int().min(0).max(120_000) }),
  z.strictObject({ type: z.literal("error"), ts, route: path.optional(), source: z.enum(["js", "promise", "api"]).optional(), message: text(600), hash: text(40).optional() })
]);

/** About the visit, never the person. */
const context = z.strictObject({
  screen: z.enum(["phone", "tablet", "desktop"]).optional(), language: text(20).optional(), referrerHost: text(100).optional(),
  utm: z.record(z.string().max(40), z.string().max(80)).refine((v) => Object.keys(v).length <= 5, "At most five campaign fields").optional()
});

export const batch = z.strictObject({ visitorId: id.optional(), sessionId: id.optional(), context: context.optional(), events: z.array(event).min(1).max(20) });
export type Batch = z.infer<typeof batch>;
export type SiteEventInput = Batch["events"][number];
export const MAX_BATCH_BYTES = 8192;
