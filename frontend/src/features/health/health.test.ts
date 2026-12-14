import { describe, expect, it } from "vitest";
import { toIndicators, type ExecutionState, type HealthReport } from "./health.ts";

const report = (status: ExecutionState): HealthReport => ({
  status: "degraded",
  api: { status: "up" },
  database: { status: "up", latencyMs: 12 },
  execution: { status, provider: "onlinecompiler", detail: "detail", verifiedAt: null },
  checkedAt: "2026-12-14T00:00:00.000Z",
});

describe("toIndicators", () => {
  it("reports API, database and code execution separately", () => {
    expect(toIndicators(report("not_configured")).map((i) => i.name)).toEqual(["API", "Database", "Code execution"]);
  });

  it("shows execution as good only when verified", () => {
    const states: ExecutionState[] = ["not_configured", "unreachable", "reachable_unverified", "verified"];
    const good = states.filter((state) => toIndicators(report(state))[2]?.tone === "good");
    expect(good).toEqual(["verified"]);
  });

  it("claims nothing about other services when the API is unreachable", () => {
    expect(toIndicators(null).map((i) => i.label)).toEqual(["Unreachable", "Unknown", "Unknown"]);
  });
});
