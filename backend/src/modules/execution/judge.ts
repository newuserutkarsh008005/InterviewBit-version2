import { randomBytes } from "node:crypto";
import { matches } from "./compare.js";
import { UnjudgeableQuestionError } from "./errors.js";
import { buildNativeProgram, encodeCases, isNativeLanguage, readNativeResults } from "./harness.js";
import { resolveTypes } from "../questions/starters.js";
import type { OnlineCompilerProvider } from "./onlinecompiler.provider.js";
import type { ExecutionVerdict, OnlineCompilerRunResult } from "./types.js";

/*
 * Function judging. The user's code is followed by a small harness that reads every test's arguments from
 * stdin, calls the function once per test and prints the returned values as JSON. Comparison happens here,
 * so expected answers are never sent to the provider or visible to the submitted code.
 */

export const JUDGED_LANGUAGES = ["python", "javascript", "cpp", "java", "c"] as const;
export type JudgedLanguage = (typeof JUDGED_LANGUAGES)[number];
export const isJudgedLanguage = (language: string): language is JudgedLanguage => (JUDGED_LANGUAGES as readonly string[]).includes(language);

/** `testCases` is the question's full stored list, used only to establish parameter types; the judged tests may be a subset. */
export type JudgeQuestion = { slug: string; functionName: string; signature: unknown; testCases?: unknown[] };
export type JudgeTest = { position: number; args: unknown; expected: unknown; isHidden: boolean };

export type TestOutcome = { position: number; hidden: boolean; verdict: ExecutionVerdict; actual?: unknown; error?: string };
export type JudgeResult = {
  verdict: ExecutionVerdict;
  passed: number;
  total: number;
  tests: TestOutcome[];
  stderr: string;
  runtimeMs: number | null;
  memoryKb: number | null;
};

export { UnjudgeableQuestionError };

/** Stored arguments to positional ones. Legacy records keep them as an object named by `signature.parameters`. */
export function positionalArgs(signature: unknown, args: unknown): unknown[] {
  if (Array.isArray(args)) return args;
  const parameters = (signature as { parameters?: unknown } | null)?.parameters;
  if (typeof parameters === "string" && args && typeof args === "object") {
    const names = parameters.split(",").map((name) => name.trim()).filter(Boolean);
    // jsonb does not keep key order, so the order must come from the signature.
    if (names.length && names.every((name) => Object.hasOwn(args, name))) return names.map((name) => (args as Record<string, unknown>)[name]);
  }
  throw new UnjudgeableQuestionError("Test arguments do not match the function signature");
}

export function buildProgram(language: JudgedLanguage, sourceCode: string, functionName: string, marker: string): string {
  if (!/^[A-Za-z_]\w*$/.test(functionName)) throw new UnjudgeableQuestionError("Invalid function name");
  if (language === "python") {
    return `${sourceCode}

import sys as __ib_sys, json as __ib_json
def __ib_main():
    out = __ib_sys.__stdout__
    cases = __ib_json.loads(__ib_sys.stdin.read())
    __ib_sys.stdout = __ib_sys.stderr
    function = globals().get(${JSON.stringify(functionName)})
    results = []
    for args in cases:
        try:
            if not callable(function):
                raise NameError("Function ${functionName} is not defined")
            text = __ib_json.dumps(function(*args), allow_nan=False)
            results.append({"ok": True, "value": __ib_json.loads(text)})
        except BaseException as error:
            results.append({"ok": False, "error": (type(error).__name__ + ": " + str(error))[:500]})
    out.write("\\n" + ${JSON.stringify(marker)} + __ib_json.dumps(results) + "\\n")
    out.flush()
__ib_main()
`;
  }
  return `${sourceCode}

;(() => {
  const cases = JSON.parse(require("fs").readFileSync(0, "utf8"));
  const write = process.stdout.write.bind(process.stdout);
  console.log = console.info = console.debug = (...items) => console.error(...items);
  process.stdout.write = process.stderr.write.bind(process.stderr);
  const target = typeof ${functionName} === "function" ? ${functionName} : null;
  const finite = (key, value) => {
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("Returned a non-finite number");
    return value;
  };
  const results = cases.map((args) => {
    try {
      if (!target) throw new Error("Function ${functionName} is not defined");
      const text = JSON.stringify(target(...args), finite);
      return { ok: true, value: text === undefined ? null : JSON.parse(text) };
    } catch (error) {
      return { ok: false, error: String((error && error.name ? error.name + ": " + error.message : error)).slice(0, 500) };
    }
  });
  write("\\n" + ${JSON.stringify(marker)} + JSON.stringify(results) + "\\n");
})();
`;
}

type CaseResult = { ok: boolean; value?: unknown; error?: string };

function readResults(output: string, marker: string): CaseResult[] | null {
  const line = output.split("\n").reverse().find((text) => text.startsWith(marker));
  if (!line) return null;
  try {
    const parsed = JSON.parse(line.slice(marker.length));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** A verdict for the program as a whole, or null when its per-test results should be read. */
function programFailure(raw: OnlineCompilerRunResult, results: CaseResult[] | null, expected: number): ExecutionVerdict | null {
  if (raw.exit_code === 124) return "Time Limit Exceeded";
  if (raw.exit_code === 137) return "Memory Limit Exceeded";
  if (raw.truncated) return "Internal Error";
  if (typeof raw.exit_code !== "number") return "Internal Error";
  if (raw.exit_code !== 0) return /SyntaxError|IndentationError|TabError|: error:|undefined reference|collect2/.test(String(raw.error ?? "")) && !results ? "Compilation Error" : "Runtime Error";
  if (raw.status !== "success") return "Internal Error";
  if (!results) return "Runtime Error"; // ended before reporting, e.g. an exit call
  return results.length === expected ? null : "Internal Error";
}

export async function judge(
  provider: Pick<OnlineCompilerProvider, "run">,
  options: { language: JudgedLanguage; sourceCode: string; question: JudgeQuestion; tests: JudgeTest[] }
): Promise<JudgeResult> {
  const { question, tests } = options;
  if (!tests.length) throw new UnjudgeableQuestionError("This question has no test cases");

  const cases = tests.map((test) => positionalArgs(question.signature, test.args));
  const marker = `__IB_${randomBytes(12).toString("hex")}__`;
  // C, C++ and Java need element types, which come from the signature and the full stored tests.
  const types = isNativeLanguage(options.language) ? resolveTypes({ signature: question.signature, testCases: (question.testCases as any[] | undefined) ?? tests }) : null;
  if (isNativeLanguage(options.language) && !types) throw new UnjudgeableQuestionError(`This question has no usable types for ${options.language}`);
  const raw = await provider.run({
    language: options.language,
    sourceCode: types && isNativeLanguage(options.language)
      ? buildNativeProgram(options.language, options.sourceCode, question.functionName, types, marker)
      : buildProgram(options.language as "python" | "javascript", options.sourceCode, question.functionName, marker),
    stdin: types ? encodeCases(types.params, cases as unknown[][]) : JSON.stringify(cases)
  });

  const results = types ? readNativeResults(String(raw.output ?? ""), marker, types.returns) : readResults(String(raw.output ?? ""), marker);
  const failure = programFailure(raw, results, tests.length);
  const returns = (question.signature as { returns?: string } | null)?.returns;

  const outcomes: TestOutcome[] = tests.map((test, index) => {
    const base = { position: test.position, hidden: test.isHidden };
    if (failure) return { ...base, verdict: failure };
    const result = results![index];
    if (!result?.ok) return { ...base, verdict: "Runtime Error", error: result?.error };
    const passed = matches({ slug: question.slug, returns, actual: result.value, expected: test.expected, args: cases[index]! });
    return { ...base, verdict: passed ? "Accepted" : "Wrong Answer", actual: result.value };
  });

  return {
    verdict: failure ?? outcomes.find((outcome) => outcome.verdict !== "Accepted")?.verdict ?? "Accepted",
    passed: outcomes.filter((outcome) => outcome.verdict === "Accepted").length,
    total: tests.length,
    tests: outcomes,
    stderr: String(raw.error ?? ""),
    runtimeMs: raw.time ? Math.round(Number(raw.time) * 1000) : null,
    memoryKb: raw.memory ? Math.round(Number(raw.memory)) : null
  };
}

export const toStoredVerdict = (verdict: ExecutionVerdict) =>
  verdict === "Accepted" ? "ACCEPTED" as const
  : verdict === "Wrong Answer" ? "WRONG_ANSWER" as const
  : verdict === "Compilation Error" ? "COMPILATION_ERROR" as const
  : verdict === "Runtime Error" ? "RUNTIME_ERROR" as const
  : verdict === "Time Limit Exceeded" ? "TIME_LIMIT_EXCEEDED" as const
  : verdict === "Memory Limit Exceeded" ? "MEMORY_LIMIT_EXCEEDED" as const
  : "INTERNAL_ERROR" as const;
