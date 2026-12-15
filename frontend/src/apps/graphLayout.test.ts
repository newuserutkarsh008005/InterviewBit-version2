import { describe, expect, it } from "vitest";
import { layoutGraph } from "./graphLayout.ts";

const q = (slug: string, topic: string) => ({ slug, title: slug, difficulty: "Easy", topic: { name: topic } });

describe("knowledge graph layout", () => {
  const data = [q("a", "Lists"), q("b", "Lists"), q("c", "Trees")];

  it("links every problem to its topic, one per row", () => {
    const { nodes } = layoutGraph(data, new Set());
    expect(nodes.filter((n) => n.slug).map((n) => n.parent)).toEqual(["topic:Lists", "topic:Lists", "topic:Trees"]);
    expect(new Set(nodes.filter((n) => n.slug).map((n) => n.y)).size).toBe(3);
    expect(nodes.find((n) => n.id === "topic:Lists")!.count).toBe(2);
  });

  it("hides a closed topic's problems but keeps its count", () => {
    const { nodes } = layoutGraph(data, new Set(["Lists"]));
    expect(nodes.filter((n) => n.slug).map((n) => n.slug)).toEqual(["c"]);
    expect(nodes.find((n) => n.id === "topic:Lists")!.count).toBe(2);
  });

  it("is empty with no problems", () => expect(layoutGraph([], new Set()).nodes).toEqual([]));
});
