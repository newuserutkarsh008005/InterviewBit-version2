import type { RequestHandler } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { guards } from "../../common/http.js";
import { requireRole } from "../auth/auth.middleware.js";

/** Every admin route: signed in, then the ADMIN role, then (for writes) the CSRF token. In that order, so a stranger learns nothing. */
export function adminGuards(prisma: PrismaClient, env: Environment): { read: RequestHandler[]; write: RequestHandler[] } {
  const { auth, csrf } = guards(prisma, env);
  return { read: [auth, requireRole("ADMIN")], write: [auth, requireRole("ADMIN"), csrf] };
}
