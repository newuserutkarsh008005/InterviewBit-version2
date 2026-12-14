import jwt from "jsonwebtoken";
import { randomSecret } from "./crypto.js";

export type AccessClaims = {
  sub: string;
  role: "CANDIDATE" | "ADMIN" | "INSTITUTION" | "EMPLOYER";
  sid: string;
  jti: string;
};

export function signAccessToken(env: {
  JWT_ACCESS_SECRET?: string;
  JWT_ACCESS_TTL_SECONDS: number;
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;
}, claims: Omit<AccessClaims, "jti">): string {
  if (!env.JWT_ACCESS_SECRET) throw new Error("JWT_ACCESS_SECRET is required");
  const jti = randomSecret(24);
  return jwt.sign({ role: claims.role, sid: claims.sid }, env.JWT_ACCESS_SECRET, {
    subject: claims.sub,
    jwtid: jti,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    expiresIn: env.JWT_ACCESS_TTL_SECONDS
  });
}

export function verifyAccessToken(env: {
  JWT_ACCESS_SECRET?: string;
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;
}, token: string): AccessClaims {
  if (!env.JWT_ACCESS_SECRET) throw new Error("JWT_ACCESS_SECRET is required");
  const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, {
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE
  }) as jwt.JwtPayload & { role: AccessClaims["role"]; sid: string };
  if (!payload.sub || !payload.jti || !payload.sid || !payload.role) {
    throw new Error("Invalid access token claims");
  }
  return { sub: payload.sub, role: payload.role, sid: payload.sid, jti: payload.jti };
}
