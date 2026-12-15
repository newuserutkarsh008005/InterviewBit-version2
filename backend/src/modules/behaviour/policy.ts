/*
 * Behavioural monitoring policy (Phase 3). Everything here is pure: no database, no clock except what is passed in.
 *
 * What this is and is not. These are counts of browser signals that the client chose to report, so they are untrusted evidence.
 * They are never proof of cheating and never feed the rating. Inactivity has no event type, so it can neither warn nor deduct.
 * The Focus Score is computed from the stored events whenever it is read; the events themselves are never altered or removed.
 */
export const EVENT_TYPES = [
  "TAB_HIDDEN", "TAB_VISIBLE", "WINDOW_BLUR", "WINDOW_FOCUS", "FULLSCREEN_EXIT", "FULLSCREEN_ENTER", "CLIENT_RECONNECTED", "TECHNICAL_INTERRUPTION"
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** The only event types accepted after an interview has ended: telemetry about the connection, never about focus. */
export const LATE_TELEMETRY: readonly EventType[] = ["CLIENT_RECONNECTED", "TECHNICAL_INTERRUPTION"];

export const DISCLOSURE_VERSION = "monitoring-disclosure-v1.0";
export const DISCLOSURE = {
  version: DISCLOSURE_VERSION,
  title: "Focus monitoring in Stress interviews",
  text: [
    "During a Stress interview your browser reports when this tab is hidden or shown, when the window loses or regains focus, and when fullscreen is left or entered.",
    "It also reports reconnections and technical interruptions. Nothing else is collected: no keystrokes, no contents or addresses of other tabs or windows, no screen or camera.",
    "You will see a warning on the first and some later tab switches and fullscreen exits. Warnings never end your session.",
    "These signals feed a Focus Score that is shown to you. It is a count of browser events, not evidence of cheating, and it never affects your coding rating.",
    "Being idle is not recorded as a violation and never lowers your score.",
    "You must acknowledge this before the interview starts."
  ]
} as const;

export const LIMITS = {
  maxBatchEvents: 50,
  maxBatchBytes: 16 * 1024,
  /** Events kept per interview; a client that sends more is refused rather than silently truncated. */
  maxEventsPerInterview: 2000,
  maxDurationMs: 24 * 60 * 60 * 1000,
  /** How far an event's own timestamp may sit outside the interview, to allow for clock skew. */
  clockSkewMs: 5000,
  /** Late connection telemetry is accepted this long after the interview ended. */
  lateTelemetryMs: 5 * 60 * 1000
} as const;

// ---- Warnings -------------------------------------------------------------------------------------------------------------

export type Warning = {
  type: "TAB_HIDDEN" | "FULLSCREEN_EXIT";
  /** Which occurrence of this event triggered the warning (the 1st, the 3rd, ...). */
  atCount: number;
  level: "INITIAL" | "REPEATED" | "SERIOUS" | "IMMEDIATE" | "INCREASING";
  severity: 1 | 2 | 3 | 4 | 5;
  message: string;
};

/**
 * The warning, if any, for the n-th occurrence (1-based). Tab: 1st initial, 3rd repeated, 5th serious. Fullscreen: 1st immediate, 2nd to 4th
 * increasing in severity, 5th serious. After the fifth nothing further is shown: the events are still recorded and the session continues.
 */
export function warningFor(type: Warning["type"], n: number): Warning | null {
  if (type === "TAB_HIDDEN") {
    if (n === 1) return { type, atCount: n, level: "INITIAL", severity: 1, message: "You switched away from the interview tab. Please stay on this tab. Your session continues." };
    if (n === 3) return { type, atCount: n, level: "REPEATED", severity: 3, message: "You have left the interview tab 3 times. Please stay on this tab. Your session continues." };
    if (n === 5) return { type, atCount: n, level: "SERIOUS", severity: 5, message: "You have left the interview tab 5 times. This is recorded. Your session continues." };
    return null;
  }
  if (n === 1) return { type, atCount: n, level: "IMMEDIATE", severity: 1, message: "You left fullscreen. Please return to fullscreen. Your session continues." };
  if (n >= 2 && n <= 4) return { type, atCount: n, level: "INCREASING", severity: n as 2 | 3 | 4, message: `You have left fullscreen ${n} times. Please stay in fullscreen. Your session continues.` };
  if (n === 5) return { type, atCount: n, level: "SERIOUS", severity: 5, message: "You have left fullscreen 5 times. This is recorded. Your session continues." };
  return null;
}

/** Warnings crossed when the count of `type` moves from `before` to `after`, in order. */
export function warningsBetween(type: Warning["type"], before: number, after: number): Warning[] {
  const found: Warning[] = [];
  for (let n = before + 1; n <= after; n++) { const warning = warningFor(type, n); if (warning) found.push(warning); }
  return found;
}

/** Every warning that has been issued for a given count so far. */
export const warningsUpTo = (type: Warning["type"], count: number) => warningsBetween(type, 0, count);

// ---- Focus Score ----------------------------------------------------------------------------------------------------------

/**
 * focus-v1.0. PROVISIONAL: these constants have not been calibrated against real sessions (the blueprint requires calibration before
 * production). They live here, in one place, and any change to them must change the version so old scores can be told apart.
 *
 * Score = 100 minus the summed, time-decayed deductions, never below 0. Each violation deducts its base amount when it happens and
 * that amount halves every `halfLifeMs` of sustained focus afterwards, so recent violations count more and old ones fade. Each type's
 * total is capped so that one kind of event cannot take the score alone. Reconnects, technical interruptions and visible/focus events
 * deduct nothing, and no inactivity measure exists.
 */
export const FOCUS_POLICY = {
  version: "focus-v1.0",
  provisional: true,
  start: 100,
  halfLifeMs: 10 * 60 * 1000,
  /** A window blur this close to a tab-hidden event is the same occurrence reported twice by the browser. */
  sameOccurrenceMs: 1000,
  /**
   * The client chooses `occurredAt`, so it cannot be allowed to decide how much a violation has faded. An event is treated as no older than
   * this before the server received it: a client that was offline can still report late, but cannot backdate a violation to make it vanish.
   */
  maxReportDelayMs: 5 * 60 * 1000,
  penalties: { TAB_HIDDEN: { base: 6, cap: 40 }, FULLSCREEN_EXIT: { base: 5, cap: 30 }, WINDOW_BLUR: { base: 2, cap: 10 } }
} as const;

type Scored = { eventType: string; occurredAt: Date; receivedAt?: Date };

/** When a violation counts as having happened, for fading: its own time, but never earlier than the server can vouch for. */
const effectiveTime = (event: Scored) =>
  event.receivedAt ? Math.max(event.occurredAt.getTime(), event.receivedAt.getTime() - FOCUS_POLICY.maxReportDelayMs) : event.occurredAt.getTime();

export function focusScore(events: Scored[], evaluatedAt: Date) {
  const ordered = [...events].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  const hidden = ordered.filter((event) => event.eventType === "TAB_HIDDEN").map((event) => event.occurredAt.getTime());
  const evidence = Object.fromEntries(Object.keys(FOCUS_POLICY.penalties).map((type) => [type, { counted: 0, ignoredAsDuplicate: 0, rawDeduction: 0, remainingDeduction: 0, capped: false }])) as Record<keyof typeof FOCUS_POLICY.penalties, { counted: number; ignoredAsDuplicate: number; rawDeduction: number; remainingDeduction: number; capped: boolean }>;
  for (const event of ordered) {
    const type = event.eventType as keyof typeof FOCUS_POLICY.penalties;
    const rule = FOCUS_POLICY.penalties[type];
    if (!rule) continue;
    const row = evidence[type];
    if (type === "WINDOW_BLUR" && hidden.some((at) => Math.abs(at - event.occurredAt.getTime()) <= FOCUS_POLICY.sameOccurrenceMs)) { row.ignoredAsDuplicate++; continue; }
    const age = Math.max(0, evaluatedAt.getTime() - effectiveTime(event));
    row.counted++;
    row.rawDeduction += rule.base;
    row.remainingDeduction += rule.base * Math.pow(0.5, age / FOCUS_POLICY.halfLifeMs);
  }
  let total = 0;
  for (const type of Object.keys(evidence) as Array<keyof typeof FOCUS_POLICY.penalties>) {
    const row = evidence[type];
    const cap = FOCUS_POLICY.penalties[type].cap;
    row.capped = row.remainingDeduction > cap;
    row.remainingDeduction = Math.round(Math.min(cap, row.remainingDeduction) * 100) / 100;
    total += row.remainingDeduction;
  }
  return { score: Math.max(0, Math.min(FOCUS_POLICY.start, Math.round(FOCUS_POLICY.start - total))), evidence };
}
