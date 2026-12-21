import { describe, expect, it } from "vitest";
import { failedTest } from "../src/modules/questions/serialize.js";

const question = { signature: { params: [{ name: "n", type: "integer" }], returns: "integer" } };
const tests = [1, 2, 3].map((position) => ({ position, args: [position], expected: position * 10, isHidden: position > 1 }));
const passed = (position: number) => ({ position, verdict: "Accepted", actual: position * 10 });

describe("the failed test shown after a practice submission", () => {
  it("is only the first one that failed, even when hidden", () => {
    const shown = failedTest(question, tests, [passed(1), { position: 2, verdict: "Wrong Answer", actual: 0 }, { position: 3, verdict: "Wrong Answer", actual: 0 }]);
    expect(shown).toEqual({ position: 2, verdict: "Wrong Answer", input: { n: 2 }, expected: 20, actual: 0 });
  });

  it("is nothing when all pass, or when the whole program failed", () => {
    expect(failedTest(question, tests, [passed(1), passed(2), passed(3)])).toBeNull();
    expect(failedTest(question, tests, [1, 2, 3].map((position) => ({ position, verdict: "Compilation Error" })))).toBeNull();
  });
});
