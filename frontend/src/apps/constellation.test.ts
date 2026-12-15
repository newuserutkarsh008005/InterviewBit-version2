import { describe, expect, it } from "vitest";
import { buildMap, matches, pathPoints, percent, related, toneOf, visualFor } from "./constellation.ts";
import type { Graph, GraphNode } from "../services/knowledge.ts";

const node = (id: string, label: string, extra: Partial<GraphNode> = {}): GraphNode => ({ id, type: id.split(":")[0] as GraphNode["type"], slug: id.split(":")[1]!, label, ...extra });
function sample(): Graph {
  const nodes = [
    node("topic:arrays", "Arrays"), node("topic:hashing", "Hashing"), node("topic:strings", "Strings"),
    node("subtopic:pairs", "Pair lookups"), node("subtopic:freq", "Frequency"),
    node("pattern:two-pointers", "Two Pointers", { topic: "arrays" }), node("pattern:frequency-counting", "Frequency Counting", { topic: "hashing" }), node("pattern:complement", "Complement Lookup", { topic: "hashing" }),
    node("question:a", "A", { difficulty: "EASY", rating: 900 }), node("question:b", "B", { difficulty: "MEDIUM", rating: 1200 }), node("question:c", "C", { difficulty: "HARD", rating: 1500 }),
  ];
  const edges = [
    { from: "topic:arrays", to: "pattern:two-pointers", type: "CONTAINS" }, { from: "topic:hashing", to: "pattern:frequency-counting", type: "CONTAINS" }, { from: "topic:strings", to: "pattern:frequency-counting", type: "CONTAINS" },
    { from: "topic:hashing", to: "pattern:complement", type: "CONTAINS" },
    { from: "topic:hashing", to: "subtopic:pairs", type: "CONTAINS" }, { from: "topic:hashing", to: "subtopic:freq", type: "CONTAINS" },
    { from: "subtopic:pairs", to: "question:a", type: "CONTAINS" }, { from: "subtopic:pairs", to: "question:b", type: "CONTAINS" }, { from: "subtopic:freq", to: "question:c", type: "CONTAINS" },
    { from: "question:a", to: "pattern:complement", type: "USES_PATTERN" }, { from: "question:b", to: "pattern:frequency-counting", type: "USES_PATTERN" }, { from: "question:c", to: "pattern:frequency-counting", type: "USES_PATTERN" },
  ] as Graph["edges"];
  return { nodes, edges, edgeTypesAvailable: ["CONTAINS", "USES_PATTERN"], personal: false };
}

describe("buildMap", () => {
  const g = sample();
  const m = buildMap(g);
  it("places topics and patterns from the server's graph", () => {
    expect(m.topics.map((t) => t.label)).toEqual(["Arrays", "Hashing", "Strings"]);
    expect(m.patterns).toHaveLength(3);
    for (const n of [...m.topics, ...m.patterns]) { expect(Number.isFinite(n.x)).toBe(true); expect(Number.isFinite(n.y)).toBe(true); }
  });
  it("is deterministic", () => { expect(buildMap(sample()).patterns.map((p) => [p.id, p.x, p.y])).toEqual(m.patterns.map((p) => [p.id, p.x, p.y])); });
  it("connects a pattern to every topic that contains it, which is where cross-topic links come from", () => {
    expect(m.byId.get("pattern:frequency-counting")!.topics.sort()).toEqual(["topic:hashing", "topic:strings"]);
    expect(m.links.filter((l) => l.to === "pattern:frequency-counting").map((l) => l.from).sort()).toEqual(["topic:hashing", "topic:strings"]);
    expect(m.byId.get("pattern:two-pointers")!.topics).toEqual(["topic:arrays"]);
  });
  it("collects problems under topics, subtopics and patterns, easiest rated first", () => {
    expect(m.problems.get("topic:hashing")!.map((q) => q.label)).toEqual(["A", "B", "C"]);
    expect(m.problems.get("pattern:frequency-counting")!.map((q) => q.label)).toEqual(["B", "C"]);
    expect(m.subtopics.get("topic:hashing")!.map((s) => s.label)).toEqual(["Pair lookups", "Frequency"]);
  });
  it("keeps patterns apart and inside the box", () => {
    const all = [...m.topics, ...m.patterns];
    for (let i = 0; i < m.patterns.length; i++) for (let j = i + 1; j < m.patterns.length; j++) expect(Math.hypot(m.patterns[i]!.x - m.patterns[j]!.x, m.patterns[i]!.y - m.patterns[j]!.y)).toBeGreaterThanOrEqual(29);
    for (const n of all) { expect(n.x).toBeGreaterThan(m.box.x); expect(n.x).toBeLessThan(m.box.x + m.box.w); expect(n.y).toBeGreaterThan(m.box.y); expect(n.y).toBeLessThan(m.box.y + m.box.h); }
  });
  it("copes with an empty graph, a single topic, and edges to missing nodes", () => {
    const empty = buildMap({ nodes: [], edges: [], edgeTypesAvailable: [], personal: false });
    expect(empty.topics).toEqual([]); expect(Number.isFinite(empty.width)).toBe(true);
    const one = buildMap({ nodes: [node("topic:x", "X"), node("pattern:y", "Y", { topic: "x" })], edges: [{ from: "topic:x", to: "pattern:y", type: "CONTAINS" }, { from: "topic:x", to: "pattern:ghost", type: "CONTAINS" }], edgeTypesAvailable: [], personal: false });
    expect(one.topics).toHaveLength(1); expect(one.patterns).toHaveLength(1);
    expect(Number.isFinite(one.patterns[0]!.x)).toBe(true);
  });
  it("lays out many patterns without overlap", () => {
    const nodes = [node("topic:t", "T"), ...Array.from({ length: 25 }, (_, i) => node(`pattern:p${i}`, `P${i}`, { topic: "t" }))];
    const edges = nodes.slice(1).map((p) => ({ from: "topic:t", to: p.id, type: "CONTAINS" as const }));
    const big = buildMap({ nodes, edges, edgeTypesAvailable: [], personal: false });
    for (let i = 0; i < big.patterns.length; i++) for (let j = i + 1; j < big.patterns.length; j++) expect(Math.hypot(big.patterns[i]!.x - big.patterns[j]!.x, big.patterns[i]!.y - big.patterns[j]!.y)).toBeGreaterThanOrEqual(28);
  });
});

describe("related patterns", () => {
  it("finds those that share a subtopic or topic, saying why", () => {
    const g = sample(); const m = buildMap(g);
    const r = related(m, "pattern:frequency-counting", g);
    expect(r.map((x) => x.node.id)).toContain("pattern:complement");
    expect(r.find((x) => x.node.id === "pattern:complement")!.via).toContain("Pair lookups");
    expect(related(m, "topic:arrays", g)).toEqual([]);
    expect(related(m, "pattern:two-pointers", g)).toEqual([]);
  });
});

describe("mastery tones", () => {
  it("use the server's thresholds and never invent a score", () => {
    expect(toneOf(undefined)).toBe("unknown");
    expect(toneOf(null)).toBe("none");
    expect(toneOf({ attempted: 0, solved: 0, solveRate: 0, confidence: 0 })).toBe("none");
    expect(toneOf({ attempted: 1, solved: 0, solveRate: 0, confidence: 0.25 })).toBe("early");
    expect(toneOf({ attempted: 5, solved: 2, solveRate: 0.4, confidence: 0.6 })).toBe("weak");
    expect(toneOf({ attempted: 5, solved: 3, solveRate: 0.6, confidence: 0.6 })).toBe("progressing");
    expect(toneOf({ attempted: 5, solved: 4, solveRate: 0.8, confidence: 0.6 })).toBe("strong");
    expect(percent(0.666)).toBe("67%");
  });
});

describe("filtering and learning content", () => {
  const m = buildMap(sample());
  const mk = (mastery: GraphNode["mastery"]) => ({ ...m.patterns[0]!, mastery });
  it("matches names, and filters by tone only when personal", () => {
    expect(matches(m.patterns[0]!, "pointer", "all", false)).toBe(true);
    expect(matches(m.patterns[0]!, "zzz", "all", false)).toBe(false);
    expect(matches(mk({ attempted: 5, solved: 1, solveRate: 0.2, confidence: 0.6 }), "", "weak", true)).toBe(true);
    expect(matches(mk({ attempted: 5, solved: 1, solveRate: 0.2, confidence: 0.6 }), "", "strong", true)).toBe(false);
    expect(matches(mk(null), "", "none", true)).toBe(true);
    expect(matches(mk(null), "", "weak", false)).toBe(true);
  });
  it("links to a visualizer only where the name really matches one", () => {
    expect(visualFor("Binary Search")).toEqual({ id: "binary-search", label: "Binary Search" });
    expect(visualFor("Stack / Queue")?.id).toBe("stack-ops");
    expect(visualFor("Sorting and Searching")?.id).toBe("merge-sort");
    expect(visualFor("Linked List")?.id).toBe("reverse-list");
    expect(visualFor("Dynamic Programming")).toBeNull();
    expect(visualFor("Hashing")).toBeNull();
  });
  it("places the server's path on the map in its own order and skips unknown patterns", () => {
    const steps = [1, 2, 3].map((i) => ({ order: i, status: "new" as const, pattern: { id: ["pattern:complement", "pattern:ghost", "pattern:two-pointers"][i - 1]!, slug: "s", name: "N" }, topic: "t", evidence: "e", remaining: 1 }));
    expect(pathPoints(m, { policy: "p", order: "o", steps }).map((p) => p.node.id)).toEqual(["pattern:complement", "pattern:two-pointers"]);
    expect(pathPoints(m, undefined)).toEqual([]);
    expect(pathPoints(m, { policy: "p", order: "o", steps }, 1)).toHaveLength(1);
  });
});
