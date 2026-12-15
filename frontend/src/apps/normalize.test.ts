import { expect, it } from "vitest";
import { toQuestion } from "./normalize.ts";

it("accepts both server shapes for topics and sample input", () => {
  const old = toQuestion({ topic: "linked-list", visibleTests: [{ category: "EDGE", stdin: { values: [] } }] });
  expect(old.topic).toEqual({ name: "linked-list" });
  expect(old.visibleTests![0]!.stdin).toBe('{"values":[]}');
  expect(toQuestion({ topic: { name: "Arrays" }, visibleTests: [{ category: "EDGE", stdin: "[1]" }] }).visibleTests![0]!.stdin).toBe("[1]");
});
