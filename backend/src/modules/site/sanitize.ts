/* Cleaning what a browser sends before it is stored: routes lose identifiers and query strings, messages lose emails and long numbers. */
import { createHash } from "node:crypto";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A path with identifiers replaced by :id, no query or fragment. null when it is not a usable path. */
export function normalizeRoute(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const path = input.split(/[?#]/)[0]!.trim();
  if (!path.startsWith("/") || path.length > 120 || /[^A-Za-z0-9/_\-.:~%]/.test(path)) return null;
  const parts = path.split("/").map((part) => {
    if (!part) return part;
    if (UUID.test(part) || /^\d{4,}$/.test(part) || /^[0-9a-f]{16,}$/i.test(part) || /%40|@/.test(part)) return ":id";
    return part;
  });
  const clean = parts.join("/").replace(/\/{2,}/g, "/");
  return clean.length > 1 ? clean.replace(/\/$/, "") : clean;
}

export function referrerHost(referrer: unknown, ownHosts: Set<string>): string | null {
  if (typeof referrer !== "string" || !referrer) return null;
  try {
    const { hostname, protocol } = new URL(referrer);
    if (protocol !== "http:" && protocol !== "https:") return null;
    const host = hostname.toLowerCase().replace(/^www\./, "");
    return ownHosts.has(host) || host.length > 100 ? null : host;
  } catch { return null; }
}

/** A bare host name from the browser, kept only if it looks like one and is not this site. */
export function hostOnly(value: unknown, ownHosts: Set<string>): string | null {
  if (typeof value !== "string") return null;
  const host = value.toLowerCase().replace(/^www\./, "");
  return /^[a-z0-9]([a-z0-9.-]{0,98}[a-z0-9])?$/.test(host) && host.includes(".") && !ownHosts.has(host) ? host : null;
}

export const ownHostsOf = (origins: string) => new Set(origins.split(",").flatMap((origin) => { try { return [new URL(origin.trim()).hostname.toLowerCase().replace(/^www\./, "")]; } catch { return []; } }));

/** An error message with anything that could identify a person or carry their input taken out. */
export function cleanMessage(message: string): string {
  return message
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/https?:\/\/[^\s)'"]+/g, (url) => { try { const u = new URL(url); return `${u.origin}${u.pathname}`; } catch { return "[url]"; } })
    .replace(/\d{6,}/g, "#").replace(/\s+/g, " ").trim().slice(0, 300);
}

export const errorHash = (message: string, route: string | null) => createHash("sha256").update(`${message}\n${route ?? ""}`).digest("hex").slice(0, 16);

/** A stable number in [0, 1) from a string, for keeping a fixed share of sessions. */
export function share(key: string): number {
  return createHash("sha256").update(key).digest().readUInt32BE(0) / 2 ** 32;
}

const BOT = /bot\b|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|curl\/|wget|python-requests|httpclient|axios|node-fetch|go-http|monitor|uptime|facebookexternalhit/i;
export const isBot = (agent: string | undefined) => !agent || BOT.test(agent);

export function describeAgent(agent: string) {
  const browser = /edg(e|a|ios)?\//i.test(agent) ? "Edge" : /opr\/|opera/i.test(agent) ? "Opera" : /firefox|fxios/i.test(agent) ? "Firefox" : /chrome|crios/i.test(agent) ? "Chrome" : /safari/i.test(agent) ? "Safari" : "Other";
  const os = /android/i.test(agent) ? "Android" : /iphone|ipad|ipod/i.test(agent) ? "iOS" : /windows/i.test(agent) ? "Windows" : /mac os x|macintosh/i.test(agent) ? "macOS" : /linux|cros/i.test(agent) ? "Linux" : "Other";
  const device = /ipad|tablet/i.test(agent) ? "tablet" : /mobi|iphone|android/i.test(agent) ? "mobile" : "desktop";
  return { browser, os, device };
}
