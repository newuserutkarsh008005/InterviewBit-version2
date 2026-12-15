import type { Response } from "express";
import { fail } from "../../common/http.js";

/** A refusal with a status and a stable code; routes turn it into a normal error response. */
export class AdminError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) { super(message); }
}

export const respond = (res: Response, error: unknown) => {
  if (error instanceof AdminError) return void fail(res, error.status, error.code, error.message, error.details);
  throw error;
};

/** Wraps an async handler so an AdminError becomes a response and anything else goes to Express. */
export const handler = (work: (req: any, res: Response) => Promise<unknown>) => async (req: any, res: Response, next: (error?: unknown) => void) => {
  try { await work(req, res); } catch (error) { if (error instanceof AdminError) return respond(res, error); next(error); }
};
