export type SupportedLanguage = "c" | "cpp" | "java" | "python" | "javascript";

export type ExecutionVerdict =
  | "Accepted"
  | "Wrong Answer"
  | "Compilation Error"
  | "Runtime Error"
  | "Time Limit Exceeded"
  | "Internal Error"
  | "Provider Error";

export type OneCompilerRawResult = {
  status?: "success" | "failed" | string;
  stdout?: string | null;
  stderr?: string | null;
  exception?: string | null;
  executionTime?: number | null;
  memoryUsed?: number | null;
  limitRemaining?: number | null;
  limitPerMonthRemaining?: number | null;
  error?: string | null;
  stdin?: string;
};

export type ExecutionResult = {
  verdict: ExecutionVerdict;
  stdout: string;
  stderr: string;
  exception: string | null;
  executionTime: number | null;
  memoryUsed: number | null;
  passed: boolean;
  providerStatus: "success" | "failed";
  limitRemaining: number | null;
};

export type TestCase = {
  position: number;
  stdin: string;
  expectedOutput: string;
};
