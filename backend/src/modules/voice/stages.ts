/*
 * The shape of a voice interview is decided here, not by the model: the model writes what the interviewer says, but how many turns each
 * stage gets, and when the coding problem is opened, follow fixed rules. That keeps every session comparable and bounds its cost.
 */
export const STAGES = ["INTRO", "RESUME", "ROLE", "CODING", "WRAPUP"] as const;
export type Stage = (typeof STAGES)[number];

/** Candidate answers in a stage before the interviewer may move on (`min`), and the most it can have (`max`). */
export const PLAN: Record<"INTRO" | "RESUME" | "ROLE", { min: number; max: number }> = {
  INTRO: { min: 1, max: 2 },
  RESUME: { min: 2, max: 4 },
  ROLE: { min: 2, max: 3 }
};

export const LEVELS = ["junior", "mid", "senior"] as const;
export type Level = (typeof LEVELS)[number];
/** The rating the coding problem aims for, by level. The same scale as the question ratings. */
export const TARGET_RATING: Record<Level, number> = { junior: 1300, mid: 1650, senior: 1950 };

const NEXT: Record<"INTRO" | "RESUME" | "ROLE", Stage> = { INTRO: "RESUME", RESUME: "ROLE", ROLE: "CODING" };

/** The stage after a candidate answer. `answers` counts the candidate's answers in `stage`, including this one. */
export function nextStage(stage: Stage, answers: number, modelWantsToMove: boolean): Stage {
  if (stage !== "INTRO" && stage !== "RESUME" && stage !== "ROLE") return stage;
  const { min, max } = PLAN[stage];
  return answers >= max || (answers >= min && modelWantsToMove) ? NEXT[stage] : stage;
}
