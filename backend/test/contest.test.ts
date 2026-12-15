import { describe, expect, it } from "vitest";
import { standings } from "../src/modules/contests/scoring.js";

const start = new Date("2026-01-01T10:00:00Z");
const at = (minutes: number) => new Date(start.getTime() + minutes * 60_000);
const sub = (userId: string, questionSlug: string, verdict: string, minutes: number, status = "COMPLETED") => ({ userId, questionSlug, verdict, status, createdAt: at(minutes) });
const problems = [{ position: 1, questionSlug: "a", points: 100 }, { position: 2, questionSlug: "b", points: 200 }];
const attempts = ["u1", "u2", "u3", "u4"].map((userId) => ({ userId, startedAt: start }));

describe("contest scoring", () => {
  const result = standings(problems, attempts, [
    sub("u1", "a", "WRONG_ANSWER", 5), sub("u1", "a", "COMPILATION_ERROR", 6), sub("u1", "a", "ACCEPTED", 20), sub("u1", "a", "ACCEPTED", 30),
    sub("u2", "b", "ACCEPTED", 40), sub("u2", "a", "ACCEPTED", 10),
    sub("u3", "b", "ACCEPTED", 25), sub("u3", "a", "ACCEPTED", 15),
    sub("u4", "a", "INTERNAL_ERROR", 1, "FAILED"), sub("u4", "a", "ACCEPTED", 2)
  ]);
  const byUser = Object.fromEntries(result.map((row) => [row.userId, row]));

  it("counts earlier failures as penalties, but not compile or internal errors, and ignores later acceptances", () => {
    expect(byUser.u1).toMatchObject({ score: 100, penaltyMin: 20 + 5, solved: 1 });
    expect(byUser.u1!.problems[0]).toMatchObject({ wrongAttempts: 1, acceptedAtSec: 1200 });
    expect(byUser.u4).toMatchObject({ score: 100, penaltyMin: 2 });
  });

  it("ranks by score, then penalty, then earlier last acceptance", () => {
    expect(result.map((row) => [row.userId, row.rank])).toEqual([["u3", 1], ["u2", 2], ["u4", 3], ["u1", 4]]);
    expect(byUser.u3!.penaltyMin).toBe(40);
    expect(byUser.u2!.penaltyMin).toBe(50);
  });

  it("lists a participant with no accepted solution after those with one", () => {
    const rows = standings(problems, attempts.slice(0, 2), [sub("u1", "a", "WRONG_ANSWER", 3)]);
    expect(rows.map((row) => [row.userId, row.score, row.rank])).toEqual([["u1", 0, 1], ["u2", 0, 2]]);
  });
});
