import { describe, expect, it } from "vitest";
import { clipFor, funnel, genieFrames } from "./genie.ts";

describe("genie funnel", () => {
  it("starts as the whole window and ends as a thin sliver at the icon", () => {
    const start = funnel(0, 0.8);
    expect(start.every((r) => r.left === 0 && r.right === 1)).toBe(true);
    const end = funnel(1, 0.8);
    for (const r of end) { expect(r.right - r.left).toBeLessThan(0.06); expect(Math.abs((r.left + r.right) / 2 - 0.8)).toBeLessThan(0.001); }
  });
  it("pulls the bottom in before the top", () => {
    const mid = funnel(0.5, 0.8);
    const width = (i: number) => mid[i]!.right - mid[i]!.left;
    expect(width(mid.length - 1)).toBeLessThan(width(0));
  });
  it("never leaves a row wider than the window or inside out", () => {
    for (let p = 0; p <= 1; p += 0.05) for (const r of funnel(p, 0.3)) { expect(r.left).toBeGreaterThanOrEqual(0); expect(r.right).toBeLessThanOrEqual(1); expect(r.right).toBeGreaterThanOrEqual(r.left); }
  });
});

describe("genie frames", () => {
  const frames = genieFrames(800, 600, 400, 700);
  it("runs from untouched to shrunk, with matching point counts so the browser can blend them", () => {
    expect(frames[0]!.transform).toBe("translate(0.0px, 0.0px) scale(1.0000)");
    expect(frames.at(-1)!.transform).toContain("scale(0.0500)");
    expect(new Set(frames.map((f) => f.clipPath.split(",").length)).size).toBe(1);
    expect(frames[0]!.offset).toBe(0); expect(frames.at(-1)!.offset).toBe(1);
  });
  it("leaves the shadow margin on the first frame", () => { expect(clipFor(0, 0.5)).toContain("60.0px"); });
});
