export type SupportedLanguage = "c" | "cpp" | "java" | "python" | "javascript";

export type ExecutionVerdict =
  | "Accepted"
  | "Wrong Answer"
  | "Compilation Error"
  | "Runtime Error"
  | "Time Limit Exceeded"
  | "Memory Limit Exceeded"
  | "Internal Error"
  | "Provider Error";

export type OnlineCompilerRunResult = {
  status: "success" | "error" | string;
  output?: string;
  error?: string;
  exit_code?: number;
  signal?: number | null;
  truncated?: boolean;
  time?: string;
  total?: string;
  memory?: string;
  time_limit?: number;
  memory_limit?: number;
};

export type ExecutionResult = {
  verdict: ExecutionVerdict;
  stdout: string;
  stderr: string;
  compileOutput?: string;
  exception?: string | null;
  timeMs?: number | null;
  memoryKb?: number | null;
  executionTime?: number | null;
  memoryUsed?: number | null;
  passed?: boolean;
  providerStatus?: "success" | "failed";
  limitRemaining?: number | null;
};
