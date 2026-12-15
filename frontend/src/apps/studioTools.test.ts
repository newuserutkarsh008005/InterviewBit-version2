import { describe, expect, it } from "vitest";
import { clampRatio, ratioAt } from "../ui/Splitter.tsx";
import { enclosingSymbol, parseRuntimeErrors } from "./studioTools.ts";

const py = ["import os", "", "class Solver:", "    def run(self, x):", "        y = x + 1", "        return y", "", "print(1)"].join("\n");
const js = ["const a = 1;", "function outer() {", "  const inner = () => 2;", "  return inner();", "}", "", "console.log(a);"].join("\n");

describe("breadcrumb symbol", () => {
  it("finds the nearest enclosing declaration", () => {
    expect(enclosingSymbol(py, 5, "python")).toBe("run");
    expect(enclosingSymbol(py, 3, "python")).toBe("Solver");
    expect(enclosingSymbol(py, 1, "python")).toBeNull();
    expect(enclosingSymbol(py, 8, "python")).toBeNull(); // top-level line after the class
    expect(enclosingSymbol(py, 7, "python")).toBe("run"); // blank line inside keeps the block
    expect(enclosingSymbol(js, 4, "javascript")).toBe("inner");
    expect(enclosingSymbol(js, 1, "javascript")).toBeNull();
    expect(enclosingSymbol("x", 1, "brainfuck")).toBeNull();
  });
});

describe("runtime error locations", () => {
  it("reads a Python traceback and ignores output without a location", () => {
    const out = 'Traceback (most recent call last):\n  File "main.py", line 5, in run\n    y = x + z\nNameError: name \'z\' is not defined';
    expect(parseRuntimeErrors(out, "python", 8)).toEqual([{ line: 5, message: "NameError: name 'z' is not defined" }]);
    expect(parseRuntimeErrors("hello", "python", 8)).toEqual([]);
    expect(parseRuntimeErrors(out, "python", 3)).toEqual([]);
  });

  it("reads a Node stack and never invents a location for other languages", () => {
    const out = "ReferenceError: z is not defined\n    at inner (/tmp/main.js:3:20)";
    expect(parseRuntimeErrors(out, "javascript", 7)).toEqual([{ line: 3, message: "ReferenceError: z is not defined" }]);
    expect(parseRuntimeErrors(out, "java", 7)).toEqual([]);
    expect(parseRuntimeErrors("", "python", 7)).toEqual([]);
  });
});

describe("splitter maths", () => {
  it("clamps and measures from either edge", () => {
    expect(clampRatio(0.9, 0.2, 0.6)).toBe(0.6);
    expect(ratioAt(150, 100, 200, false)).toBeCloseTo(0.25);
    expect(ratioAt(150, 100, 200, true)).toBeCloseTo(0.75);
    expect(ratioAt(5, 0, 0, false)).toBe(0);
  });
});
