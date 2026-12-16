import { describe, expect, it } from "vitest";
import { buildWeeks, levelFor, shift, skillLevel } from "./calendar.ts";
import type { ActivityDay } from "../../services/profile.ts";

const day = (date: string, total: number, extra: Partial<ActivityDay> = {}): ActivityDay => ({ date, total, accepted: 0, practice: total, interview: 0, contest: 0, mock: 0, voice: 0, newlySolved: 0, ratingDelta: 0, ...extra });

describe("activity calendar layout", () => {
  it("starts weeks on Monday, pads the edges with nothing, and covers every day once", () => {
    const { weeks } = buildWeeks([], "2026-03-04", "2026-03-18"); // Wed .. Wed
    expect(weeks.length).toBe(3);
    expect(weeks[0]!.slice(0, 2)).toEqual([null, null]); expect(weeks[0]![2]!.date).toBe("2026-03-04");
    const dates = weeks.flat().filter(Boolean).map((c) => c!.date);
    expect(dates.length).toBe(15); expect(new Set(dates).size).toBe(15); expect(dates.at(-1)).toBe("2026-03-18");
    expect(weeks.at(-1)!.slice(3)).toEqual([null, null, null, null]);
  });
  it("scales colour to the person's own busiest day", () => {
    expect([0, 1, 5, 6, 9, 10].map((n) => levelFor(n, 10))).toEqual([0, 1, 2, 3, 4, 4]);
    expect(levelFor(3, 0)).toBe(0);
    const { weeks, max } = buildWeeks([day("2026-03-04", 2), day("2026-03-05", 8)], "2026-03-02", "2026-03-08");
    expect(max).toBe(8); expect(weeks[0]![2]!.level).toBe(1); expect(weeks[0]![3]!.level).toBe(4); expect(weeks[0]![0]!.level).toBe(0);
  });
  it("counts voice and mock interview days as active", () => {
    const { weeks } = buildWeeks([day("2026-03-02", 0, { voice: 1 })], "2026-03-02", "2026-03-02");
    expect(weeks[0]![0]!.level).toBeGreaterThan(0);
  });
  it("labels each month once, at the first week it appears", () => {
    const { months } = buildWeeks([], "2026-01-26", "2026-03-15");
    expect(months.map((m) => m.label)).toEqual(["Jan", "Feb", "Mar"]); expect(months[0]!.week).toBe(0);
  });
  it("moves a day or a week at a time across month ends", () => {
    expect(shift("2026-02-28", 1)).toBe("2026-03-01"); expect(shift("2026-03-01", -7)).toBe("2026-02-22");
  });
  it("grades a skill cell by how much of what was tried was solved", () => {
    expect([skillLevel(0, 0), skillLevel(5, 5), skillLevel(5, 3), skillLevel(5, 2), skillLevel(5, 0)]).toEqual([0, 4, 3, 2, 1]);
  });
});
