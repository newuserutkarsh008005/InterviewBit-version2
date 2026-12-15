import { describe, expect, it } from "vitest";
import { evaluate, LADDERS, lastDays, totalEarned, type Facts } from "./milestones.ts";

const none: Facts = { solved: 0, hardSolved: 0, acceptedSubmissions: 0, currentStreak: 0, bestStreak: 0, interviews: 0, ratedInterviews: 0, topicsMastered: 0, topicsExplored: 0, focusSessions: 0, stressSessions: 0 };

describe("milestones", () => {
  it("awards nothing to someone with no activity", () => {
    const rows = evaluate(none);
    expect(totalEarned(rows).earned).toBe(0);
    expect(rows.every((r) => r.next !== null && r.progress === 0)).toBe(true);
  });
  it("marks a tier earned exactly when the figure meets its target", () => {
    const solved = (n: number) => evaluate({ ...none, solved: n }).find((r) => r.id === "solved")!;
    expect(solved(4).tiers.map((t) => t.earned)).toEqual([true, false, false, false, false, false]);
    expect(solved(5).earned).toBe(2);
    expect(solved(5).next).toBe(10);
    expect(solved(100).next).toBeNull();
    expect(solved(100).progress).toBe(1);
  });
  it("shows progress between the last earned tier and the next", () => {
    expect(evaluate({ ...none, solved: 7 }).find((r) => r.id === "solved")!.progress).toBeCloseTo(0.4); // 5 -> 10
    expect(evaluate({ ...none, solved: 3 }).find((r) => r.id === "solved")!.progress).toBeCloseTo(2 / 4); // 1 -> 5
  });
  it("ignores impossible values and every ladder has ascending tiers and a stated rule", () => {
    expect(evaluate({ ...none, solved: -4 }).find((r) => r.id === "solved")!.earned).toBe(0);
    for (const l of LADDERS) { expect([...l.tiers].sort((a, b) => a - b)).toEqual(l.tiers); expect(l.rule.length).toBeGreaterThan(10); expect(Object.keys(none)).toContain(l.id); }
  });
  it("totals earned against available tiers", () => {
    const t = totalEarned(evaluate({ ...none, solved: 10, bestStreak: 3 }));
    expect(t.earned).toBe(4); // 1,5,10 solved + 3-day streak
    expect(t.total).toBe(LADDERS.reduce((n, l) => n + l.tiers.length, 0));
  });
  it("builds a UTC day strip ending today", () => {
    const days = lastDays(3, new Set(["2026-12-14"]), new Date("2026-12-15T23:30:00Z"));
    expect(days).toEqual([{ date: "2026-12-13", active: false }, { date: "2026-12-14", active: true }, { date: "2026-12-15", active: false }]);
  });
});
