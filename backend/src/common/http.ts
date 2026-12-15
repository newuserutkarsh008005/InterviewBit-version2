import type { RequestHandler, Response } from "express";
import { z } from "zod";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { Environment } from "../config/environment.js";
import { requireAuth } from "../modules/auth/auth.middleware.js";
import { requireCsrf } from "../middleware/security.js";

export const fail = (res: Response, status: number, code: string, message: string, details?: unknown) =>
  void res.status(status).json({ error: { code, message, ...(details !== undefined && { details }) } });

/** Parses input, answering 400 itself when it is invalid. */
export function parse<T extends z.ZodType>(res: Response, schema: T, input: unknown): z.infer<T> | null {
  const parsed = schema.safeParse(input ?? {});
  if (parsed.success) return parsed.data;
  fail(res, 400, "INVALID_REQUEST", "Invalid request", parsed.error.issues);
  return null;
}

export const pageShape = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
};
export const pageQuery = z.object(pageShape);

export function paginate<T>(items: T[], page: number, limit: number) {
  return { items: items.slice((page - 1) * limit, page * limit), page, limit, total: items.length };
}

export const guards = (prisma: PrismaClient, env: Environment) => ({
  auth: requireAuth(prisma, env),
  csrf: requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me") as RequestHandler
});

/** Runs an authentication guard inline. False means it already answered the request (401 and so on). */
export function runGuard(guard: RequestHandler, req: Parameters<RequestHandler>[0], res: Response): Promise<boolean> {
  return new Promise((resolve) => {
    Promise.resolve(guard(req, res, () => resolve(true))).then(() => resolve(false), () => resolve(false));
  });
}

/**
 * True when a table or column from a not-yet-applied migration is missing. Covers the query builder (P2021, P2022) and raw SQL, which Prisma
 * reports as P2010 with the database's own code (42P01 table, 42703 column) nested in the driver error.
 */
export const isMissingSchema = (error: unknown) => {
  const code = (error as { code?: string })?.code;
  if (code === "P2021" || code === "P2022") return true;
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } })?.meta?.driverAdapterError?.cause;
  return code === "P2010" && (cause?.originalCode === "42P01" || cause?.originalCode === "42703");
};

export class FeatureUnavailableError extends Error {
  status = 503;
  code = "FEATURE_UNAVAILABLE";
}
