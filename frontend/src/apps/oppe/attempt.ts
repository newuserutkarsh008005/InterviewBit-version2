export type OppeQuestion = {
  slug: string; exam: string; section: number; problem: number; title: string; kind: "FUNCTION" | "PROGRAM";
  statement: string; starterCode: string; examples: Array<{ input: string; output: string; explanation?: string }>;
};
export type Score = { points: number; passed: number; total: number };
export type Attempt = { testId: string; slugs: string[]; minutes: number; startedAt: number; ended: boolean; scores: Record<string, Score> };

export const EXAMS: Record<string, string> = { JAN_2025: "January 2025", MAY_2025: "May 2025", ADMIN: "Added by the admin" };

export const secondsLeft = (attempt: Attempt, now = Date.now()) => Math.max(0, Math.ceil((attempt.startedAt + attempt.minutes * 60_000 - now) / 1000));
export const total = (attempt: Attempt) => Object.values(attempt.scores).reduce((sum, score) => sum + score.points, 0);

const key = (owner: string) => `ibos.oppe.v1:${owner}`;

export function load(owner: string): Attempt | null {
  try {
    const value = JSON.parse(localStorage.getItem(key(owner)) ?? "null") as Attempt | null;
    return value && Array.isArray(value.slugs) && value.scores && value.startedAt && value.minutes ? value : null;
  } catch { return null; }
}

export function save(owner: string, attempt: Attempt | null) {
  try {
    if (attempt) localStorage.setItem(key(owner), JSON.stringify(attempt));
    else localStorage.removeItem(key(owner));
  } catch { /* storage blocked: the attempt lasts as long as the window */ }
}
