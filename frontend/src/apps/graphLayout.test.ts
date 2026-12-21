import { describe, expect, it } from "vitest";
import { layoutGraph } from "./graphLayout.ts";

const q = (slug: string, topic: string) => ({ slug, title: slug, difficulty: "Easy", topic: { name: topic } });

describe("knowledge graph layout", () => {
  const data = [q("a", "Arrays"), q("b", "Arrays"), q("c", "Trees")];

  it("links every problem to its topic, one per row", () => {
    const { nodes } = layoutGraph(data, new Set());
    expect(nodes.filter((n) => n.slug).map((n) => n.parent)).toEqual(["topic:Arrays", "topic:Arrays", "topic:Trees"]);
    expect(new Set(nodes.filter((n) => n.slug).map((n) => n.y)).size).toBe(3);
    expect(nodes.find((n) => n.id === "topic:Arrays")!.count).toBe(2);
  });

  it("hides a closed topic's problems but keeps its count", () => {
    const { nodes } = layoutGraph(data, new Set(["Arrays"]));
    expect(nodes.filter((n) => n.slug).map((n) => n.slug)).toEqual(["c"]);
    expect(nodes.find((n) => n.id === "topic:Arrays")!.count).toBe(2);
  });

  it("lists topics in study order, with unknown ones last", () => {
    const { nodes } = layoutGraph([q("g", "Graphs"), q("z", "Zebra"), q("t", "Trees"), q("a", "Arrays")], new Set());
    expect(nodes.filter((n) => n.id.startsWith("topic:")).map((n) => n.label)).toEqual(["Arrays", "Trees", "Graphs", "Zebra"]);
  });

  it("is empty with no problems", () => expect(layoutGraph([], new Set()).nodes).toEqual([]));
});
