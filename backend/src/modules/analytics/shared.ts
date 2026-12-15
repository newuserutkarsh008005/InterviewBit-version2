import type { PrismaClient } from "../../generated/prisma/client.js";
import { difficultyOf, readQuestions, taxonomyOf } from "../questions/bank.js";
import { breakdown, loadAttempts } from "./activity.js";

/** Confidence in a figure that rests on `n` questions: 0 with none, approaching 1 as evidence grows. */
export const confidence = (n: number) => Math.round((n / (n + 3)) * 100) / 100;

// Past attempts keep their topic even if a question is later unpublished.
export async function userGroups(prisma: PrismaClient, userId: string) {
  const [attempts, records] = await Promise.all([loadAttempts(prisma, userId), readQuestions(prisma)]);
  return {
    attempts, records,
    topics: breakdown(attempts, records, (record) => taxonomyOf(record).topic.slug),
    subtopics: breakdown(attempts, records, (record) => taxonomyOf(record).subtopic.slug),
    patterns: breakdown(attempts, records, (record) => taxonomyOf(record).pattern.slug),
    difficulties: breakdown(attempts, records, difficultyOf)
  };
}
