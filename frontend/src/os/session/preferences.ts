/* Device preferences only. Never put tokens, names or emails in here: auth lives in httpOnly cookies. */
export type Preferences = {
  glass: "glass" | "solid";
  wallpaper: "ridgeline" | "plain";
  clock24: boolean;
  visited: boolean;
  signedInBefore: boolean;
  /** Hides the dock and desktop extras and silences pop-ups. Not a Deep Work session. */
  focusMode: boolean;
};

export const DEFAULTS: Preferences = { glass: "glass", wallpaper: "ridgeline", clock24: false, visited: false, signedInBefore: false, focusMode: false };
const KEY = "ibos.preferences.v1";

/** Keeps only known keys with valid values, so stale or edited storage cannot break the desktop. */
export function parsePreferences(raw: string | null): Preferences {
  let data: Record<string, unknown> = {};
  try { data = Object(JSON.parse(raw ?? "{}")); } catch { /* corrupt: use defaults */ }
  const flag = (key: keyof Preferences) => (typeof data[key] === "boolean" ? (data[key] as boolean) : (DEFAULTS[key] as boolean));
  return {
    glass: data.glass === "solid" ? "solid" : "glass",
    wallpaper: data.wallpaper === "plain" ? "plain" : "ridgeline",
    clock24: flag("clock24"),
    visited: flag("visited"),
    signedInBefore: flag("signedInBefore"),
    focusMode: flag("focusMode"),
  };
}

export function loadPreferences(): Preferences {
  try { return parsePreferences(localStorage.getItem(KEY)); } catch { return DEFAULTS; }
}

export function savePreferences(value: Preferences): void {
  try { localStorage.setItem(KEY, JSON.stringify(value)); } catch { /* private mode: keep in memory */ }
}
