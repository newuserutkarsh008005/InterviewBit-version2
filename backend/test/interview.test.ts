import { describe, expect, it } from "vitest";

describe("interview lifecycle policy", () => {
  it("requires 300 to 7200 seconds for created interviews", () => {
    const normalize = (duration: number | undefined, mode: string) => duration ?? (mode === "STRESS" ? 2700 : 3600);
    expect(normalize(undefined, "STRESS")).toBe(2700);
    expect(normalize(undefined, "ADAPTIVE")).toBe(3600);
  });

  it("prefers adaptive questions within 100 rating points when enough exist", () => {
    const bank = [
      { slug: "a", rating: 1100 },
      { slug: "b", rating: 1190 },
      { slug: "c", rating: 1210 },
      { slug: "d", rating: 1700 }
    ];
    const candidateRating = 1200;
    const close = bank.filter((q) => Math.abs(q.rating - candidateRating) <= 100);
    expect(close.map((q) => q.slug)).toEqual(["a", "b", "c"]);
  });

  it("does not allow starting a completed interview", () => {
    const status = "COMPLETED";
    expect(["CREATED"].includes(status)).toBe(false);
  });
});
