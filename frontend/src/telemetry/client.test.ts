import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTelemetry, type Deps, type Hooks, type Outcome } from "./client.ts";
import { CONSENT_KEY } from "./consent.ts";
import type { Payload } from "./schema.ts";
import { createWatcher } from "./watch.ts";
import { inpValue, layoutShiftScore } from "./vitals.ts";

function setup(opts: { stored?: object; signals?: { dnt: boolean; gpc: boolean }; outcome?: () => Outcome | Promise<Outcome>; rand?: () => number } = {}) {
  const store = new Map<string, string>();
  if (opts.stored) store.set(CONSENT_KEY, JSON.stringify(opts.stored));
  const sent: Array<{ payload: Payload; beacon: boolean }> = [];
  const attached = { hide: 0, error: 0, vitals: 0, api: 0 };
  const handlers: { hide?: () => void; error?: (e: { source: "js" | "promise" | "api"; error: unknown }) => void; api?: (c: { path: string; method: string; status: number; durationMs: number }) => void; vital?: (m: never, v: number) => void } = {};
  const hooks: Hooks = {
    onHide: (cb) => { attached.hide++; handlers.hide = cb; return () => { attached.hide--; }; },
    onError: (cb) => { attached.error++; handlers.error = cb; return () => { attached.error--; }; },
    observeVitals: (cb) => { attached.vitals++; handlers.vital = cb as never; return () => { attached.vitals--; }; },
    observeApi: (cb) => { attached.api++; handlers.api = cb; return () => { attached.api--; }; },
  };
  let t = 1_000_000;
  const deps: Deps = {
    now: () => (t += 10), rand: opts.rand ?? (() => 0), signals: () => opts.signals ?? { dnt: false, gpc: false }, context: () => ({ screen: "desktop", language: "en" }), route: () => "/studio/:slug", hooks,
    storage: { get: (k) => store.get(k) ?? null, set: (k, v) => void store.set(k, v), remove: (k) => void store.delete(k) },
    transport: async (payload, o) => { sent.push({ payload, beacon: o.beacon }); return opts.outcome ? opts.outcome() : "ok"; },
    apiTemplate: (p) => p.replace(/\/[^/]*$/, "/:slug"),
  };
  return { tel: createTelemetry(deps), sent, attached, handlers, store };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("opted out", () => {
  it("sends nothing, queues nothing and attaches nothing, whatever happens", async () => {
    const { tel, sent, attached, handlers } = setup({ stored: { choice: "off", noticeSeen: true } });
    tel.start(); tel.track.pageView("/"); tel.track.appOpen("studio"); tel.track.feature("interview_started"); await tel.flush(); await vi.advanceTimersByTimeAsync(120_000);
    expect(tel.mode()).toBe("off"); expect(sent).toHaveLength(0); expect(tel.pending()).toBe(0); expect(attached).toEqual({ hide: 0, error: 0, vitals: 0, api: 0 }); expect(handlers.hide).toBeUndefined();
  });
  it("turning it off mid-visit discards the queue at once and never sends it", async () => {
    const { tel, sent, attached } = setup();
    tel.start(); tel.track.pageView("/"); tel.track.appOpen("studio"); expect(tel.pending()).toBe(2);
    tel.setChoice("off"); expect(tel.pending()).toBe(0); expect(attached).toEqual({ hide: 0, error: 0, vitals: 0, api: 0 });
    await vi.advanceTimersByTimeAsync(60_000); await tel.flush(); tel.track.pageView("/x"); await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(0); expect(tel.consent()).toMatchObject({ choice: "off", noticeSeen: true });
  });
  it("remembers the choice and turning it back on resumes", async () => {
    const a = setup(); a.tel.setChoice("off"); const saved = JSON.parse(a.store.get(CONSENT_KEY)!); expect(saved.choice).toBe("off");
    const b = setup({ stored: saved }); b.tel.start(); b.tel.track.pageView("/"); expect(b.tel.pending()).toBe(0);
    b.tel.setChoice("on"); b.tel.track.pageView("/"); expect(b.tel.pending()).toBe(1); await vi.advanceTimersByTimeAsync(10_000); expect(b.sent).toHaveLength(1);
  });
});

describe("batching and sending", () => {
  it("does nothing before start", async () => { const { tel, sent } = setup(); tel.track.pageView("/"); await vi.advanceTimersByTimeAsync(60_000); expect(sent).toHaveLength(0); expect(tel.pending()).toBe(0); });
  it("sends everything in one batch after 10 seconds, with ids and context", async () => {
    const { tel, sent } = setup(); tel.start(); tel.track.pageView("/"); tel.track.appOpen("studio"); await vi.advanceTimersByTimeAsync(9_000); expect(sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_500); expect(sent).toHaveLength(1);
    const p = sent[0]!.payload; expect(p.events.map((e) => e.type)).toEqual(["page_view", "app_open"]); expect(p.visitorId).toMatch(/^[0-9a-f]{32}$/); expect(p.sessionId).toMatch(/^[0-9a-f]{32}$/); expect(p.context.screen).toBe("desktop"); expect(sent[0]!.beacon).toBe(false);
  });
  it("sends at once when 20 events are waiting, and splits a larger backlog", async () => {
    const { tel, sent } = setup(); tel.start(); for (let i = 0; i < 45; i++) tel.track.pageView("/p"); await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(20_000); expect(sent.map((s) => s.payload.events.length)).toEqual([20, 20, 5]);
  });
  it("keeps the same visitor and session across batches", async () => {
    const { tel, sent } = setup(); tel.start(); tel.track.pageView("/"); await vi.advanceTimersByTimeAsync(10_500); tel.track.pageView("/b"); await vi.advanceTimersByTimeAsync(10_500);
    expect(sent).toHaveLength(2); expect(sent[1]!.payload.visitorId).toBe(sent[0]!.payload.visitorId); expect(sent[1]!.payload.sessionId).toBe(sent[0]!.payload.sessionId);
  });
  it("flushes with a beacon when the page is hidden", async () => {
    const { tel, sent, handlers } = setup(); tel.start(); tel.track.pageView("/"); handlers.hide!(); await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(1); expect(sent[0]!.beacon).toBe(true);
  });
  it("accepts only approved feature names", async () => {
    const { tel } = setup(); tel.start(); tel.track.feature("interview_started"); tel.track.feature("typed_search_text"); tel.track.feature("voice_finished"); expect(tel.pending()).toBe(2);
  });
  it("forgetting the anonymous id makes a new one next time", async () => {
    const { tel, sent } = setup(); tel.start(); tel.track.pageView("/"); await vi.advanceTimersByTimeAsync(10_500); tel.resetIdentity(); tel.track.pageView("/"); await vi.advanceTimersByTimeAsync(10_500);
    expect(sent[1]!.payload.visitorId).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe("failures never break anything", () => {
  it("a throwing transport is retried later with backoff and never throws", async () => {
    let fail = true; const { tel, sent } = setup({ outcome: () => { if (fail) throw new Error("network down"); return "ok"; } });
    tel.start(); tel.track.pageView("/"); await vi.advanceTimersByTimeAsync(10_500); expect(tel.pending()).toBe(1);
    await vi.advanceTimersByTimeAsync(5_000); expect(sent).toHaveLength(1);
    fail = false; await vi.advanceTimersByTimeAsync(10_000); expect(sent.length).toBeGreaterThan(1); expect(tel.pending()).toBe(0);
  });
  it("a server refusal (404) stops everything for this page load, and nothing more is sent", async () => {
    const { tel, sent, attached } = setup({ outcome: () => "stop" });
    tel.start(); tel.track.pageView("/"); await vi.advanceTimersByTimeAsync(10_500); expect(sent).toHaveLength(1); expect(tel.isStopped()).toBe(true); expect(attached.error).toBe(0);
    tel.track.pageView("/b"); tel.start(); await vi.advanceTimersByTimeAsync(120_000); expect(sent).toHaveLength(1); expect(tel.pending()).toBe(0);
  });
  it("a broken storage or signals never throws", () => {
    const { tel } = setup(); expect(() => { tel.start(); tel.setChoice("on"); tel.track.pageView("/"); tel.track.appClose("x", -5); }).not.toThrow();
  });
  it("does not retry forever: the queue is capped during a long outage", async () => {
    const { tel } = setup({ outcome: () => "retry" }); tel.start(); for (let i = 0; i < 500; i++) tel.track.pageView("/"); await vi.advanceTimersByTimeAsync(600_000); expect(tel.pending()).toBeLessThanOrEqual(100);
  });
});

describe("Do Not Track and Global Privacy Control", () => {
  it.each([{ dnt: true, gpc: false }, { dnt: false, gpc: true }])("sends only anonymous page views, with no ids and no extra listeners: %j", async (signals) => {
    const { tel, sent, attached } = setup({ signals }); tel.start(); expect(tel.mode()).toBe("anonymous");
    tel.track.pageView("/studio/:slug"); tel.track.appOpen("studio"); tel.track.feature("interview_started"); tel.track.appClose("studio", 5000);
    expect(attached).toEqual({ hide: 1, error: 0, vitals: 0, api: 0 }); await vi.advanceTimersByTimeAsync(10_500);
    expect(sent).toHaveLength(1); const p = sent[0]!.payload; expect(p.events.map((e) => e.type)).toEqual(["page_view"]); expect(p.visitorId).toBeUndefined(); expect(p.sessionId).toBeUndefined(); expect(p.context).toEqual({ screen: "desktop" });
  });
  it("the person's own off still wins", async () => { const { tel, sent } = setup({ signals: { dnt: true, gpc: true }, stored: { choice: "off", noticeSeen: true } }); tel.start(); tel.track.pageView("/"); await vi.advanceTimersByTimeAsync(60_000); expect(sent).toHaveLength(0); });
});

describe("errors, API timings and vitals", () => {
  it("reports an error with a cleaned message and no raw input, once per bug", async () => {
    const { tel, sent, handlers } = setup(); tel.start(); const err = Object.assign(new Error("Cannot read x for jane@example.com 1234567890"), { stack: "Error\n at f (https://a.test/x.js:1:2)" });
    handlers.error!({ source: "js", error: err }); handlers.error!({ source: "js", error: err }); await vi.advanceTimersByTimeAsync(10_500);
    const events = sent[0]!.payload.events; expect(events).toHaveLength(1); const e = events[0] as { message: string; route: string; hash: string }; expect(e.message).not.toMatch(/jane|1234567890/); expect(e.route).toBe("/studio/:slug"); expect(e.hash).toMatch(/^[0-9a-f]{8}$/);
  });
  it("caps errors per session at ten", async () => { const { tel, sent, handlers } = setup(); tel.start(); for (let i = 0; i < 30; i++) handlers.error!({ source: "js", error: new Error("distinct " + "z".repeat(i)) }); await vi.advanceTimersByTimeAsync(10_500); expect(sent.flatMap((s) => s.payload.events)).toHaveLength(10); });
  it("turns failed API calls into errors with a templated route and never the body", async () => {
    const { tel, sent, handlers } = setup({ rand: () => 0.99 }); tel.start(); handlers.api!({ path: "/questions/two-sum", method: "GET", status: 500, durationMs: 12 }); handlers.api!({ path: "/questions/two-sum", method: "GET", status: 200, durationMs: 12 });
    await vi.advanceTimersByTimeAsync(10_500); const ev = sent[0]!.payload.events; expect(ev).toHaveLength(1); expect(JSON.stringify(ev)).not.toContain("two-sum"); expect(ev[0]).toMatchObject({ type: "error", source: "api" });
  });
  it("samples API timings", async () => {
    const hit = setup({ rand: () => 0 }); hit.tel.start(); hit.handlers.api!({ path: "/a/b", method: "GET", status: 200, durationMs: 33.4 }); await vi.advanceTimersByTimeAsync(10_500); expect(hit.sent[0]!.payload.events[0]).toMatchObject({ type: "api_timing", route: "/a/:slug", durationMs: 33 });
    const miss = setup({ rand: () => 0.99 }); miss.tel.start(); miss.handlers.api!({ path: "/a/b", method: "GET", status: 200, durationMs: 33 }); expect(miss.tel.pending()).toBe(0);
  });
  it("observes vitals only for the sampled share of loads", () => { expect(setup({ rand: () => 0.1 }).attached.vitals).toBe(0); const s = setup({ rand: () => 0.1 }); s.tel.start(); expect(s.attached.vitals).toBe(1); const n = setup({ rand: () => 0.9 }); n.tel.start(); expect(n.attached.vitals).toBe(0); });
});

describe("window watcher", () => {
  it("reports opens, page views, in-app navigation and closes with the time open", () => {
    const watch = createWatcher(); const w = (id: string, path: string) => ({ id, appId: "studio", path });
    expect(watch([w("1", "/studio/two-sum")], 1000)).toEqual([{ type: "app_open", app: "studio" }, { type: "page_view", route: "/studio/:slug" }]);
    expect(watch([w("1", "/studio/two-sum")], 2000)).toEqual([]);
    expect(watch([w("1", "/studio/three-sum")], 3000)).toEqual([{ type: "page_view", route: "/studio/:slug" }]);
    expect(watch([], 6000)).toEqual([{ type: "app_close", app: "studio", durationMs: 5000 }]); expect(watch([], 7000)).toEqual([]);
  });
});

describe("vitals maths", () => {
  it("ignores layout shifts that follow input", () => expect(layoutShiftScore([{ value: 0.1 }, { value: 0.5, hadRecentInput: true }, { value: 0.05 }])).toBeCloseTo(0.15));
  it("takes the slowest interaction, skipping one more per 50", () => { expect(inpValue([])).toBeUndefined(); expect(inpValue([120, 40, 80])).toBe(120); expect(inpValue([...Array.from({ length: 50 }, () => 100), 900])).toBe(100); });
});
