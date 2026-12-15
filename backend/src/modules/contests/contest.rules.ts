/* Rules shared by the candidate-facing contest routes and the administrator's contest manager. */
import type { PrismaClient } from "../../generated/prisma/client.js";
import { findActive, testsFromRecord } from "../questions/bank.js";

export type ContestDraft = { startsAt: Date; endsAt: Date; durationSec: number; problems: Array<{ questionSlug: string; points: number }> };

/** The reason a contest cannot be saved or published as described, or null when it can. */
export async function contestProblem(prisma: PrismaClient, body: ContestDraft): Promise<string | null> {
  if (body.endsAt <= body.startsAt) return "endsAt must be after startsAt";
  if (body.durationSec > (body.endsAt.getTime() - body.startsAt.getTime()) / 1000) return "durationSec cannot exceed the contest window";
  if (new Set(body.problems.map((item) => item.questionSlug)).size !== body.problems.length) return "A question can appear only once";
  for (const { questionSlug } of body.problems) {
    const record = await findActive(prisma, questionSlug);
    if (!record || !testsFromRecord(record).length) return `Question ${questionSlug} is not available for judging`;
  }
  return null;
}

export const contestPhase = (contest: { startsAt: Date; endsAt: Date }, now = new Date()) => now < contest.startsAt ? "upcoming" : now < contest.endsAt ? "active" : "ended";
