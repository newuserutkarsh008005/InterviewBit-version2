import { describe, expect, it } from "vitest";
import { OnlineCompilerProvider } from "../src/modules/execution/onlinecompiler.provider.js";

const liveEnabled = process.env.ONLINECOMPILER_LIVE_TEST === "true";
const apiKey = process.env.ONLINECOMPILER_API_KEY;

describe.skipIf(!liveEnabled || !apiKey)("OnlineCompiler live integration", () => {
  it("runs one tiny Python program", async () => {
    const provider = new OnlineCompilerProvider({
      baseUrl: process.env.ONLINECOMPILER_BASE_URL || "https://api.onlinecompiler.io",
      apiKey: apiKey || "",
      timeoutMs: Number(process.env.ONLINECOMPILER_REQUEST_TIMEOUT || 10000)
    });
    const result = await provider.run({ language: "python", sourceCode: "print(2)", stdin: "" });
    expect(result.status).toBe("success");
    expect(result.output).toBe("2\n");
  }, 15000);
});
