import { describe, expect, it } from "vitest";
import { CONTEST_RATING, rateContest, type ContestEntrant } from "../src/modules/intelligence/rating/contest.js";

const e = (userId: string, rating: number, score: number, penaltyMin = 0): ContestEntrant => ({ userId, rating, score, penaltyMin });
const by = (changes: NonNullable<ReturnType<typeof rateContest>>) => Object.fromEntries(changes.map((c) => [c.userId, c]));

describe("contest-rating-v1.0", () => {
  it("rates nothing for a lone entrant or when nobody solved a problem", () => {
    expect(rateContest([e("a", 1200, 100)])).toBeNull();
    expect(rateContest([])).toBeNull();
    expect(rateContest([e("a", 1200, 0), e("b", 1400, 0)])).toBeNull();
  });

  it("raises the winner and lowers the loser between equals, by the same amount", () => {
    const r = by(rateContest([e("a", 1200, 200), e("b", 1200, 100), e("c", 1200, 100, 5), e("d", 1200, 0), e("e", 1200, 0), e("f", 1200, 0)])!);
    expect(r.a!.delta).toBeGreaterThan(0);
    expect(r.f!.delta).toBeLessThan(0);
    expect(r.a!.rank).toBe(1);
    expect(r.b!.rank).toBeLessThan(r.c!.rank);          // same score, fewer penalty minutes
    expect(r.d!.rank).toBe(r.e!.rank);                  // same score and penalty share a rank
    expect(r.d!.delta).toBe(r.e!.delta);
  });

  it("is close to zero-sum for a field of equals", () => {
    const changes = rateContest([1, 2, 3, 4, 5, 6].map((i) => e(`u${i}`, 1500, 700 - i * 100, i)))!;
    expect(Math.abs(changes.reduce((n, c) => n + c.delta, 0))).toBeLessThanOrEqual(changes.length);
  });

  it("rewards beating stronger people more than beating weaker ones, and punishes losing to weaker ones more", () => {
    const upset = by(rateContest([e("low", 1000, 300), e("high", 1800, 100), e("x", 1400, 0), e("y", 1400, 0), e("z", 1400, 0), e("w", 1400, 0)])!);
    const expected = by(rateContest([e("high", 1800, 300), e("low", 1000, 100), e("x", 1400, 0), e("y", 1400, 0), e("z", 1400, 0), e("w", 1400, 0)])!);
    expect(upset.low!.delta).toBeGreaterThan(expected.high!.delta);
    expect(upset.high!.delta).toBeLessThan(expected.low!.delta);
  });

  it("counts a small contest for less, and never moves anyone past the limit or outside 400..3000", () => {
    const two = rateContest([e("a", 1200, 100), e("b", 1200, 0)])!;
    const six = rateContest([e("a", 1200, 100), e("b", 1200, 0), e("c", 1200, 0, 1), e("d", 1200, 0, 2), e("e", 1200, 0, 3), e("f", 1200, 0, 4)])!;
    expect(two[0]!.delta).toBeLessThan(six[0]!.delta);
    for (const c of rateContest([e("a", 400, 500), e("b", 3000, 0), e("c", 3000, 0), e("d", 3000, 0), e("e", 3000, 0), e("f", 3000, 0)])!) {
      expect(Math.abs(c.delta)).toBeLessThanOrEqual(CONTEST_RATING.maxChange);
      expect(c.ratingAfter).toBeGreaterThanOrEqual(400); expect(c.ratingAfter).toBeLessThanOrEqual(3000);
      expect(c.delta).toBe(c.ratingAfter - c.ratingBefore);
    }
  });

  it("is deterministic and independent of the order people are listed in", () => {
    const field = [e("a", 1500, 300, 10), e("b", 1300, 200), e("c", 1700, 200, 4), e("d", 1100, 0)];
    expect(rateContest(field)).toEqual(rateContest(field));
    expect(by(rateContest([...field].reverse())!)).toEqual(by(rateContest(field)!));
  });
});
