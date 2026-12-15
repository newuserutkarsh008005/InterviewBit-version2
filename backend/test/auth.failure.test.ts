import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { requireAuth } from "../src/modules/auth/auth.middleware.js";
import { signAccessToken } from "../src/modules/auth/tokens.js";

const env = { JWT_ACCESS_SECRET: "test-secret", JWT_ACCESS_TTL_SECONDS: 60, JWT_ISSUER: "i", JWT_AUDIENCE: "a" };
const app = express().get("/", requireAuth({ revokedToken: { findUnique: async () => { throw new Error("db password=hunter2"); } } } as never, env), (_req, res) => void res.end());

describe("authentication failures", () => {
  it("separates a bad token from an unavailable database", async () => {
    expect((await request(app).get("/")).status).toBe(401);
    expect((await request(app).get("/").set("authorization", "Bearer junk")).status).toBe(401);
    const down = await request(app).get("/").set("authorization", `Bearer ${signAccessToken(env, { sub: "u", role: "CANDIDATE", sid: "s" })}`);
    expect(down.status).toBe(503);
    expect(down.text).not.toContain("hunter2");
  });
});
