import { describe, expect, it, vi } from "vitest";
import { OneCompilerProvider, OneCompilerProviderError } from "../src/modules/execution/onecompiler.provider.js";
import { ExecutionService } from "../src/modules/execution/execution.service.js";

describe("OneCompiler provider", () => {
  it("sends the documented files array and stdin fields", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      status: "success", stdout: "3\n", stderr: null, exception: null, executionTime: 4, memoryUsed: 1000
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const provider = new OneCompilerProvider({ baseUrl: "https://api.onecompiler.com", apiKey: "test-key", timeoutMs: 1000 });
    await provider.run({ language: "python", sourceCode: "print(1+2)", stdin: "" });

    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.onecompiler.com/v1/run");
    expect(options.headers).toMatchObject({ "X-API-Key": "test-key" });
    expect(JSON.parse(String(options.body))).toEqual({
      language: "python",
      stdin: "",
      files: [{ name: "main.py", content: "print(1+2)" }]
    });
  });

  it("maps API quota failures separately from program verdicts", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      status: "failed", error: "E002: API quota exceeded"
    }), { status: 200, headers: { "Content-Type": "application/json" } })));

    const provider = new OneCompilerProvider({ baseUrl: "https://api.onecompiler.com", apiKey: "test-key", timeoutMs: 1000 });
    await expect(provider.run({ language: "python", sourceCode: "print(1)", stdin: "" }))
      .rejects.toMatchObject({ code: "ONECOMPILER_QUOTA_EXCEEDED", statusCode: 429 });
  });

  it("compares hidden test outputs securely on the backend", async () => {
    const provider = {
      run: vi.fn().mockResolvedValue([
        { status: "success", stdout: "3\n", stderr: null, exception: null, executionTime: 5, memoryUsed: 1000 },
        { status: "success", stdout: "wrong", stderr: null, exception: null, executionTime: 6, memoryUsed: 1000 }
      ])
    };
    const service = new ExecutionService(provider as unknown as OneCompilerProvider);
    const result = await service.evaluateHidden({
      language: "python",
      sourceCode: "import sys\nprint(sum(map(int, sys.stdin.read().split())))",
      testCases: [
        { position: 1, stdin: "1 2", expectedOutput: "3" },
        { position: 2, stdin: "2 3", expectedOutput: "5" }
      ]
    });

    expect(result.passed).toBe(1);
    expect(result.total).toBe(2);
    expect(result.verdict).toBe("Wrong Answer");
  });

  it("normalizes timeout and compilation failures", async () => {
    const provider = {
      run: vi.fn().mockResolvedValue([
        { status: "success", stdout: null, stderr: null, exception: "E001: operation timed out", executionTime: 10000, memoryUsed: null },
        { status: "success", stdout: null, stderr: "SyntaxError: invalid syntax", exception: null, executionTime: 1, memoryUsed: null }
      ])
    };
    const service = new ExecutionService(provider as unknown as OneCompilerProvider);
    const result = await service.evaluateHidden({
      language: "python",
      sourceCode: "bad",
      testCases: [
        { position: 1, stdin: "", expectedOutput: "" },
        { position: 2, stdin: "", expectedOutput: "" }
      ]
    });

    expect(result.results[0]?.verdict).toBe("Time Limit Exceeded");
    expect(result.results[1]?.verdict).toBe("Compilation Error");
  });
});
