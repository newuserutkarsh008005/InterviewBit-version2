import type { Graph, GraphNode, LearningPath, Mastery, PathStep } from "../services/knowledge.ts";

/*
 * The shape of the Knowledge Constellation, worked out from what GET /knowledge-graph returns: topics, the patterns they
 * contain, and the problems under each. A pattern that sits under several topics is a real cross-topic connection and is drawn
 * between them. Prerequisite links are not in the server's graph, so none are drawn.
 */
export type MapNode = GraphNode & { x: number; y: number; r: number; topics: string[] };
export type MapLink = { from: string; to: string };
export type Constellation = {
  topics: MapNode[]; patterns: MapNode[]; links: MapLink[];
  byId: Map<string, MapNode>;
  /** Problems under a topic, subtopic or pattern. */
  problems: Map<string, GraphNode[]>;
  /** Subtopics of each topic. */
  subtopics: Map<string, GraphNode[]>;
  width: number; height: number; box: { x: number; y: number; w: number; h: number };
};

export type Tone = "unknown" | "none" | "early" | "weak" | "progressing" | "strong";
export const WEAK_BELOW = 0.6, STRONG_FROM = 0.8, MIN_QUESTIONS = 2;

/** From the server's own thresholds. `null` mastery means this account has no attempts there; `undefined` means the graph is not personal. */
export function toneOf(mastery: Mastery | null | undefined): Tone {
  if (mastery === undefined) return "unknown";
  if (!mastery || mastery.attempted === 0) return "none";
  if (mastery.attempted < MIN_QUESTIONS) return "early";
  return mastery.solveRate < WEAK_BELOW ? "weak" : mastery.solveRate >= STRONG_FROM ? "strong" : "progressing";
}
export const TONE_TEXT: Record<Tone, string> = {
  unknown: "Sign in to see your mastery", none: "Not attempted", early: "Too early to judge", weak: "Needs work", progressing: "Progressing", strong: "Strong",
};
/** The server returns the rate as 0 to 1 here. */
export const percent = (rate: number) => `${Math.round(rate * 100)}%`;

const byRatingThenTitle = (a: GraphNode, b: GraphNode) => (a.rating ?? 9e3) - (b.rating ?? 9e3) || a.label.localeCompare(b.label);

/** Deterministic: the same graph always gives the same picture. */
export function buildMap(graph: Graph): Constellation {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const problems = new Map<string, GraphNode[]>();
  const subtopics = new Map<string, GraphNode[]>();
  const topicsOfPattern = new Map<string, string[]>();
  const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const list = m.get(k); if (list) { if (!list.includes(v)) list.push(v); } else m.set(k, [v]); };

  for (const e of graph.edges) {
    const from = nodes.get(e.from), to = nodes.get(e.to);
    if (!from || !to) continue;
    if (e.type === "CONTAINS" && from.type === "topic" && to.type === "pattern") push(topicsOfPattern, to.id, from.id);
    if (e.type === "CONTAINS" && from.type === "topic" && to.type === "subtopic") push(subtopics, from.id, to);
    if (e.type === "CONTAINS" && from.type === "subtopic" && to.type === "question") push(problems, from.id, to);
    if (e.type === "USES_PATTERN" && from.type === "question" && to.type === "pattern") push(problems, to.id, from);
  }
  // a topic's problems are those under its subtopics
  for (const [topicId, subs] of subtopics) for (const s of subs) for (const q of problems.get(s.id) ?? []) push(problems, topicId, q);
  for (const list of problems.values()) list.sort(byRatingThenTitle);

  const topicNodes = graph.nodes.filter((n) => n.type === "topic").sort((a, b) => a.label.localeCompare(b.label));
  const patternNodes = graph.nodes.filter((n) => n.type === "pattern").sort((a, b) => a.label.localeCompare(b.label));
  const radius = (n: GraphNode, base: number, grow: number) => base + Math.min(grow, Math.sqrt(problems.get(n.id)?.length ?? n.questions ?? 0) * (grow / 6));
  const T = topicNodes.length;
  const own = new Map<string, GraphNode[]>();
  const shared: GraphNode[] = [];
  for (const p of patternNodes) {
    const t = topicsOfPattern.get(p.id) ?? (p.topic ? [`topic:${p.topic}`] : []);
    topicsOfPattern.set(p.id, t.filter((id) => nodes.has(id)));
    if (t.length === 1 && nodes.has(t[0]!)) push(own, t[0]!, p); else shared.push(p);
  }

  // orbit sizes
  const orbit = new Map<string, number>();
  for (const [id, list] of own) orbit.set(id, Math.max(78, list.length > 1 ? (46 * list.length) / (2 * Math.PI * 0.8) : 0));
  const maxOrbit = Math.max(78, ...orbit.values());
  const ring = T <= 1 ? 0 : Math.max(240, (maxOrbit * 2 + 120) / (2 * Math.sin(Math.PI / T)));

  const topics: MapNode[] = topicNodes.map((n, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, T);
    return { ...n, x: Math.cos(a) * ring, y: Math.sin(a) * ring, r: radius(n, 15, 12), topics: [] };
  });
  const topicById = new Map(topics.map((t) => [t.id, t]));
  const patterns: MapNode[] = [];

  for (const t of topics) {
    const list = own.get(t.id) ?? [];
    const outward = T <= 1 ? -Math.PI / 2 : Math.atan2(t.y, t.x);
    const span = list.length > 1 ? Math.min(2 * Math.PI * 0.8, 0.62 * list.length) : 0;
    list.forEach((p, i) => {
      const a = list.length > 1 ? outward - span / 2 + (span * i) / (list.length - 1) : outward;
      const o = orbit.get(t.id) ?? 78;
      patterns.push({ ...p, x: t.x + Math.cos(a) * o, y: t.y + Math.sin(a) * o, r: radius(p, 6, 6), topics: [t.id] });
    });
  }
  shared.forEach((p, i) => {
    const ids = (topicsOfPattern.get(p.id) ?? []).filter((id) => topicById.has(id));
    const at = ids.length ? ids.map((id) => topicById.get(id)!) : topics;
    const cx = at.reduce((s, t) => s + t.x, 0) / Math.max(1, at.length), cy = at.reduce((s, t) => s + t.y, 0) / Math.max(1, at.length);
    const a = (i * 2.399963) % (2 * Math.PI);  // golden angle, so neighbours fan out
    const spread = T <= 1 ? 90 : 26 + 14 * Math.floor(i / 6);
    patterns.push({ ...p, x: cx + Math.cos(a) * spread, y: cy + Math.sin(a) * spread, r: radius(p, 6, 6), topics: ids });
  });

  // keep patterns from landing on each other: a few passes of gentle repulsion
  const MIN = 30;
  for (let pass = 0; pass < 60; pass++) {
    let moved = false;
    for (let i = 0; i < patterns.length; i++) for (let j = i + 1; j < patterns.length; j++) {
      const a = patterns[i]!, b = patterns[j]!;
      let dx = b.x - a.x, dy = b.y - a.y;
      let d = Math.hypot(dx, dy);
      if (d >= MIN) continue;
      if (d < 0.01) { dx = Math.cos(i + j); dy = Math.sin(i + j); d = 1; }
      const push = (MIN - d) / 2;
      a.x -= (dx / d) * push; a.y -= (dy / d) * push; b.x += (dx / d) * push; b.y += (dy / d) * push;
      moved = true;
    }
    if (!moved) break;
  }

  const all = [...topics, ...patterns];
  const pad = 70;
  const minX = Math.min(0, ...all.map((n) => n.x - n.r)) - pad, maxX = Math.max(0, ...all.map((n) => n.x + n.r)) + pad;
  const minY = Math.min(0, ...all.map((n) => n.y - n.r)) - pad, maxY = Math.max(0, ...all.map((n) => n.y + n.r)) + pad;
  const byId = new Map(all.map((n) => [n.id, n]));
  const links: MapLink[] = [];
  for (const p of patterns) for (const t of p.topics) links.push({ from: t, to: p.id });
  return { topics, patterns, links, byId, problems, subtopics, width: maxX - minX, height: maxY - minY, box: { x: minX, y: minY, w: maxX - minX, h: maxY - minY } };
}

/** Patterns that share a topic with this one or a subtopic through their problems, most shared problems first. */
export function related(map: Constellation, patternId: string, graph: Graph): Array<{ node: MapNode; shared: number; via: string }> {
  const me = map.byId.get(patternId);
  if (!me || me.type !== "pattern") return [];
  const subOf = new Map<string, string>(); // problem id -> subtopic label
  for (const e of graph.edges) if (e.type === "CONTAINS" && e.from.startsWith("subtopic:") && e.to.startsWith("question:")) subOf.set(e.to, graph.nodes.find((n) => n.id === e.from)?.label ?? e.from);
  const mine = new Set((map.problems.get(patternId) ?? []).map((q) => q.id));
  const mySubs = new Set([...mine].map((id) => subOf.get(id)).filter(Boolean) as string[]);
  return map.patterns.filter((p) => p.id !== patternId).flatMap((p) => {
    const theirs = map.problems.get(p.id) ?? [];
    const sub = theirs.map((q) => subOf.get(q.id)).find((s) => s && mySubs.has(s));
    const sameTopic = p.topics.some((t) => me.topics.includes(t));
    if (!sub && !sameTopic) return [];
    return [{ node: p, shared: theirs.filter((q) => subOf.get(q.id) && mySubs.has(subOf.get(q.id)!)).length, via: sub ? `both appear under ${sub}` : `both sit under ${map.byId.get(p.topics.find((t) => me.topics.includes(t))!)?.label ?? "the same topic"}` }];
  }).sort((a, b) => b.shared - a.shared || a.node.label.localeCompare(b.node.label)).slice(0, 8);
}

/** Algorithm Visualizer entries that show what a topic or pattern is about. Matched on the name; nothing else. */
const VISUALS: Array<[RegExp, string, string]> = [
  [/binary[- ]search|lower[- ]bound|search space/i, "binary-search", "Binary Search"],
  [/linear search/i, "linear-search", "Linear Search"],
  [/sort/i, "merge-sort", "Merge Sort"],
  [/linked[- ]list|cycle|pointer.*list/i, "reverse-list", "Reverse a linked list"],
  [/bracket|parenthes/i, "balanced-brackets", "Balanced brackets"],
  [/stack/i, "stack-ops", "Stack operations"],
  [/queue/i, "queue-ops", "Queue operations"],
  [/\btrees?\b|bst|binary tree|traversal/i, "inorder", "Tree traversal"],
];
export function visualFor(name: string): { id: string; label: string } | null {
  const hit = VISUALS.find(([re]) => re.test(name));
  return hit ? { id: hit[1], label: hit[2] } : null;
}

export type Filter = "all" | "weak" | "none" | "strong";
export function matches(node: MapNode, query: string, filter: Filter, personal: boolean): boolean {
  const q = query.trim().toLowerCase();
  if (q && !`${node.label} ${node.slug}`.toLowerCase().includes(q)) return false;
  if (filter === "all" || !personal) return true;
  const tone = toneOf(node.mastery);
  return filter === "weak" ? tone === "weak" : filter === "none" ? tone === "none" || tone === "early" : tone === "strong";
}

/** The server's suggested order, first few steps only, as positions on the map. */
export function pathPoints(map: Constellation, path: LearningPath | undefined, limit = 6): Array<{ step: PathStep; node: MapNode }> {
  if (!path) return [];
  return path.steps.slice(0, limit).flatMap((step) => { const node = map.byId.get(step.pattern.id); return node ? [{ step, node }] : []; });
}
