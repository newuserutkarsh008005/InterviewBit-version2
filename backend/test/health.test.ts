import express from "express";
import { pino } from "pino";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createHealthCheck, type HealthDeps } from "../src/modules/health/health.ts";

function setup(ping: () => Promise<void> = async () => {}) {
  const spy = vi.fn(ping);
  const execution: Extract<HealthDeps["execution"], { configured: true }> = {
    configured: true,
    provider: { name: "fake", baseUrl: "https://example.test", ping: spy },
  };
  return { execution, spy };
}

function app(deps: Partial<HealthDeps>) {
  const checkHealth = createHealthCheck({
    pingDatabase: async () => 1,
    execution: { configured: false, name: "disabled", reason: "off" },
    readVerification: async () => null,
    ...deps,
  });
  const server = express();
  server.get("/health/ready", async (_req, res) => {
    const report = await checkHealth();
    res.status(report.status === "down" ? 503 : 200).json(report);
  });
  return server;
}

describe("health", () => {
  it("is degraded, not down, when execution is not configured", async () => {
    const res = await request(app({})).get("/health/ready");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "degraded", database: { status: "up" }, execution: { status: "not_configured" } });
  });

  it("returns 503 without leaking database errors", async () => {
    const res = await request(app({ pingDatabase: async () => { throw new Error("password=hunter2"); } })).get("/health/ready");
    expect(res.status).toBe(503);
    expect(res.text).not.toContain("hunter2");
  });

  it("does not call a reachable provider working until verified", async () => {
    const { execution } = setup();
    const res = await request(app({ execution })).get("/health/ready");
    expect(res.body.execution.status).toBe("reachable_unverified");
    expect(res.body.status).toBe("degraded");
  });

  it("accepts a verification only for the same provider and URL", async () => {
    const { execution } = setup();
    const record = { provider: "fake", baseUrl: "https://example.test", verifiedAt: "2026-01-01T00:00:00.000Z" };
    const good = await request(app({ execution, readVerification: async () => record })).get("/health/ready");
    expect(good.body.execution.status).toBe("verified");
    const other = await request(app({ execution, readVerification: async () => ({ ...record, baseUrl: "https://other.test" }) })).get("/health/ready");
    expect(other.body.execution.status).toBe("reachable_unverified");
  });

  it("caches the provider ping", async () => {
    const { execution, spy } = setup(async () => { throw new Error("no"); });
    const server = app({ execution });
    await request(server).get("/health/ready");
    const res = await request(server).get("/health/ready");
    expect(res.body.execution.status).toBe("unreachable");
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
