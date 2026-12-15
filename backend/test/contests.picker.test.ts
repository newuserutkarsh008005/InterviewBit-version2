import { describe, expect, it } from "vitest";
import { pickProblems, tierCounts } from "../src/modules/contests/company-picker.js";

const q = (slug: string, difficulty: string, frequency: number, recency = "OLDER", url = `https://leetcode.com/problems/${slug}/`) => ({
  slug, title: slug, difficulty, sourceUrl: url, testCases: [{ position: 1, args: [1], expected: 1, isHidden: false }],
  companyDetails: [{ slug: "acme", name: "Acme", frequency, recency }]
}) as any;

describe("tierCounts", () => {
  it("mixes the tiers and always adds up", () => {
    expect(tierCounts(5)).toEqual({ EASY: 2, MEDIUM: 2, HARD: 1 });
    expect(tierCounts(2)).toEqual({ EASY: 1, MEDIUM: 1, HARD: 0 });
    expect(tierCounts(4)).toEqual({ EASY: 2, MEDIUM: 1, HARD: 1 });
    for (let n = 2; n <= 10; n++) expect(Object.values(tierCounts(n)).reduce((a, b) => a + b, 0)).toBe(n);
  });
});

describe("pickProblems", () => {
  const bank = [q("e1", "EASY", 90), q("e2", "EASY", 100), q("e3", "EASY", 10), q("m1", "MEDIUM", 80), q("m2", "MEDIUM", 70), q("h1", "HARD", 60), q("h2", "HARD", 95)];
  it("takes each tier's most-asked questions and orders easy to hard", () => {
    expect(pickProblems(bank, "acme", 5).map((p) => p.slug)).toEqual(["e2", "e1", "m1", "m2", "h2"]);
    expect(pickProblems(bank, "acme", 5).map((p) => p.points)).toEqual([100, 100, 200, 200, 300]);
  });
  it("is the same every time, whatever order the data comes in", () => {
    expect(pickProblems([...bank].reverse(), "acme", 5)).toEqual(pickProblems(bank, "acme", 5));
  });
  it("breaks ties by recency, then name", () => {
    const tied = [q("b", "EASY", 50, "OLDER"), q("a", "EASY", 50, "LAST_30_DAYS"), q("c", "EASY", 50, "LAST_30_DAYS")];
    expect(pickProblems(tied, "acme", 3).map((p) => p.slug)).toEqual(["a", "c", "b"]);
  });
  it("fills a thin tier from the company's other most-asked questions", () => {
    const onlyEasy = [q("e1", "EASY", 90), q("e2", "EASY", 80), q("e3", "EASY", 70), q("e4", "EASY", 60)];
    expect(pickProblems(onlyEasy, "acme", 4).map((p) => p.slug)).toEqual(["e1", "e2", "e3", "e4"]);
  });
  it("never uses the same LeetCode problem twice, skips questions without tests, and returns fewer when it must", () => {
    const dup = [q("two-sum", "EASY", 100, "OLDER", "https://leetcode.com/problems/two-sum/"), q("two-sum-hashing", "EASY", 99, "OLDER", "https://leetcode.com/problems/two-sum/"), { ...q("no-tests", "EASY", 98), testCases: [] }];
    expect(pickProblems(dup, "acme", 3).map((p) => p.slug)).toEqual(["two-sum"]);
    expect(pickProblems(bank, "other-company", 3)).toEqual([]);
  });
});
