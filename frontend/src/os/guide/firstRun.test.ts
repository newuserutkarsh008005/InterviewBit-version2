import { describe, expect, it } from "vitest";
import { markTourSeen, shouldAutoTour, SPOTS, tourSeen } from "./firstRun.ts";

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe("first-run tour", () => {
  it("shows once: unseen until marked", () => {
    const s = memory();
    expect(tourSeen(s)).toBe(false);
    markTourSeen(s);
    expect(tourSeen(s)).toBe(true);
  });
  it("only runs for first visits that have not seen it", () => {
    expect(shouldAutoTour(true, false)).toBe(true);
    expect(shouldAutoTour(true, true)).toBe(false);
    expect(shouldAutoTour(false, false)).toBe(false);
  });
  it("never nags when storage is blocked", () => {
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(tourSeen(blocked)).toBe(true);
    expect(() => markTourSeen(blocked)).not.toThrow();
  });
  it("has unique steps", () => expect(new Set(SPOTS.map((s) => s.id)).size).toBe(SPOTS.length));
});
