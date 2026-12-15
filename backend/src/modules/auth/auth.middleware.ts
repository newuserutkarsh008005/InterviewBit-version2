import type { Request, RequestHandler } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { hashToken } from "./crypto.js";
import { verifyAccessToken } from "./tokens.js";

export function requireAuth(prisma: PrismaClient, env: {
  JWT_ACCESS_SECRET?: string;
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;
}): RequestHandler {
  return async (req, res, next) => {
    try {
      const bearer = req.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
      const token = bearer ?? req.cookies?.access_token;
      if (!token) {
        res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Authentication required" } });
        return;
      }

      let claims;
      try {
        claims = verifyAccessToken(env, token);
      } catch {
        res.status(401).json({ error: { code: "INVALID_ACCESS_TOKEN", message: "Access token is invalid or expired" } });
        return;
      }
      const revoked = await prisma.revokedToken.findUnique({ where: { tokenHash: hashToken(token) } });
      if (revoked && revoked.expiresAt > new Date()) {
        res.status(401).json({ error: { code: "TOKEN_REVOKED", message: "Access token has been revoked" } });
        return;
      }

      const session = await prisma.refreshSession.findUnique({ where: { id: claims.sid } });
      if (!session || session.userId !== claims.sub || session.revokedAt || session.expiresAt <= new Date()) {
        res.status(401).json({ error: { code: "SESSION_REVOKED", message: "Session is no longer active" } });
        return;
      }

      const user = await prisma.user.findUnique({ where: { id: claims.sub } });
      if (!user || user.status !== "ACTIVE") {
        res.status(403).json({ error: { code: "ACCOUNT_UNAVAILABLE", message: "Account is unavailable" } });
        return;
      }

      req.user = user;
      next();
    } catch {
      res.status(503).json({ error: { code: "AUTH_UNAVAILABLE", message: "Could not verify the session; try again" } });
    }
  };
}

export function requireRole(...roles: Array<"CANDIDATE" | "ADMIN" | "INSTITUTION" | "EMPLOYER">): RequestHandler {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ error: { code: "FORBIDDEN", message: "Insufficient permissions" } });
      return;
    }
    next();
  };
}

export function requireOwnership(getOwnerId: (req: Request) => string | Promise<string>): RequestHandler {
  return async (req, res, next) => {
    try {
      const ownerId = await getOwnerId(req);
      if (!req.user || (req.user.role !== "ADMIN" && req.user.id !== ownerId)) {
        res.status(403).json({ error: { code: "FORBIDDEN", message: "Resource is not owned by this account" } });
        return;
      }
      next();
    } catch {
      res.status(404).json({ error: { code: "NOT_FOUND", message: "Resource not found" } });
    }
  };
}
