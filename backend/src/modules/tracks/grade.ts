/* Pure checking and scoring rules for the learning modes. */
export type GradedType = "SINGLE_CHOICE" | "MULTI_CHOICE" | "NUMERIC";
/** A choice answer is a list of option numbers from 0; a numeric answer is the number as typed. */
export type Response = number[] | string;

/** "12", "-3.5", "1,200" or "3/4". Null when it is not a number. */
export function toNumber(text: string): number | null {
  const clean = text.replace(/[,\s%]/g, "");
  const part = /^-?(\d+(\.\d*)?|\.\d+)$/;
  const [top, bottom, extra] = clean.split("/");
  if (extra !== undefined || !part.test(top ?? "")) return null;
  if (bottom === undefined) return Number(top);
  return part.test(bottom) && Number(bottom) !== 0 ? Number(top) / Number(bottom) : null;
}

export function isCorrect(type: GradedType, answer: unknown, response: Response): boolean {
  if (type === "NUMERIC") {
    const expected = toNumber(String(answer)), given = typeof response === "string" ? toNumber(response) : null;
    // two decimal places is what a candidate is normally asked for
    return expected !== null && given !== null && Math.abs(expected - given) <= 0.005 + 1e-9;
  }
  if (!Array.isArray(response) || !Array.isArray(answer)) return false;
  const given = new Set(response);
  return given.size === answer.length && (answer as number[]).every((n) => given.has(n));
}

export const RATING_BY_DIFFICULTY = { EASY: 1000, MEDIUM: 1300, HARD: 1600 } as const;

/** Elo-style: the further the result is from what was expected, the more the rating moves. */
export function ratingChange(userRating: number, itemRating: number, correct: boolean): number {
  const expected = 1 / (1 + 10 ** ((itemRating - userRating) / 400));
  const next = Math.min(3000, Math.max(100, userRating + Math.round(24 * ((correct ? 1 : 0) - expected))));
  return next - userRating;
}
