import type { Prisma } from "../../generated/prisma/client.js";
import { ratingChange, type Response } from "./grade.js";

type NewAttempt = { userId: string; trackId: string; itemId: string; itemRating: number; response: Response; correct: boolean; idempotencyKey: string; timeSpentSec?: number; paperSessionId?: string };

/** Stores one answer. Only the first answer a user ever gives to an item moves their rating, so repeating cannot farm it. */
export async function recordAttempt(tx: Prisma.TransactionClient, input: NewAttempt) {
  const { userId, trackId, itemId, itemRating, response, correct } = input;
  const where = { userId_trackId: { userId, trackId } };
  await tx.trackRating.createMany({ data: { userId, trackId }, skipDuplicates: true });
  // holds other answers from the same person in this mode until this one is written
  await tx.$queryRaw`SELECT 1 FROM "TrackRating" WHERE "userId" = ${userId}::uuid AND "trackId" = ${trackId}::uuid FOR UPDATE`;
  const before = await tx.attempt.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey: input.idempotencyKey } } });
  const current = (await tx.trackRating.findUniqueOrThrow({ where })).rating;
  if (before) return { attempt: before, rating: current };

  const first = !(await tx.attempt.findFirst({ where: { userId, itemId }, select: { id: true } }));
  const delta = first ? ratingChange(current, itemRating, correct) : null;
  const attempt = await tx.attempt.create({
    data: { userId, itemId, response, correct, idempotencyKey: input.idempotencyKey, timeSpentSec: input.timeSpentSec ?? 0, paperSessionId: input.paperSessionId ?? null, ratingDelta: delta }
  });
  if (delta) await tx.trackRating.update({ where, data: { rating: current + delta } });
  return { attempt, rating: current + (delta ?? 0) };
}
