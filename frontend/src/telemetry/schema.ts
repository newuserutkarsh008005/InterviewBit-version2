/*
 * The fixed set of things the client may report. Nothing outside this file is ever sent: no free-form event names, no source code,
 * resume text, interview answers, search text, form contents or full URLs. The batch endpoint is POST /api/v1/telemetry/events.
 */

/** Approved feature events. Add a name here, and nowhere else, to report a new one. */
export const FEATURES = ["interview_started", "voice_started", "voice_finished", "contest_registered"] as const;
export type Feature = (typeof FEATURES)[number];
export const isFeature = (name: unknown): name is Feature => typeof name === "string" && (FEATURES as readonly string[]).includes(name);

export type VitalMetric = "LCP" | "INP" | "CLS" | "FCP" | "TTFB";
export type ErrorSource = "js" | "promise" | "api";

export type TelemetryEvent =
  | { type: "page_view"; ts: number; route: string }
  | { type: "app_open"; ts: number; app: string }
  | { type: "app_close"; ts: number; app: string; durationMs: number }
  | { type: "feature"; ts: number; name: Feature }
  | { type: "vital"; ts: number; route: string; metric: VitalMetric; value: number }
  | { type: "api_timing"; ts: number; route: string; method: string; status: number; durationMs: number }
  | { type: "error"; ts: number; route: string; source: ErrorSource; message: string; hash: string };
/** An event as built by the caller; the client stamps `ts`. */
export type EventInput = TelemetryEvent extends infer E ? (E extends { ts: number } ? Omit<E, "ts"> : never) : never;

/** What is sent once per batch about the visit, never about the person. */
export type Context = { screen: "phone" | "tablet" | "desktop"; language?: string; referrerHost?: string; utm?: Record<string, string> };
export type Payload = { visitorId?: string; sessionId?: string; context: Context; events: TelemetryEvent[] };

export const LIMITS = { batchEvents: 20, batchBytes: 8192, envelopeBytes: 1024, flushMs: 10_000, queueCap: 100, errorsPerSession: 10, apiSample: 0.1, vitalSample: 0.25 } as const;

/* ---- routes ---- */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEMPLATES: Array<[RegExp, string]> = [
  [/^\/questions\/by\/[^/]+\/[^/]+$/, "/questions/by/:kind/:slug"], [/^\/questions\/[^/]+$/, "/questions/:slug"], [/^\/studio\/[^/]+$/, "/studio/:slug"],
  [/^\/interviews\/[^/]+$/, "/interviews/:id"], [/^\/company\/[^/]+$/, "/company/:slug"],
];
/** Panes and sections are fixed words, not identifiers, so they are kept. */
const KEEP_SECOND = new Set(["settings", "admin"]);

/** A page address as a template: no query, no hash, and no segment that could name a person or a record. */
export function routeTemplate(path: string): string {
  const clean = (path.split(/[?#]/)[0] ?? "").replace(/\/+$/, "") || "/";
  for (const [re, template] of TEMPLATES) if (re.test(clean)) return template;
  const parts = clean.split("/").filter(Boolean);
  if (parts.length <= 1) return clean;
  if (KEEP_SECOND.has(parts[0]!) && /^[a-z][a-z-]{0,30}$/.test(parts[1]!)) return `/${parts[0]}/${parts[1]}${parts.length > 2 ? "/:param" : ""}`;
  return `/${parts[0]}/:param`;
}

const SLUG_AFTER = new Set(["questions", "companies", "company", "contests", "revision", "errors"]);
/** Fixed words that can follow those collections, so they are not mistaken for a slug. */
const WORD_AFTER = new Set(["upcoming", "active", "from-company", "by", "me", "metadata", "topics", "next", "statistics", "overview"]);
/** An API path as a template, for grouping timings by endpoint. Ids become :id and the name after a collection of slugs becomes :slug. */
export function apiTemplate(path: string): string {
  const segs = (path.split(/[?#]/)[0] ?? "").split("/").filter(Boolean);
  const out = segs.map((seg, i) => {
    if (UUID.test(seg) || /^\d+$/.test(seg) || /[@%]/.test(seg) || seg.length > 40) return ":id";
    const prev = segs[i - 1];
    return prev && SLUG_AFTER.has(prev) && !WORD_AFTER.has(seg) ? ":slug" : seg;
  });
  return `/${out.join("/")}`;
}

/* ---- error messages ---- */
/** A message made safe to keep: short, with emails, URLs and long numbers taken out, because a message can echo what someone typed. */
export function cleanMessage(message: unknown): string {
  const text = typeof message === "string" ? message : message instanceof Error ? `${message.name}: ${message.message}` : "Unknown error";
  return text.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]").replace(/https?:\/\/\S+/g, "[url]").replace(/\d{6,}/g, "#").replace(/\s+/g, " ").trim().slice(0, 160) || "Unknown error";
}
/** The first frames of a stack with addresses and line numbers removed, so the same bug groups together across builds and visits. */
export function stackKey(stack: unknown): string {
  if (typeof stack !== "string") return "";
  return stack.split("\n").slice(0, 3).map((l) => l.replace(/https?:\/\/[^/\s)]+/g, "").replace(/[?#][^\s):]*/g, "").replace(/:\d+(:\d+)?/g, "").trim()).join("|");
}
/** A short stable fingerprint (FNV-1a) for grouping, not for security. */
export function fingerprint(...parts: string[]): string {
  let h = 0x811c9dc5;
  for (const ch of parts.join("\u0000")) { h ^= ch.codePointAt(0)!; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

/* ---- visit context ---- */
export const screenClass = (width: number): Context["screen"] => (width < 640 ? "phone" : width < 1024 ? "tablet" : "desktop");
const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"];
/** Only the five standard campaign fields, short and plain. Everything else in the address is ignored. */
export function utmFrom(search: string): Record<string, string> | undefined {
  const params = new URLSearchParams(search);
  const out: Record<string, string> = {};
  for (const key of UTM_KEYS) { const v = params.get(key); if (v && /^[\w .-]{1,64}$/.test(v)) out[key] = v; }
  return Object.keys(out).length ? out : undefined;
}
/** The referring site's host if it is a different site, never the path or query. */
export function referrerHostOf(referrer: string, ownHost: string): string | undefined {
  try { const host = new URL(referrer).hostname; return host && host !== ownHost ? host : undefined; } catch { return undefined; }
}
