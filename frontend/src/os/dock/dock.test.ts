import { describe, expect, it } from "vitest";
import { magnify, moveItem, nearestIndex } from "../../ui/dockMath.ts";
import { DOCK_DEFAULTS, LEGACY_PINNED, parseDock, PINNED } from "./settings.ts";

const ids = ["a", "b", "c"];

describe("dock magnification", () => {
  const centres = [20, 70, 120, 170, 220];

  it("is largest under the pointer and leaves far icons alone", () => {
    const { scales } = magnify(centres, 20, 44, 0.5);
    expect(scales[0]).toBeCloseTo(1.5);
    expect(scales[1]!).toBeLessThan(scales[0]!);
    expect(scales[4]).toBe(1);
  });

  it("pushes neighbours apart evenly so icons never overlap", () => {
    const { scales, shifts, total } = magnify(centres, 120, 44, 0.5);
    expect(shifts[2]).toBeCloseTo(0);
    expect(shifts[0]).toBeCloseTo(-shifts[4]!);
    for (let i = 1; i < 5; i++) {
      const gap = centres[i]! + shifts[i]! - (44 * scales[i]!) / 2 - (centres[i - 1]! + shifts[i - 1]! + (44 * scales[i - 1]!) / 2);
      expect(gap).toBeCloseTo(6);
    }
    expect(total).toBeGreaterThan(0);
  });
});

describe("dock order", () => {
  it("moves an item and finds the nearest slot", () => {
    expect(moveItem(ids, 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(ids, 2, -5)).toEqual(["c", "a", "b"]);
    expect(nearestIndex([10, 60, 110], 90)).toBe(2);
  });

  it("drops unknown and duplicate ids, and appends new apps", () => {
    expect(parseDock(JSON.stringify({ order: ["c", "gone", "c"] }), ids).order).toEqual(["c", "a", "b"]);
  });

  it("falls back or clamps invalid settings", () => {
    expect(parseDock("{bad", ids)).toEqual({ ...DOCK_DEFAULTS, order: ids, pinned: [], offered: [] });
    expect(parseDock(JSON.stringify({ side: "top", size: 900, magnification: -1, autoHide: "yes" }), ids)).toEqual({ order: ids, pinned: [], offered: [], side: "bottom", size: 64, magnification: 0, autoHide: false });
  });
});

describe("default dock apps", () => {
  const apps = ["dashboard", "questions", "studio", "terminal", "interview", "voice", "reports", "leaderboard", "notebook"];

  it("pins Terminal by default", () => {
    expect(PINNED).toContain("terminal");
    expect(parseDock(null, apps).pinned).toEqual(PINNED);
  });
  it("offers a brand-new dock every default, so nothing is added to it later", () => {
    expect(parseDock(null, apps).offered).toEqual(PINNED);
  });
  it("adds Terminal, Voice Interview and Leaderboard once to a dock saved before they were defaults", () => {
    const old = JSON.stringify({ pinned: LEGACY_PINNED, size: 50 });
    const dock = parseDock(old, apps);
    expect(dock.pinned).toEqual([...LEGACY_PINNED, "terminal", "voice", "leaderboard"]);
    expect(dock.size).toBe(50);
  });
  it("respects what the person chose: an unpinned default stays unpinned, an extra pin stays", () => {
    const dock = parseDock(JSON.stringify({ pinned: ["studio", "notebook"] }), apps);
    expect(dock.pinned).toEqual(["studio", "notebook", "terminal", "voice", "leaderboard"]);
    expect(dock.pinned).not.toContain("dashboard");
  });
  it("does not bring Terminal back after it was unpinned", () => {
    const saved = parseDock(JSON.stringify({ pinned: LEGACY_PINNED }), apps);          // first load: Terminal added
    const unpinned = { ...saved, pinned: saved.pinned.filter((id) => id !== "terminal") }; // the person unpins it and the dock saves
    const reloaded = parseDock(JSON.stringify(unpinned), apps);
    expect(reloaded.pinned).not.toContain("terminal");
    expect(reloaded.pinned).toContain("voice");
  });
  it("does not duplicate an app the person already pinned", () => {
    expect(parseDock(JSON.stringify({ pinned: ["terminal", "studio"] }), apps).pinned.filter((id) => id === "terminal")).toHaveLength(1);
  });
  it("ignores an app that is not registered", () => {
    expect(parseDock(JSON.stringify({ pinned: LEGACY_PINNED }), ["dashboard", "questions", "studio", "interview", "reports"]).pinned).toEqual(LEGACY_PINNED);
  });
});
