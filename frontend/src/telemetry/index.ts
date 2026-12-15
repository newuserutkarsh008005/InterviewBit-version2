import { observeApi } from "../api.ts";
import { readSignals } from "./consent.ts";
import { createTelemetry, type Hooks, type Outcome, type Storage } from "./client.ts";
import { apiTemplate, referrerHostOf, routeTemplate, screenClass, utmFrom, type Context, type Payload } from "./schema.ts";
import { observeWebVitals } from "./vitals.ts";
import { createWatcher, type WatchedWindow } from "./watch.ts";

export const ENDPOINT = "/api/v1/telemetry/events";

const storage: Storage = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
  remove: (k) => { try { localStorage.removeItem(k); } catch { /* storage blocked */ } },
};

/** The browser's own fetch, not the app's API client: it must not refresh sessions, be timed, or report its own failures. */
export async function sendPayload(payload: Payload, { beacon }: { beacon: boolean }): Promise<Outcome> {
  const body = JSON.stringify(payload);
  if (beacon && typeof navigator.sendBeacon === "function") {
    return navigator.sendBeacon(ENDPOINT, new Blob([body], { type: "application/json" })) ? "ok" : "retry";
  }
  try {
    const response = await fetch(ENDPOINT, { method: "POST", body, headers: { "Content-Type": "application/json" }, credentials: "include", keepalive: body.length < 60_000 });
    if (response.ok) return "ok";
    // 429 and server errors are worth another try later; any other refusal means the server does not want these, so stop.
    return response.status === 429 || response.status >= 500 ? "retry" : "stop";
  } catch { return "retry"; }
}

let route = "/";
const hooks: Hooks = {
  onHide(cb) {
    const visible = () => { if (document.visibilityState === "hidden") cb(); };
    document.addEventListener("visibilitychange", visible); addEventListener("pagehide", cb);
    return () => { document.removeEventListener("visibilitychange", visible); removeEventListener("pagehide", cb); };
  },
  onError(cb) {
    const onError = (e: ErrorEvent) => cb({ source: "js", error: e.error ?? e.message });
    const onRejection = (e: PromiseRejectionEvent) => cb({ source: "promise", error: e.reason });
    addEventListener("error", onError); addEventListener("unhandledrejection", onRejection);
    return () => { removeEventListener("error", onError); removeEventListener("unhandledrejection", onRejection); };
  },
  observeVitals: observeWebVitals,
  observeApi,
};

function context(): Context {
  const ctx: Context = { screen: screenClass(innerWidth) };
  try { ctx.language = navigator.language?.slice(0, 16); } catch { /* ignore */ }
  const ref = referrerHostOf(document.referrer, location.hostname); if (ref) ctx.referrerHost = ref;
  const utm = utmFrom(location.search); if (utm) ctx.utm = utm;
  return ctx;
}

export const telemetry = createTelemetry({
  now: () => Date.now(), rand: Math.random, storage, signals: () => readSignals(navigator as never, window as never), context, route: () => route, transport: sendPayload, hooks, apiTemplate,
});

/** Begins after the first paint and an idle moment, so it never competes with rendering. Returns a function that stops it. */
export function startTelemetry(): () => void {
  let cancelled = false;
  const begin = () => { if (!cancelled) telemetry.start(); };
  const raf = requestAnimationFrame(() => requestAnimationFrame(() => (typeof requestIdleCallback === "function" ? requestIdleCallback(begin, { timeout: 3000 }) : setTimeout(begin, 1500))));
  return () => { cancelled = true; cancelAnimationFrame(raf); telemetry.stop(); };
}

const watcher = createWatcher();
/** Reports what the desktop did: apps opened and closed, and pages viewed. Cheap and a no-op while measuring is off. */
export function observeWindows(windows: ReadonlyArray<WatchedWindow>, frontPath?: string) {
  try {
    if (frontPath) route = routeTemplate(frontPath);
    const events = watcher(windows, Date.now());
    if (telemetry.mode() === "off") return;
    for (const e of events) {
      if (e.type === "page_view") telemetry.track.pageView(e.route);
      else if (e.type === "app_open") telemetry.track.appOpen(e.app);
      else if (e.type === "app_close") telemetry.track.appClose(e.app, e.durationMs);
    }
  } catch { /* measuring must never break the desktop */ }
}

/** A product event from the approved list. Anything else is ignored. */
export const trackFeature = (name: string) => { try { telemetry.track.feature(name); } catch { /* ignore */ } };
