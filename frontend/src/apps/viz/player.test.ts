import { describe, expect, it } from "vitest";
import { clampStep, intervalFor, reduce } from "./player.ts";

describe("player", () => {
  it("steps forward and back inside the bounds", () => {
    expect(reduce({ index: 0, playing: false }, { type: "prev" }, 5).index).toBe(0);
    expect(reduce({ index: 4, playing: false }, { type: "next" }, 5).index).toBe(4);
    expect(reduce({ index: 2, playing: true }, { type: "next" }, 5)).toEqual({ index: 3, playing: false }); // a manual step pauses
    expect(reduce({ index: 3, playing: false }, { type: "first" }, 5).index).toBe(0);
    expect(reduce({ index: 0, playing: false }, { type: "last" }, 5).index).toBe(4);
  });
  it("plays from the start when asked to play at the end, and stops there when it arrives", () => {
    expect(reduce({ index: 4, playing: false }, { type: "play" }, 5)).toEqual({ index: 0, playing: true });
    expect(reduce({ index: 2, playing: true }, { type: "tick" }, 5)).toEqual({ index: 3, playing: true });
    expect(reduce({ index: 3, playing: true }, { type: "tick" }, 5)).toEqual({ index: 4, playing: false });
    expect(reduce({ index: 1, playing: false }, { type: "toggle" }, 5).playing).toBe(true);
    expect(reduce({ index: 1, playing: true }, { type: "toggle" }, 5).playing).toBe(false);
  });
  it("never plays a single-step run, and clamps seeks", () => {
    expect(reduce({ index: 0, playing: false }, { type: "play" }, 1).playing).toBe(false);
    expect(reduce({ index: 0, playing: false }, { type: "seek", to: 99 }, 5).index).toBe(4);
    expect(clampStep(-3, 5)).toBe(0);
    expect(clampStep(NaN, 5)).toBe(0);
    expect(clampStep(2, 0)).toBe(0);
  });
  it("faster speeds mean shorter delays", () => { expect(intervalFor(0.5)).toBeGreaterThan(intervalFor(1)); expect(intervalFor(4)).toBeLessThan(intervalFor(2)); });
});
