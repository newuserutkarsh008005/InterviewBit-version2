import { randomBytes } from "node:crypto";

/*
 * Python OPPE grading. One run covers every test: a fixed runner reads the candidate's source and the test inputs
 * from stdin, runs each test in a fresh namespace and prints what came back. Expected answers never leave this server.
 */
export type OppeTest = { setup?: string; input: string; expected: string; hidden: boolean };
export type OppeKind = "FUNCTION" | "PROGRAM";
type Result = { ok: boolean; value?: string; error?: string };

/* Values are compared as canonical text, so tuples, None keys and dict order behave as they do in Python. */
export const PYTHON_RUNNER = `import io, json, sys

def canon(x):
    if isinstance(x, dict): return "{" + ",".join(sorted(canon(k) + ":" + canon(v) for k, v in x.items())) + "}"
    if isinstance(x, list): return "[" + ",".join(map(canon, x)) + "]"
    if isinstance(x, tuple): return "(" + ",".join(map(canon, x)) + ")"
    if isinstance(x, (set, frozenset)): return "<" + ",".join(sorted(map(canon, x))) + ">"
    if isinstance(x, float) and x.is_integer(): return repr(int(x))
    return repr(x)

def main():
    job = json.loads(sys.stdin.read())
    real = sys.stdout
    code = None
    try:
        code = compile(job["source"], "solution.py", "exec")
    except (SyntaxError, ValueError) as error:
        real.write("\\n" + job["marker"] + json.dumps({"compile": type(error).__name__ + ": " + str(error)}) + "\\n")
        return
    results = []
    for test in job["tests"]:
        program = job["kind"] == "PROGRAM"
        sys.stdin = io.StringIO(test["input"] if program else "")
        sys.stdout = captured = io.StringIO()
        try:
            space = {"__name__": "__main__"}
            try:
                exec(code, space)
            except SystemExit as stop:
                if not program or stop.code not in (None, 0): raise
            if program:
                value = captured.getvalue()
            else:
                if test.get("setup"): exec(test["setup"], space)
                value = canon(eval(test["input"], space))
            if len(value) > 20000: raise ValueError("Output is too long")
            results.append({"ok": True, "value": value})
        except BaseException as error:
            results.append({"ok": False, "error": (type(error).__name__ + ": " + str(error))[:500]})
    sys.stdout = real
    real.write("\\n" + job["marker"] + json.dumps({"results": results}) + "\\n")

main()
`;

export function buildJob(source: string, kind: OppeKind, tests: OppeTest[]) {
  const marker = `__OPPE_${randomBytes(12).toString("hex")}__`;
  const stdin = JSON.stringify({ marker, kind, source, tests: tests.map(({ setup, input }) => ({ setup, input })) });
  return { marker, stdin };
}

/** What each test produced, or why there is nothing to read. */
export function readReport(output: string, marker: string): { compile?: string; results?: Result[] } | null {
  const line = output.split("\n").reverse().find((text) => text.startsWith(marker));
  try { return line ? JSON.parse(line.slice(marker.length)) : null; } catch { return null; /* cut off */ }
}

/** Trailing newlines are ignored; spaces inside and at the end of a line are not, as in the exam. */
const lines = (text: string) => text.replace(/\r\n?/g, "\n").replace(/\n+$/, "");

export function grade(output: string, marker: string, kind: OppeKind, tests: OppeTest[], exitCode: number | undefined) {
  const report = readReport(output, marker);
  const all = (verdict: string, error?: string) => ({ verdict, passed: 0, total: tests.length, error, failed: null });
  if (report?.compile) return all("Compilation Error", report.compile);
  if (!report?.results || report.results.length !== tests.length) return all(exitCode === 124 ? "Time Limit Exceeded" : exitCode === 137 ? "Memory Limit Exceeded" : "Runtime Error");

  const outcomes = tests.map((test, index) => {
    const result = report!.results![index]!;
    const passed = result.ok && (kind === "PROGRAM" ? lines(result.value!) === lines(test.expected) : result.value === test.expected);
    return { test, result, passed };
  });
  const passed = outcomes.filter((o) => o.passed).length;
  const first = outcomes.find((o) => !o.passed);
  // Only a visible test is ever described back to the candidate.
  const shown = outcomes.find((o) => !o.passed && !o.test.hidden);
  return {
    verdict: !first ? "Accepted" : first.result.ok ? "Wrong Answer" : "Runtime Error",
    passed, total: tests.length,
    error: shown?.result.error,
    failed: shown ? { input: shown.test.input, expected: shown.test.expected, actual: shown.result.value } : null
  };
}
