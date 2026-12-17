/* Where a resource link opens: videos in the Video Player window, notes in the Reader window, anything else in the browser. */

const ID = /^[\w-]{11}$/;
const LIST = /^[\w-]{10,64}$/;

/** The in-app path for a YouTube video or playlist address, or null when it is not one. */
export function playerPath(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.replace(/^www\.|^m\./, "").toLowerCase();
  if (host === "youtu.be") { const id = u.pathname.slice(1); return ID.test(id) ? `/player/${id}` : null; }
  if (host !== "youtube.com") return null;
  const v = u.searchParams.get("v"), list = u.searchParams.get("list");
  if (u.pathname === "/watch" && v && ID.test(v)) return `/player/${v}`;
  if (u.pathname === "/playlist" && list && LIST.test(list)) return `/player/playlist/${list}`;
  return null;
}

const b64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
/** Reads an address written by `readerPath`. Only https addresses come back. */
export function fromReaderId(id: string): string | null {
  try {
    const bytes = Uint8Array.from(atob(id.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const url = new URL(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
/** The in-app path that shows a web page in the Reader window. */
export function readerPath(url: string): string | null {
  try { const u = new URL(url); return u.protocol === "https:" && !u.username && !u.password ? `/reader/${b64(u.href)}` : null; } catch { return null; }
}

/** Sites that refuse to be shown inside another page, so they open in the browser instead of the Reader. YouTube pages other than a video are among them. */
const unframeable = (url: string) => { try { return /(^|\.)(youtube\.com|youtu\.be)$/i.test(new URL(url).hostname); } catch { return true; } };

/** Videos go to the player and other https pages to the reader. A page that cannot be framed returns null and opens in the browser. */
export const inAppPath = (url: string) => playerPath(url) ?? (unframeable(url) ? null : readerPath(url));
