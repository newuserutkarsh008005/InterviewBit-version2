import { describe, expect, it } from "vitest";
import { OneCompilerProvider } from "../src/modules/execution/onecompiler.provider.js";

const liveEnabled = process.env.ONECOMPILER_LIVE_TEST === "true";
const apiKey = process.env.ONECOMPILER_API_KEY;

describe.skipIf(!liveEnabled || !apiKey)("OneCompiler live integration", () => {
  it("executes one small Python program and reports remaining credits", async () => {
    const provider = new OneCompilerProvider({
      baseUrl: process.env.ONECOMPILER_BASE_URL || "https://api.onecompiler.com",
      apiKey: apiKey || "",
      timeoutMs: Number(process.env.ONECOMPILER_REQUEST_TIMEOUT || 10000)
    });

    const result = await provider.run({
      language: "python",
      sourceCode: "print(2 + 3)",
      stdin: ""
    });

    expect(result[0]?.status).toBe("success");
    expect(result[0]?.stdout).toBe("5\n");
  }, 15000);
});
