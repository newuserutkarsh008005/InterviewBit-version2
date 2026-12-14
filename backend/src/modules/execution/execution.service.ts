import { OneCompilerProvider, OneCompilerProviderError } from "./onecompiler.provider.js";
import type { ExecutionResult, ExecutionVerdict, OneCompilerRawResult, SupportedLanguage, TestCase } from "./types.js";

function normalizeOutput(output: string | null | undefined): string {
  return (output ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trimEnd();
}

function normalizeVerdict(raw: OneCompilerRawResult): ExecutionVerdict {
  const exception = String(raw.exception ?? "").toLowerCase();
  const error = String(raw.error ?? "").toLowerCase();
  const stderr = String(raw.stderr ?? "").toLowerCase();

  if (/timeout|timed out|e001|time limit/.test(`${exception} ${error}`)) return "Time Limit Exceeded";
  if (/compil|syntax|cannot find symbol|expected .*?;/.test(`${exception} ${stderr}`)) return "Compilation Error";
  if (raw.exception || raw.stderr) return "Runtime Error";
  return "Accepted";
}

export class ExecutionService {
  constructor(private provider: OneCompilerProvider) {}

  async runVisible(options: { language: SupportedLanguage; sourceCode: string; stdin: string }) {
    const raw = await this.provider.run({ language: options.language, sourceCode: options.sourceCode, stdin: options.stdin });
    return raw.map((item) => this.mapResult(item));
  }

  async evaluateHidden(options: { language: SupportedLanguage; sourceCode: string; testCases: TestCase[] }) {
    if (options.testCases.length === 0) {
      return { verdict: "Accepted" as ExecutionVerdict, passed: 0, total: 0, results: [] as ExecutionResult[] };
    }

    const batch = await this.provider.run({
      language: options.language,
      sourceCode: options.sourceCode,
      stdin: options.testCases.map((testCase) => testCase.stdin)
    });

    const results = batch.map((raw, index) => {
      const mapped = this.mapResult(raw);
      if (mapped.providerStatus === "failed" || mapped.verdict === "Internal Error" || mapped.verdict === "Provider Error") return mapped;

      const testCase = options.testCases[index];
      if (!testCase) return { ...mapped, verdict: "Internal Error" as ExecutionVerdict, passed: false };
      if (mapped.verdict !== "Accepted") return mapped;
      const expected = normalizeOutput(testCase.expectedOutput);
      const actual = normalizeOutput(raw.stdout);
      const passed = actual === expected;
      return { ...mapped, verdict: (passed ? "Accepted" : "Wrong Answer") as ExecutionVerdict, passed };
    });

    const passed = results.filter((result) => result.passed).length;
    const firstFailure = results.find((result) => result.verdict !== "Accepted")?.verdict;
    return {
      verdict: (firstFailure ?? "Accepted") as ExecutionVerdict,
      passed,
      total: options.testCases.length,
      results
    };
  }

  private mapResult(raw: OneCompilerRawResult): ExecutionResult {
    if (raw.status === "failed" || raw.error) {
      const error = String(raw.error ?? "OneCompiler request failed");
      if (/quota|rate limit/i.test(error)) {
        return { verdict: "Provider Error", stdout: "", stderr: "", exception: error, executionTime: null, memoryUsed: null, passed: false, providerStatus: "failed", limitRemaining: raw.limitRemaining ?? raw.limitPerMonthRemaining ?? null };
      }
      return { verdict: "Provider Error", stdout: "", stderr: "", exception: error, executionTime: null, memoryUsed: null, passed: false, providerStatus: "failed", limitRemaining: raw.limitRemaining ?? raw.limitPerMonthRemaining ?? null };
    }

    const verdict = normalizeVerdict(raw);
    return {
      verdict,
      stdout: raw.stdout ?? "",
      stderr: raw.stderr ?? "",
      exception: raw.exception ?? null,
      executionTime: raw.executionTime ?? null,
      memoryUsed: raw.memoryUsed ?? null,
      passed: verdict === "Accepted",
      providerStatus: "success",
      limitRemaining: raw.limitRemaining ?? raw.limitPerMonthRemaining ?? null
    };
  }
}
