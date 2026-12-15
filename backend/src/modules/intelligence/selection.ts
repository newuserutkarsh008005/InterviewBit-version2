/*
 * selection-v2: deterministic ordering of candidate questions. No model, no randomness.
 * 1. questions not seen before, 2. weak patterns or topics, 3. rating closest to the target, 4. slug.
 */
import { taxonomyOf } from "../questions/bank.js";

export const SELECTION_POLICY = "selection-v2";

export type SelectionContext = { targetRating: number; seen: Set<string>; weak: Set<string> };

export function explainChoice(record: any, context: SelectionContext) {
  const { topic, pattern } = taxonomyOf(record);
  return {
    seenBefore: context.seen.has(record.slug),
    targetsWeakArea: context.weak.has(pattern.slug) || context.weak.has(topic.slug),
    ratingDistance: Math.abs((record.rating ?? 1200) - context.targetRating)
  };
}

export function rankQuestions<T extends { slug: string }>(records: T[], context: SelectionContext): T[] {
  return records
    .map((record) => ({ record, why: explainChoice(record, context) }))
    .sort((a, b) => Number(a.why.seenBefore) - Number(b.why.seenBefore)
      || Number(b.why.targetsWeakArea) - Number(a.why.targetsWeakArea)
      || a.why.ratingDistance - b.why.ratingDistance
      || a.record.slug.localeCompare(b.record.slug))
    .map(({ record }) => record);
}
