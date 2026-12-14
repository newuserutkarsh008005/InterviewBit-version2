import { createHash, randomBytes, createHmac, timingSafeEqual } from "node:crypto";

export function randomSecret(bytes = 48): string {
  return randomBytes(bytes).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function signState(secret: string, state: string): string {
  const signature = createHmac("sha256", secret).update(state).digest("base64url");
  return `${state}.${signature}`;
}

export function verifySignedState(secret: string, signedState: string, suppliedState: string): boolean {
  const dot = signedState.lastIndexOf(".");
  if (dot < 1) return false;
  const state = signedState.slice(0, dot);
  const signature = signedState.slice(dot + 1);
  if (state !== suppliedState) return false;
  const expected = createHmac("sha256", secret).update(state).digest("base64url");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
