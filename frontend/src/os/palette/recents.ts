/* The last things chosen in the palette, newest first, kept per account in this browser. Only ids are stored. */
export const RECENT_MAX = 8;
export const recentKey = (owner: string) => `ibos.recent.v1:${owner}`;

export function parseRecents(raw: string | null): string[] {
  try {
    const data = JSON.parse(raw ?? "[]");
    return Array.isArray(data) ? [...new Set(data.filter((x): x is string => typeof x === "string" && x.length < 200))].slice(0, RECENT_MAX) : [];
  } catch { return []; }
}
export const pushRecent = (list: string[], id: string) => [id, ...list.filter((x) => x !== id)].slice(0, RECENT_MAX);

export function loadRecents(owner: string): string[] { try { return parseRecents(localStorage.getItem(recentKey(owner))); } catch { return []; } }
export function saveRecents(owner: string, list: string[]) { try { localStorage.setItem(recentKey(owner), JSON.stringify(list)); } catch { /* keep going */ } }
