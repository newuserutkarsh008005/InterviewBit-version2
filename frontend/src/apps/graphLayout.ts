export type GraphQuestion = { slug: string; title: string; difficulty: string; topic?: { name: string }; subtopic?: { name: string } };
export type Node = { id: string; label: string; x: number; y: number; parent?: string; slug?: string; level?: string; count: number };

export const ROW = 30;
const COLUMNS = [20, 140, 290];

/** The order a student should study the topics in: foundations first, then the structures and techniques that build on them. */
const STUDY_ORDER = [
  "Arrays", "Strings", "Hashing", "Two Pointers", "Sliding Window", "Prefix Sum", "Kadane", "Binary Search", "Merge Intervals",
  "Linked-List", "Fast & Slow Pointers", "In-place Linked List Reversal", "Stack / Queue", "Monotonic Stack",
  "Recursion & Backtracking", "Trees", "Heap", "Trie", "Greedy", "Graphs", "Union Find / DSU", "Dynamic Programming",
  "Advanced Graph", "Bit Manipulation", "Advanced Data Structures"
];
/** A topic the list does not name goes after the ones it does. */
const rank = (topic: string) => { const at = STUDY_ORDER.indexOf(topic); return at < 0 ? STUDY_ORDER.length : at; };

/** A tidy left-to-right tree: topic, then problem, with each topic centred on its problems. */
export function layoutGraph(questions: GraphQuestion[], closed: ReadonlySet<string>): { nodes: Node[]; height: number } {
  const topics = new Map<string, GraphQuestion[]>();
  for (const q of questions) {
    const name = q.topic?.name ?? "Other";
    topics.set(name, [...(topics.get(name) ?? []), q]);
  }
  const nodes: Node[] = [];
  let row = 0;
  const middles: number[] = [];
  for (const [name, members] of [...topics].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))) {
    const id = `topic:${name}`;
    const first = row;
    if (!closed.has(name)) {
      for (const q of [...members].sort((a, b) => (a.subtopic?.name ?? a.title).localeCompare(b.subtopic?.name ?? b.title))) {
        nodes.push({ id: q.slug, slug: q.slug, level: q.difficulty.toLowerCase(), label: q.title, parent: id, x: COLUMNS[2]!, y: row * ROW + ROW / 2, count: 1 });
        row++;
      }
    }
    if (row === first) row++;
    const y = ((first + row) / 2) * ROW;
    middles.push(y);
    nodes.push({ id, label: name, parent: "root", x: COLUMNS[1]!, y, count: members.length });
    row += 0.5;
  }
  if (!middles.length) return { nodes: [], height: 0 };
  nodes.push({ id: "root", label: "Problems", x: COLUMNS[0]!, y: (middles[0]! + middles.at(-1)!) / 2, count: questions.length });
  return { nodes, height: row * ROW };
}
