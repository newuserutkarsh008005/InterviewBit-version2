import { describe, expect, it } from "vitest";
import { compareWindows, duration, mergeMap, percent, radarAxes, radarPath, tone } from "./skills.ts";
import type { Signal } from "../services/intelligence.ts";

const sig = (key: string, value: number | null, status: Signal["status"] = "measured", unit: string | null = "ratio"): Signal => ({ key, label: key, status, value, unit, n: value === null ? 0 : 5, confidence: 0.6, definition: "d" });

describe("skill radar", () => {
  it("draws only measured ratio signals and never plots a missing one as zero", () => {
    const axes = radarAxes([sig("a", 1), sig("b", null, "insufficient"), sig("c", 0.5), sig("d", 12, "measured", "seconds"), sig("e", 0.25)]);
    expect(axes.map((a) => a.key)).toEqual(["a", "b", "c", "e"]); // seconds are not ratios
    expect(axes[1]!.point).toBeNull();
    expect(axes[0]!.point).toEqual([100, 20]); // full value, straight up
    const path = radarPath(axes);
    expect(path.startsWith("M100 20")).toBe(true);
    expect(path.endsWith("Z")).toBe(true);
    expect(path.match(/[ML]/g)).toHaveLength(3);
  });
  it("does not close a shape from fewer than three points", () => {
    expect(radarPath(radarAxes([sig("a", 1), sig("b", 0.5)]))).not.toContain("Z");
    expect(radarPath(radarAxes([sig("a", null, "insufficient")]))).toBe("");
  });
  it("clamps out-of-range values", () => { expect(radarAxes([sig("a", 7)])[0]!.value).toBe(1); });
});

describe("skill map", () => {
  const tree = [{ slug: "arrays", name: "Arrays", count: 9, subtopics: [], patterns: [{ slug: "two-pointers", name: "Two pointers", count: 3 }] }, { slug: "dp", name: "DP", count: 4, subtopics: [], patterns: [] }];
  it("joins mastery by slug and leaves untouched topics unmeasured", () => {
    const tiles = mergeMap(tree, [{ slug: "arrays", attempted: 4, solved: 3, mastery: 75, confidence: 0.57 }], [{ slug: "two-pointers", attempted: 2, solved: 0, mastery: 0, confidence: 0.4 }]);
    expect(tiles[0]).toMatchObject({ mastery: 75, solved: 3 });
    expect(tiles[0]!.patterns[0]).toMatchObject({ mastery: 0, attempted: 2 }); // attempted and failed is a real zero
    expect(tiles[1]).toMatchObject({ mastery: null, attempted: 0 }); // never attempted is not a zero
  });
  it("classifies with the server's thresholds", () => {
    expect([tone(null), tone(59), tone(60), tone(79), tone(80)]).toEqual(["none", "weak", "mid", "mid", "strong"]);
  });
});

describe("trends", () => {
  const w = (n: number, a: number) => ({ weekStarting: "2026-01-01", submissions: n, accepted: a, accuracy: n ? a / n : null });
  it("compares the latest weeks with the ones before using summed counts", () => {
    const r = compareWindows([w(10, 2), w(10, 4), w(10, 6), w(10, 8)], 2);
    expect(r.before).toMatchObject({ submissions: 20, accepted: 6 });
    expect(r.recent).toMatchObject({ submissions: 20, accepted: 14 });
    expect(r.change).toBeCloseTo(0.4);
  });
  it("reports no change when a window has no submissions", () => {
    expect(compareWindows([w(0, 0), w(0, 0), w(5, 5)], 2).change).toBeNull();
    expect(compareWindows([], 4).recent.accuracy).toBeNull();
  });
  it("formats figures", () => {
    expect([percent(0.456), percent(null), duration(45), duration(600), duration(7200)]).toEqual([46, null, "45 s", "10 min", "2.0 h"]);
  });
});
