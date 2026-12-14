import { describe, expect, it } from "vitest";
import { environmentSchema } from "../src/config/environment.js";

const base = { DATABASE_URL: "postgresql://localhost/x", NODE_ENV: "test" };

describe("environment", () => {
  it("validates the active OnlineCompiler configuration", () => {
    const result = environmentSchema.safeParse({
      ...base,
      EXECUTION_PROVIDER: "onlinecompiler",
      ONLINECOMPILER_BASE_URL: "https://api.onlinecompiler.io",
      ONLINECOMPILER_API_KEY: "test-key"
    });
    expect(result.success).toBe(true);
  });

  it("rejects unsupported execution provider values", () => {
    expect(environmentSchema.safeParse({ ...base, EXECUTION_PROVIDER: "unsupported" }).success).toBe(false);
  });
});
