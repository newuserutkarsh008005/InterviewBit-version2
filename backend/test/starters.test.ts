import { describe, expect, it } from "vitest";
import { generatedStarters } from "../src/modules/questions/starters.js";
import { publicQuestion } from "../src/modules/questions/serialize.js";
import { bank, testsOf } from "./helpers/bank.js";

const withTests = (record: any) => ({ ...record, testCases: testsOf(record) });

describe("generated C, C++ and Java starters", () => {
  it("builds a typed stub from a stored typed signature", () => {
    const stub = generatedStarters(withTests(bank.find((record) => record.slug === "valid-parentheses")));
    expect(stub.java).toContain("boolean isValid(String s)");
    expect(stub.cpp).toContain("bool isValid(string s)");
    expect(stub.c).toContain("bool isValid(char* s)");
    const pair = generatedStarters(withTests(bank.find((record) => record.slug === "next-greater-element-i")));
    expect(pair.java).toContain("int[] nextGreaterElement(int[] nums1, int[] nums2)");
    expect(pair.c).toContain("int* nums1, int nums1Size, int* nums2, int nums2Size, int* returnSize");
  });

  it("types a name-only signature from its test inputs, and refuses when they do not agree", () => {
    const rotate = withTests(bank.find((record) => record.slug === "rotate-list"));
    expect(generatedStarters(rotate).cpp).toContain("rotateRight(const vector<int>& values, int k)");
    const mixed = { ...rotate, testCases: [{ args: [[1], 2] }, { args: ["x", 2] }] };
    expect(generatedStarters(mixed)).toEqual({});
  });

  it("never replaces a stored starter, and reports what it generated", () => {
    const record = withTests(bank[0]);
    const out = publicQuestion({ ...record, starterCode: { ...record.starterCode, java: "STORED" } });
    expect(out.starterCode.java).toBe("STORED");
    expect(out.starterCode.python).toBe(record.starterCode.python);
    expect(out.generatedStarters).not.toContain("java");
  });

  it("covers the bank honestly: every generated stub names the stored function", () => {
    let generated = 0;
    for (const record of bank.map(withTests)) {
      for (const code of Object.values(generatedStarters(record))) { generated++; expect(code).toContain(record.functionName); }
    }
    expect(generated).toBeGreaterThan(0);
  });
});
