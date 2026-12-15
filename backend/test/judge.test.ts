import { describe, expect, it } from "vitest";
import { matches } from "../src/modules/execution/compare.js";
import { judge, positionalArgs, type JudgeTest, type JudgedLanguage } from "../src/modules/execution/judge.js";
import { bySlug, testsOf } from "./helpers/bank.js";
import { hasRuntimes, localProvider } from "./helpers/local-provider.js";

const question = { slug: "fixture", functionName: "f", signature: { params: [{ name: "a" }], returns: "integer[]" } };
const test = (args: unknown[], expected: unknown, position = 1): JudgeTest => ({ position, args, expected, isHidden: false });
const python = "def f(a):\n    return a";
const javascript = "const f = (a) => a";

describe("comparison", () => {
  const same = (actual: unknown, expected: unknown, slug = "x", returns?: string, args: unknown[] = []) => matches({ slug, returns, actual, expected, args });

  it("compares values, not their text", () => {
    expect(same([3, 4], [3, 4])).toBe(true);
    expect(same("3,4", [3, 4])).toBe(false);
    expect(same("true", true)).toBe(false);
    expect(same(1, true)).toBe(false);
    expect(same(null, 0)).toBe(false);
    expect(same([[1], []], [[1], []])).toBe(true);
    expect(same({ b: 2, a: 1 }, { a: 1, b: 2 })).toBe(true);
    expect(same({}, [])).toBe(false);
    expect(same([4, 3], [3, 4])).toBe(false);
  });

  it("allows another order only where the question does", () => {
    expect(same([1, 0], [0, 1], "two-sum")).toBe(true);
    expect(same([[1, 0, -1]], [[-1, 0, 1]], "3sum")).toBe(true);
    expect(same([4, 2, 3, 1], [2, 4, 1, 3], "sort-array-by-parity")).toBe(true);
    expect(same([1, 2, 3, 4], [2, 4, 1, 3], "sort-array-by-parity")).toBe(false);
    expect(same("aba", "bab", "longest-palindromic-substring", "string", ["babad"])).toBe(true);
    expect(same("bad", "bab", "longest-palindromic-substring", "string", ["babad"])).toBe(false);
    expect(same(0.333333, 1 / 3, "x", "float")).toBe(true);
    expect(same(0.34, 1 / 3, "x", "float")).toBe(false);
  });

  it("orders legacy object arguments by the signature, not by stored key order", () => {
    expect(positionalArgs({ parameters: "values, pos" }, { pos: 1, values: [3, 2] })).toEqual([[3, 2], 1]);
    expect(() => positionalArgs({ parameters: "values, pos" }, { values: [] })).toThrow();
  });
});

describe.skipIf(!hasRuntimes)("function harness", () => {
  const run = (language: JudgedLanguage, sourceCode: string, tests: JudgeTest[], extra = {}) =>
    judge(localProvider, { language, sourceCode, question: { ...question, ...extra }, tests });
  const values = [[], {}, [[1, 2], []], "héllo ✓\n\"q\"", true, false, null, -7, 2.5];

  for (const [language, identity] of [["python", python], ["javascript", javascript]] as const) {
    describe(language, () => {
      it("round-trips every JSON value shape across several tests", async () => {
        const result = await run(language, identity, values.map((value, i) => test([value], value, i + 1)));
        expect(result).toMatchObject({ verdict: "Accepted", passed: values.length, total: values.length });
      });

      it("reports a wrong answer and counts the passing tests", async () => {
        const result = await run(language, identity, [test([[1]], [1], 1), test([[2]], [3], 2)]);
        expect(result).toMatchObject({ verdict: "Wrong Answer", passed: 1, total: 2 });
      });

      it("ignores what the program prints", async () => {
        const noisy = language === "python" ? "print('top')\ndef f(a):\n    print('debug', a)\n    return a" : "console.log('top');\nfunction f(a) { console.log('debug'); process.stdout.write('x'); return a; }";
        expect((await run(language, noisy, [test([1], 1)])).verdict).toBe("Accepted");
      });

      it("classifies compile errors, runtime errors, missing functions, early exits and timeouts", async () => {
        const source = language === "python"
          ? { syntax: "def f(a)\n    return a", throws: "def f(a):\n    raise ValueError('boom')", missing: "def g(a):\n    return a", exit: "import os\ndef f(a):\n    os._exit(0)", loop: "def f(a):\n    while True: pass" }
          : { syntax: "function f(a) { return a", throws: "function f(a) { throw new Error('boom') }", missing: "function g(a) { return a }", exit: "function f(a) { process.exit(0) }", loop: "function f(a) { for (;;) {} }" };
        const tests = [test([1], 1)];
        expect((await run(language, source.syntax, tests)).verdict).toBe("Compilation Error");
        expect((await run(language, source.throws, tests)).verdict).toBe("Runtime Error");
        expect((await run(language, source.missing, tests)).verdict).toBe("Runtime Error");
        expect((await run(language, source.exit, tests)).verdict).toBe("Runtime Error");
        expect((await run(language, source.loop, tests)).verdict).toBe("Time Limit Exceeded");
      }, 20_000);
    });
  }

  it("never sends expected answers to the provider", async () => {
    let sent = "";
    await judge({ run: async (request) => { sent = request.sourceCode + request.stdin; return localProvider.run(request); } },
      { language: "python", sourceCode: python, question, tests: [test([1], "SECRET-EXPECTED")] });
    expect(sent).not.toContain("SECRET-EXPECTED");
  });

  it("judges a real linked-list question and rejects a wrong solution", async () => {
    const record = bySlug("reverse-linked-list");
    const right = await judge(localProvider, { language: "python", sourceCode: "def reverseList(values):\n    return values[::-1]", question: record, tests: testsOf(record) });
    const wrong = await judge(localProvider, { language: "javascript", sourceCode: "function reverseList(values) { return values }", question: record, tests: testsOf(record) });
    expect([right.verdict, wrong.verdict]).toEqual(["Accepted", "Wrong Answer"]);
  });
});

describe("incomplete provider results never pass", () => {
  const attempt = (raw: Record<string, unknown> | ((marker: string) => Record<string, unknown>)) =>
    judge({ run: async ({ sourceCode }) => {
      const marker = sourceCode.match(/__IB_[0-9a-f]{24}__/)![0];
      return (typeof raw === "function" ? raw(marker) : raw) as never;
    } }, { language: "python", sourceCode: python, question, tests: [test([1], 1, 1), test([2], 2, 2)] });
  const ok = (marker: string, count: number) => `\n${marker}${JSON.stringify(Array.from({ length: count }, (_, i) => ({ ok: true, value: i + 1 })))}\n`;

  it.each([
    ["no results", { status: "success", exit_code: 0, output: "" }],
    ["no exit code", (m: string) => ({ status: "success", output: ok(m, 2) })],
    ["truncated output", (m: string) => ({ status: "success", exit_code: 0, truncated: true, output: ok(m, 2) })],
    ["failed status", (m: string) => ({ status: "error", exit_code: 0, output: ok(m, 2) })],
    ["fewer results than tests", (m: string) => ({ status: "success", exit_code: 0, output: ok(m, 1) })]
  ])("%s", async (_name, raw) => {
    expect((await attempt(raw as never)).verdict).not.toBe("Accepted");
  });

  it("rejects an empty test suite", async () => {
    await expect(judge(localProvider, { language: "python", sourceCode: python, question, tests: [] })).rejects.toThrow("no test cases");
  });
});
