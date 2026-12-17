import { describe, expect, it } from "vitest";
import { parseCsv } from "../src/modules/content/csv.js";
import { readContent } from "../src/modules/content/import.js";
import { isCorrect, ratingChange, toNumber } from "../src/modules/tracks/grade.js";

describe("checking answers", () => {
  it("reads numbers the way people type them", () => {
    expect([toNumber("1,200"), toNumber("3/4"), toNumber("25%"), toNumber("-.5")]).toEqual([1200, 0.75, 25, -0.5]);
    for (const bad of ["", "abc", "1/0", "1/2/3", "1e9"]) expect(toNumber(bad)).toBeNull();
  });
  it("allows two-decimal rounding for numbers and needs the exact set for choices", () => {
    expect(isCorrect("NUMERIC", "33.33", "33.333")).toBe(true);
    expect(isCorrect("NUMERIC", "33.33", "33.4")).toBe(false);
    expect(isCorrect("SINGLE_CHOICE", [1], [1])).toBe(true);
    expect(isCorrect("MULTI_CHOICE", [0, 2], [2, 0])).toBe(true);
    expect(isCorrect("MULTI_CHOICE", [0, 2], [0])).toBe(false);
    expect(isCorrect("MULTI_CHOICE", [0, 2], [0, 0])).toBe(false);
  });
  it("moves a rating more for a surprising result", () => {
    expect(ratingChange(1200, 1600, true)).toBeGreaterThan(ratingChange(1200, 1000, true));
    expect(ratingChange(1200, 1000, false)).toBeLessThan(0);
  });
});

describe("content files", () => {
  it("reads quoted commas, quotes and line breaks", () => {
    expect(parseCsv('﻿Id,Question\r\n1,"a, ""b""\nc"\r\n\r\n')).toEqual([{ id: "1", question: 'a, "b"\nc' }]);
  });
  it("turns letters into option numbers and reports every bad row", () => {
    const head = "id,section,skill,type,difficulty,question,option_a,option_b,answer";
    const good = readContent({ questions: `${head}\nq1,Quant,Percentages,multi_choice,easy,Pick,1,2,"a, b"` });
    expect(good.errors).toEqual([]);
    expect(good.questions.get("q1")!.answer).toEqual([0, 1]);
    const bad = readContent({ questions: `${head}\nq1,Quant,P,single_choice,easy,Pick,1,2,c\nq2,Quant,P,numeric,easy,How many,,,ten\nq3,Quant,P,single_choice,extreme,Pick,1,2,a` });
    expect(bad.errors.map((e) => e.row)).toEqual([2, 3, 4]);
  });
});
