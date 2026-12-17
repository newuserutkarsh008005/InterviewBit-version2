import { describe, expect, it } from "vitest";
import { accuracy, answerText, bySection, choose, clock, paletteState, toSend } from "./logic.ts";

describe("learning mode helpers", () => {
  it("shows a countdown", () => expect([clock(0), clock(65), clock(3725), clock(-4)]).toEqual(["00:00", "01:05", "1:02:05", "00:00"]));
  it("picks one or many options", () => {
    expect(choose("SINGLE_CHOICE", [0], 2)).toEqual([2]);
    expect(choose("MULTI_CHOICE", [2], 0)).toEqual([0, 2]);
    expect(choose("MULTI_CHOICE", [0, 2], 0)).toEqual([2]);
  });
  it("treats an empty answer as none", () => {
    expect([toSend([]), toSend("  "), toSend("4")]).toEqual([null, null, "4"]);
    expect(paletteState({ response: null, marked: false })).toBe("open");
    expect(paletteState({ response: [1], marked: false })).toBe("answered");
    expect(paletteState({ response: [1], marked: true })).toBe("marked");
  });
  it("describes answers and groups topics", () => {
    expect(answerText("SINGLE_CHOICE", ["x", "y"], [1])).toBe("B. y");
    expect(answerText("NUMERIC", [], null)).toBe("Not answered");
    const row = { total: 1, attempted: 0, correct: 0 };
    expect(bySection([{ slug: "a", name: "A", section: "Quant", ...row }, { slug: "b", name: "B", section: "Quant", ...row }])).toHaveLength(1);
    expect([accuracy(0, 0), accuracy(1, 3)]).toEqual(["—", "33%"]);
  });
});
