import { type Consent, type Mode, type Signals, modeOf, parseConsent, CONSENT_KEY } from "./consent.ts";
import { backoffMs, capQueue, takeBatch } from "./queue.ts";
import { cleanMessage, fingerprint, isFeature, LIMITS, stackKey, type Context, type ErrorSource, type EventInput, type Feature, type Payload, type TelemetryEvent, type VitalMetric } from "./schema.ts";
import { loadVisitor, SESSION_KEY, touchSession, VISITOR_KEY } from "./visitor.ts";

export type Outcome = "ok" | "retry" | "stop";
export type Storage = { get(key: string): string | null; set(key: string, value: string): void; remove(key: string): void };
export type Hooks = {
  /** The page is being hidden or closed: last chance to send. */
  onHide(cb: () => void): () => void;
  onError(cb: (e: { source: ErrorSource; error: unknown }) => void): () => void;
  observeVitals(cb: (metric: VitalMetric, value: number) => void): () => void;
  observeApi(cb: (call: { path: string; method: string; status: number; durationMs: number }) => void): () => void;
};
export type Deps = {
  now(): number; rand(): number; storage: Storage; signals(): Signals; context(): Context; route(): string;
  transport(payload: Payload, opts: { beacon: boolean }): Promise<Outcome>;
  hooks: Hooks;
  /** Maps an API path to a template. */
  apiTemplate(path: string): string;
};

/**
 * Measures the site without getting in its way. Every public method is safe to call at any time and never throws; when the mode is "off"
 * nothing is queued, no listeners are attached and nothing is sent. The browser wiring lives in index.ts, so this can be tested without a browser.
 */
export function createTelemetry(deps: Deps) {
  let consent: Consent = parseConsent(deps.storage.get(CONSENT_KEY));
  let queue: TelemetryEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let stopped = false; // the server said it does not want these: stop for this page load
  let flushing = false;
  let unhook: Array<() => void> = [];
  let errorsSent = 0;
  const seenErrors = new Map<string, number>();
  const listeners = new Set<() => void>();
  let started = false;

  const safe = <T,>(work: () => T): T | undefined => { try { return work(); } catch { return undefined; } };
  const mode = (): Mode => safe(() => modeOf(consent, deps.signals())) ?? "off";
  const save = () => safe(() => deps.storage.set(CONSENT_KEY, JSON.stringify(consent)));
  const notify = () => listeners.forEach((l) => safe(l));
  const active = () => started && !stopped && mode() !== "off";

  function emit(input: EventInput) {
    if (!active()) return;
    if (mode() === "anonymous" && input.type !== "page_view") return;
    safe(() => {
      queue.push({ ...input, ts: deps.now() } as TelemetryEvent);
      capQueue(queue);
      if (queue.length >= LIMITS.batchEvents) void flush(false);
      else schedule(LIMITS.flushMs);
    });
  }

  function schedule(ms: number) { if (timer === undefined) timer = setTimeout(() => { timer = undefined; void flush(false); }, ms); }

  function payload(events: TelemetryEvent[]): Payload {
    const context = deps.context();
    if (mode() === "anonymous") return { context: { screen: context.screen }, events };
    const now = deps.now();
    const visitor = loadVisitor(deps.storage.get(VISITOR_KEY), now, deps.rand);
    deps.storage.set(VISITOR_KEY, JSON.stringify(visitor));
    const session = touchSession(deps.storage.get(SESSION_KEY), now, deps.rand);
    deps.storage.set(SESSION_KEY, JSON.stringify(session));
    return { visitorId: visitor.id, sessionId: session.id, context, events };
  }

  async function flush(beacon: boolean) {
    if (!active() || flushing || queue.length === 0) return;
    flushing = true;
    try {
      while (queue.length && active()) {
        const batch = takeBatch(queue);
        if (batch.length === 0) break;
        let outcome: Outcome = "retry";
        try { outcome = await deps.transport(payload(batch), { beacon }); } catch { outcome = "retry"; }
        if (outcome === "ok") { failures = 0; continue; }
        if (outcome === "stop") { shutdown(true); return; }
        failures++;
        queue.unshift(...batch); capQueue(queue);
        schedule(backoffMs(failures));
        return;
      }
    } finally { flushing = false; }
    if (queue.length && timer === undefined && active()) schedule(LIMITS.flushMs);
  }

  function shutdown(permanent = false) {
    if (permanent) stopped = true;
    clearTimeout(timer); timer = undefined;
    queue = [];
    unhook.forEach((u) => safe(u)); unhook = [];
    started = false;
  }

  function attach() {
    unhook.push(deps.hooks.onHide(() => { void flush(true); }));
    if (mode() !== "full") return;
    unhook.push(deps.hooks.onError(({ source, error }) => {
      const err = error as { message?: unknown; stack?: unknown } | undefined;
      const message = cleanMessage(err?.message ?? error);
      const hash = fingerprint(source, message, stackKey(err?.stack));
      const now = deps.now();
      if (errorsSent >= LIMITS.errorsPerSession || now - (seenErrors.get(hash) ?? -Infinity) < 60_000) return;
      seenErrors.set(hash, now); errorsSent++;
      emit({ type: "error", route: deps.route(), source, message, hash });
    }));
    if (deps.rand() < LIMITS.vitalSample) unhook.push(deps.hooks.observeVitals((metric, value) => emit({ type: "vital", route: deps.route(), metric, value: Math.round(value * 1000) / 1000 })));
    unhook.push(deps.hooks.observeApi(({ path, method, status, durationMs }) => {
      const route = deps.apiTemplate(path);
      if (status === 0 || status >= 500) {
        if (errorsSent < LIMITS.errorsPerSession) { errorsSent++; emit({ type: "error", route: deps.route(), source: "api", message: `${method} ${route} ${status === 0 ? "network error" : status}`, hash: fingerprint("api", method, route, String(status)) }); }
      }
      if (deps.rand() < LIMITS.apiSample) emit({ type: "api_timing", route, method, status, durationMs: Math.round(durationMs) });
    }));
  }

  return {
    /** Begins measuring if the mode allows it. Calling it again does nothing. */
    start() { safe(() => { if (started || stopped || mode() === "off") return; started = true; attach(); }); },
    /** Stops at once. Anything still queued is discarded, not sent. */
    stop() { safe(() => shutdown(false)); },
    mode,
    consent: () => consent,
    /** The person's choice. Turning off discards the queue and detaches everything before this returns. */
    setChoice(choice: "on" | "off") {
      safe(() => {
        consent = { ...consent, choice, noticeSeen: true }; save();
        if (choice === "off") shutdown(false); else { stopped = false; this.start(); }
        notify();
      });
    },
    acknowledgeNotice() { safe(() => { consent = { ...consent, noticeSeen: true }; save(); notify(); }); },
    /** Forgets the anonymous visitor and session ids. A new pair is made when next needed. */
    resetIdentity() { safe(() => { deps.storage.remove(VISITOR_KEY); deps.storage.remove(SESSION_KEY); }); },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    track: {
      pageView: (route: string) => emit({ type: "page_view", route }),
      appOpen: (app: string) => emit({ type: "app_open", app }),
      appClose: (app: string, durationMs: number) => emit({ type: "app_close", app, durationMs: Math.max(0, Math.round(durationMs)) }),
      /** Only names on the approved list are accepted. */
      feature: (name: string) => { if (isFeature(name)) emit({ type: "feature", name: name as Feature }); },
    },
    flush: () => safe(() => flush(false)),
    /** For tests and the Privacy screen. */
    pending: () => queue.length,
    isStopped: () => stopped,
  };
}
export type Telemetry = ReturnType<typeof createTelemetry>;
