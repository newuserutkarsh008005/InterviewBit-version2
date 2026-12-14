import type { Request, RequestHandler } from "express";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function secureCookieOptions(env: { COOKIE_DOMAIN?: string; COOKIE_SECURE: "true" | "false"; COOKIE_SAMESITE: "lax" | "strict" | "none" }) {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE === "true",
    sameSite: env.COOKIE_SAMESITE,
    domain: env.COOKIE_DOMAIN || undefined,
    path: "/"
  };
}

function signCsrf(secret: string, nonce: string): string {
  return `${nonce}.${createHmac("sha256", secret).update(nonce).digest("base64url")}`;
}

export function csrfTokenMiddleware(secret: string): RequestHandler {
  return (req, res) => {
    const nonce = randomBytes(32).toString("base64url");
    res.cookie("csrf_token", signCsrf(secret, nonce), {
      ...secureCookieOptions({ COOKIE_SECURE: process.env.COOKIE_SECURE === "true" ? "true" : "false", COOKIE_SAMESITE: (process.env.COOKIE_SAMESITE as "lax" | "strict" | "none") || "lax" }),
      httpOnly: false
    });
    res.json({ data: { csrfToken: signCsrf(secret, nonce) } });
  };
}

export function requireCsrf(secret: string): RequestHandler {
  return (req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    const cookieValue = req.cookies?.csrf_token;
    const headerValue = req.get("x-csrf-token");
    if (!cookieValue || !headerValue || cookieValue !== headerValue) {
      res.status(403).json({ error: { code: "CSRF_TOKEN_INVALID", message: "Invalid CSRF token" } });
      return;
    }
    const dot = cookieValue.lastIndexOf(".");
    if (dot < 1) {
      res.status(403).json({ error: { code: "CSRF_TOKEN_INVALID", message: "Invalid CSRF token" } });
      return;
    }
    const nonce = cookieValue.slice(0, dot);
    const signature = cookieValue.slice(dot + 1);
    const expected = createHmac("sha256", secret).update(nonce).digest("base64url");
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      res.status(403).json({ error: { code: "CSRF_TOKEN_INVALID", message: "Invalid CSRF token" } });
      return;
    }
    next();
  };
}
