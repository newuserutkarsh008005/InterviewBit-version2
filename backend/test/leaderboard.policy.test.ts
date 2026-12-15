import { describe, expect, it } from "vitest";
import { anonymousName, checkName, nameKey } from "../src/modules/leaderboard/policy.js";

describe("leaderboard names", () => {
  it("accepts ordinary names and tidies spacing", () => {
    expect(checkName("  Ada   Lovelace ")).toEqual({ ok: true, name: "Ada Lovelace", key: "adalovelace" });
    expect(checkName("code_ninja-42")).toMatchObject({ ok: true });
    expect(checkName("Zed")).toMatchObject({ ok: true });
  });

  it("refuses names that are too short or long, or contain other characters", () => {
    for (const bad of ["ab", "a".repeat(25), "-leading", "trailing-", "emoji 😀 name", "semi;colon", "<script>", ""]) {
      expect(checkName(bad), bad).toMatchObject({ ok: false });
    }
  });

  it("refuses names that look like staff, like the anonymous codes, or like contact details", () => {
    for (const bad of ["Admin", "ADMINISTRATOR", "Support Team", "InterviewBit Official", "Candidate-1a2b3c", "candidate 7", "me@example.com", "www.site", "see http x", "name.com"]) {
      expect(checkName(bad), bad).toMatchObject({ ok: false });
    }
  });

  it("treats look-alike names as the same name", () => {
    expect(nameKey("Ada_L")).toBe(nameKey("ada l"));
    expect(nameKey("Ada.L")).toBe(nameKey("ADA-L"));
    expect(nameKey("AdaL")).toBe(nameKey("ada_l"));
  });

  it("gives everyone a stable anonymous name that reveals nothing about them", () => {
    const id = "6dd3635c-6d39-4801-b2f1-aaaaaaaaaaaa";
    expect(anonymousName(id)).toMatch(/^Candidate-[0-9a-f]{6}$/);
    expect(anonymousName(id)).toBe(anonymousName(id));
    expect(anonymousName(id)).not.toBe(anonymousName("6dd3635c-6d39-4801-b2f1-bbbbbbbbbbbb"));
    expect(anonymousName(id)).not.toContain("6dd3635c");
    // The anonymous codes themselves are not claimable as chosen names.
    expect(checkName(anonymousName(id))).toMatchObject({ ok: false });
  });
});
