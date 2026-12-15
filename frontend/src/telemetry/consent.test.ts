import { describe, expect, it } from "vitest";
import { describeMode, modeOf, parseConsent, readSignals, DEFAULT_CHOICE } from "./consent.ts";
import { loadVisitor, randomId, SESSION_IDLE_MS, touchSession, VISITOR_TTL_MS } from "./visitor.ts";
import { backoffMs, capQueue, takeBatch } from "./queue.ts";
import { LIMITS, type TelemetryEvent } from "./schema.ts";

describe("consent", () => {
  it("measures by default, with a notice not yet seen", () => { expect(parseConsent(null)).toEqual({ choice: DEFAULT_CHOICE, noticeSeen: false }); expect(DEFAULT_CHOICE).toBe("on"); });
  it("keeps a valid stored choice and ignores junk", () => {
    expect(parseConsent('{"choice":"off","noticeSeen":true}')).toEqual({ choice: "off", noticeSeen: true });
    expect(parseConsent('{"choice":"maybe","noticeSeen":"yes"}')).toEqual({ choice: "on", noticeSeen: false }); expect(parseConsent("{bad")).toEqual({ choice: "on", noticeSeen: false });
  });
  it("the person's choice always wins over everything else", () => { for (const s of [{ dnt: false, gpc: false }, { dnt: true, gpc: true }]) expect(modeOf({ choice: "off", noticeSeen: true }, s)).toBe("off"); });
  it("Do Not Track and Global Privacy Control narrow it to anonymous page counts", () => {
    const on = { choice: "on" as const, noticeSeen: true };
    expect(modeOf(on, { dnt: false, gpc: false })).toBe("full"); expect(modeOf(on, { dnt: true, gpc: false })).toBe("anonymous"); expect(modeOf(on, { dnt: false, gpc: true })).toBe("anonymous");
  });
  it("reads the browser signals", () => {
    expect(readSignals({ doNotTrack: "1" })).toEqual({ dnt: true, gpc: false }); expect(readSignals({ doNotTrack: "yes" }).dnt).toBe(true); expect(readSignals({ doNotTrack: "0" }).dnt).toBe(false);
    expect(readSignals({ globalPrivacyControl: true }).gpc).toBe(true); expect(readSignals({ doNotTrack: null }, { doNotTrack: "1" }).dnt).toBe(true); expect(readSignals(undefined)).toEqual({ dnt: false, gpc: false });
  });
  it("says in words what each mode does", () => { expect(describeMode("off", { dnt: false, gpc: false })).toContain("Nothing is sent"); expect(describeMode("anonymous", { dnt: true, gpc: true })).toContain("Do Not Track and Global Privacy Control"); });
});

describe("anonymous ids", () => {
  const rand = (() => { let n = 0.1; return () => (n = (n * 7.3) % 1); })();
  it("makes a 32-character random id", () => expect(randomId(rand)).toMatch(/^[0-9a-f]{32}$/));
  it("keeps the visitor for 13 months, then replaces it", () => {
    const v = loadVisitor(null, 1_000, rand); expect(loadVisitor(JSON.stringify(v), 1_000 + VISITOR_TTL_MS - 1, rand)).toEqual(v);
    const fresh = loadVisitor(JSON.stringify(v), 1_000 + VISITOR_TTL_MS + 1, rand); expect(fresh.id).not.toBe(v.id); expect(fresh.createdAt).toBe(1_000 + VISITOR_TTL_MS + 1);
  });
  it("replaces anything that is not a valid stored id", () => { for (const raw of ["junk", '{"id":"short","createdAt":1}', '{"id":"' + "a".repeat(32) + '","createdAt":"x"}', '{"id":"' + "a".repeat(32) + '","createdAt":99999999999999}']) expect(loadVisitor(raw, 1_000, rand).id).toMatch(/^[0-9a-f]{32}$/); });
  it("keeps a session while active and starts a new one after 30 idle minutes", () => {
    const s = touchSession(null, 0, rand); const again = touchSession(JSON.stringify(s), SESSION_IDLE_MS - 1, rand); expect(again.id).toBe(s.id); expect(again.lastSeen).toBe(SESSION_IDLE_MS - 1);
    expect(touchSession(JSON.stringify(again), again.lastSeen + SESSION_IDLE_MS + 1, rand).id).not.toBe(s.id);
  });
});

describe("batching", () => {
  const ev = (n: number, pad = 0): TelemetryEvent => ({ type: "page_view", ts: n, route: "/" + "x".repeat(pad) });
  it("takes at most 20 events at a time, oldest first", () => {
    const q = Array.from({ length: 45 }, (_, i) => ev(i)); const b = takeBatch(q); expect(b).toHaveLength(LIMITS.batchEvents); expect(b[0]!.ts).toBe(0); expect(q).toHaveLength(25);
  });
  it("keeps a batch within 8 KB including the envelope", () => {
    const q = Array.from({ length: 20 }, (_, i) => ev(i, 600)); const b = takeBatch(q); expect(b.length).toBeLessThan(20);
    expect(JSON.stringify({ visitorId: "a".repeat(32), sessionId: "b".repeat(32), context: { screen: "desktop", language: "en-GB", referrerHost: "a.example.com" }, events: b }).length).toBeLessThanOrEqual(LIMITS.batchBytes);
  });
  it("drops one event that is too big on its own", () => { const q = [ev(1, 9000), ev(2)]; expect(takeBatch(q).map((e) => e.ts)).toEqual([2]); });
  it("backs off 10 s, 20 s, 40 s… to 5 minutes", () => { expect([1, 2, 3, 4].map(backoffMs)).toEqual([10_000, 20_000, 40_000, 80_000]); expect(backoffMs(20)).toBe(300_000); });
  it("keeps only the newest when over the cap", () => { const q = Array.from({ length: 130 }, (_, i) => ev(i)); capQueue(q); expect(q).toHaveLength(LIMITS.queueCap); expect(q[0]!.ts).toBe(30); });
});
