import { OnlineCompilerProvider } from "./onlinecompiler.provider.js";
import type { ExecutionResult, ExecutionVerdict, SupportedLanguage } from "./types.js";

function normalizeOutput(output: string | null | undefined): string {
  return (output ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trimEnd();
}

function normalizeRunVerdict(result: {
  status: string;
  exit_code?: number;
  error?: string;
  output?: string;
}): ExecutionVerdict {
  const exitCode = result.exit_code;
  const errorText = String(result.error ?? "").toLowerCase();
  if (exitCode === 124) return "Time Limit Exceeded";
  if (exitCode === 137) return "Memory Limit Exceeded";
  if (exitCode === 153) return "Runtime Error";
  // Success first: warnings on stderr are not a compilation failure.
  if (result.status === "success" && exitCode === 0) return "Accepted";
  if (/syntaxerror|indentationerror|taberror|compil|cannot find symbol|undefined reference|javac|: error:/i.test(errorText)) {
    return "Compilation Error";
  }
  if (typeof exitCode === "number" && exitCode !== 0) return "Runtime Error";
  if (result.status === "error") return "Runtime Error";
  return "Internal Error";
}

export class ExecutionService {
  constructor(private provider: OnlineCompilerProvider) {}

  async runVisible(options: { language: SupportedLanguage; sourceCode: string; stdin: string }) {
    const raw = await this.provider.run(options);
    const verdict = normalizeRunVerdict(raw);
    return [{
      verdict,
      stdout: raw.output ?? "",
      stderr: raw.error ?? "",
      exception: raw.error || null,
      executionTime: raw.time ? Math.round(Number(raw.time) * 1000) : null,
      memoryUsed: raw.memory ? Number(raw.memory) : null,
      passed: verdict === "Accepted",
      providerStatus: "success" as const,
      limitRemaining: null
    } satisfies ExecutionResult];
  }
}
