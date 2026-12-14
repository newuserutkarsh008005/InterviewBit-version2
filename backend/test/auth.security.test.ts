import { describe, expect, it } from "vitest";
import { hashToken, signState, verifySignedState, randomSecret } from "../src/modules/auth/crypto.js";

describe("authentication security primitives", () => {
  it("signs and validates OAuth state", () => {
    const secret = randomSecret();
    const state = randomSecret(24);
    const signed = signState(secret, state);
    expect(verifySignedState(secret, signed, state)).toBe(true);
  });

  it("rejects altered OAuth state", () => {
    const secret = randomSecret();
    const signed = signState(secret, "expected");
    expect(verifySignedState(secret, signed, "altered")).toBe(false);
  });

  it("does not expose raw refresh tokens when hashing", () => {
    const raw = randomSecret();
    const hash = hashToken(raw);
    expect(hash).not.toContain(raw);
    expect(hash).toHaveLength(64);
  });

  it("uses stable SHA-256 hashing for the same refresh token", () => {
    const raw = randomSecret();
    expect(hashToken(raw)).toBe(hashToken(raw));
  });
});
