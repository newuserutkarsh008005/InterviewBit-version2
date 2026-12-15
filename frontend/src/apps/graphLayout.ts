export type GraphQuestion = { slug: string; title: string; difficulty: string; topic?: { name: string }; subtopic?: { name: string } };
export type Node = { id: string; label: string; x: number; y: number; parent?: string; slug?: string; level?: string; count: number };

export const ROW = 30;
const COLUMNS = [20, 140, 290];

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
  for (const [name, members] of [...topics].sort(([a], [b]) => a.localeCompare(b))) {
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
