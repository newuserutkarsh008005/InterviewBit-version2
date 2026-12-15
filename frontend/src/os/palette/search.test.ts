import { describe, expect, it } from "vitest";
import { rank } from "./search.ts";

const entries = [
  { id: "1", label: "Problem Explorer", hint: "App" },
  { id: "2", label: "Reverse Linked List", hint: "Problem", keywords: "easy" },
  { id: "3", label: "Code Studio", hint: "App", keywords: "editor" },
];

describe("search", () => {
  it("lists everything when empty, in order", () => expect(rank(entries, "").map((e) => e.id)).toEqual(["1", "2", "3"]));
  it("needs every word and prefers label matches", () => {
    expect(rank(entries, "linked easy").map((e) => e.id)).toEqual(["2"]);
    expect(rank(entries, "editor").map((e) => e.id)).toEqual(["3"]);
    expect(rank(entries, "st")[0]!.id).toBe("3");
    expect(rank(entries, "zzz")).toEqual([]);
  });
});
