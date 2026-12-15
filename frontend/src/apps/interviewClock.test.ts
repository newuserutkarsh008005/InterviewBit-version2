import { describe, expect, it } from "vitest";
import { clock, currentIndex, remainingNow, usedShare } from "./interviewClock.ts";

describe("interview clock", () => {
  it("counts down locally only while running", () => {
    expect(remainingNow(600, 3600, "ACTIVE", 1_000, 11_500)).toBe(590);
    expect(remainingNow(600, 3600, "ACTIVE", 1_000, 1_000_000)).toBe(0);
    expect(remainingNow(600, 3600, "PAUSED", 1_000, 99_000)).toBe(600); // a pause stops the server's clock
    expect(remainingNow(null, 3600, "CREATED", 0, 99_000)).toBe(3600);
    expect(remainingNow(null, 3600, "COMPLETED", 0, 0)).toBeNull();
  });

  it("formats and measures", () => {
    expect(clock(65)).toBe("01:05");
    expect(clock(3725)).toBe("1:02:05");
    expect(clock(null)).toBe("--:--");
    expect(usedShare(900, 3600)).toBeCloseTo(0.75);
    expect(usedShare(null, 3600)).toBe(0);
  });

  it("finds the question being worked on the way the server does", () => {
    const items = [
      { startedAt: "a", finishedAt: "b", status: "SOLVED" },
      { startedAt: "c", finishedAt: null, status: "IN_PROGRESS" },
      { startedAt: null, finishedAt: null, status: "PENDING" },
    ];
    expect(currentIndex(items)).toBe(1);
    expect(currentIndex([items[2]!])).toBe(-1);
  });
});
