/** Whether anything may be measured. The person's choice always wins; a browser privacy signal narrows it further. */
export type Choice = "on" | "off";
export type Consent = { choice: Choice; /** False until the person has seen the first-visit notice. */ noticeSeen: boolean };
export type Signals = { dnt: boolean; gpc: boolean };
/** "off" sends nothing. "anonymous" sends page views only, with no visitor or session id. "full" sends the fixed event set. */
export type Mode = "off" | "anonymous" | "full";

/** Measuring starts on unless switched off, with a visible notice and a switch in Settings. Change this to "off" for opt-in. */
export const DEFAULT_CHOICE: Choice = "on";
export const CONSENT_KEY = "ibos.telemetry.v1";

export function parseConsent(raw: string | null): Consent {
  let data: Record<string, unknown> = {};
  try { data = Object(JSON.parse(raw ?? "{}")); } catch { /* corrupt: defaults */ }
  return { choice: data.choice === "on" || data.choice === "off" ? data.choice : DEFAULT_CHOICE, noticeSeen: data.noticeSeen === true };
}

export function modeOf(consent: Consent, signals: Signals): Mode {
  if (consent.choice === "off") return "off";
  return signals.dnt || signals.gpc ? "anonymous" : "full";
}

type NavLike = { doNotTrack?: string | null; globalPrivacyControl?: boolean; msDoNotTrack?: string | null };
/** Do Not Track and Global Privacy Control as the browser reports them. */
export function readSignals(nav: NavLike | undefined, win?: { doNotTrack?: string | null }): Signals {
  const dnt = [nav?.doNotTrack, nav?.msDoNotTrack, win?.doNotTrack].some((v) => v === "1" || v === "yes");
  return { dnt, gpc: nav?.globalPrivacyControl === true };
}
export const describeMode = (mode: Mode, signals: Signals) =>
  mode === "off" ? "Off. Nothing is sent."
  : mode === "anonymous" ? `Anonymous page counts only: your browser sends ${[signals.dnt && "Do Not Track", signals.gpc && "Global Privacy Control"].filter(Boolean).join(" and ")}, so no visitor id or other measurements are used.`
  : "On. Anonymous usage and performance measurements are sent.";
