/*
 * When to tell the interviewer about the candidate's code. The server decides whether the interviewer reacts (at most once per
 * interval, and only when something changed); this only decides when a report is worth sending, so a busy editor does not flood it.
 */

export type CodeEventKind = "edit" | "run" | "stuck";

export const EDIT_QUIET_MS = 4_000;      // wait for a pause in typing
export const EDIT_MIN_GAP_MS = 8_000;    // never send edits closer together than this
export const STUCK_AFTER_MS = 75_000;    // no change for this long after the candidate started is worth a word

export type Watch = {
  /** Code and language as of the last change, and when they changed. */
  code: string; language: string; changedAt: number | null; version: number;
  /** What the server last heard. */
  sentCode: string | null; sentLanguage: string | null; sentAt: number | null;
  stuckVersion: number;
  /** Set when the code is too long to send. */
  tooLarge: boolean;
};

export const newWatch = (): Watch => ({ code: "", language: "", changedAt: null, version: 0, sentCode: null, sentLanguage: null, sentAt: null, stuckVersion: -1, tooLarge: false });

/** Record what the editor holds now. Only a real difference counts as a change. */
export function observe(watch: Watch, code: string, language: string, now: number, limit: number): Watch {
  const same = watch.code === code && watch.language === language;
  const next = same ? watch : { ...watch, code, language, changedAt: now, version: watch.version + 1 };
  return next.tooLarge === code.length > limit ? next : { ...next, tooLarge: code.length > limit };
}

const gapOk = (watch: Watch, now: number) => watch.sentAt === null || now - watch.sentAt >= EDIT_MIN_GAP_MS;

/** The event to send at `now`, if any. */
export function nextEvent(watch: Watch, now: number): CodeEventKind | null {
  if (watch.tooLarge || watch.changedAt === null) return null; // nothing typed yet, or nothing the server could take
  const unsent = watch.code !== watch.sentCode || watch.language !== watch.sentLanguage;
  if (unsent && now - watch.changedAt >= EDIT_QUIET_MS && gapOk(watch, now)) return "edit";
  if (!unsent && watch.stuckVersion !== watch.version && now - watch.changedAt >= STUCK_AFTER_MS && gapOk(watch, now)) return "stuck";
  return null;
}

/** After sending: the server now has this code. A "stuck" report is made once per stretch of no change. */
export function sent(watch: Watch, kind: CodeEventKind, now: number): Watch {
  return { ...watch, sentCode: watch.code, sentLanguage: watch.language, sentAt: now, stuckVersion: kind === "stuck" ? watch.version : watch.stuckVersion };
}

/** Running the code is always worth telling the interviewer about, unless there is nothing to send or it is too long. */
export const canReportRun = (watch: Watch) => !watch.tooLarge && watch.code.length > 0;
