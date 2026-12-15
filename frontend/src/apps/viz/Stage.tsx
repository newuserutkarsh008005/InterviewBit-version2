import { layoutTree, walk, type ArrayFrame, type Frame, type LinearFrame, type ListFrame, type Mark, type TreeFrame } from "./engine.ts";

const MARK_TEXT: Record<Mark, string> = { compare: "being compared", swap: "being swapped or written", found: "found or placed", sorted: "settled", active: "in the current range", muted: "ruled out", pivot: "pivot or held" };
export const LEGEND: Array<[Mark, string]> = [["compare", "Comparing"], ["swap", "Swapping or writing"], ["found", "Found or placed"], ["sorted", "Settled"], ["active", "Current range"], ["pivot", "Pivot or held"], ["muted", "Ruled out"]];

function Bars({ frame }: { frame: ArrayFrame }) {
  const all = [...frame.values, ...(frame.aux ?? [])];
  const lo = Math.min(0, ...all), hi = Math.max(1, ...all);
  const height = (v: number) => `${12 + ((v - lo) / (hi - lo || 1)) * 80}%`;
  const row = (values: number[], marks: Record<number, Mark>, label: string, pointers: Record<string, number> | null) => (
    <ol className="viz-bars" aria-label={label}>
      {values.map((v, i) => {
        const here = pointers ? Object.entries(pointers).filter(([, at]) => at === i).map(([name]) => name) : [];
        const mark = marks[i];
        return (
          <li key={i} data-mark={mark} aria-label={`index ${i}, value ${v}${mark ? `, ${MARK_TEXT[mark]}` : ""}${here.length ? `, pointer ${here.join(" and ")}` : ""}`}>
            <b>{v}</b><i style={{ height: height(v) }} /><small>{i}</small><em>{here.join(" ")}</em>
          </li>
        );
      })}
    </ol>
  );
  return (
    <div className="viz-array">
      {row(frame.values, frame.marks, "Array", frame.pointers)}
      {frame.aux && <><p className="viz-aux-label">{frame.aux.length === 1 ? "Held aside" : "Copy being merged"}</p>{row(frame.aux, frame.auxMarks ?? {}, "Side buffer", null)}</>}
    </div>
  );
}

function ListView({ frame }: { frame: ListFrame }) {
  const gap = 84, w = 52, top = 44;
  const width = Math.max(1, frame.nodes.length) * gap + 40, height = 150;
  const cx = (i: number) => 24 + i * gap + w / 2;
  const names = Object.entries(frame.pointers);
  return (
    <svg className="viz-list" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Linked list: ${walk(frame.nodes, frame.head).join(", ") || "empty"}. ${names.map(([n, at]) => `${n} ${at === null ? "is null" : `at ${frame.nodes[at]!.value}`}`).join("; ")}`}>
      <defs><marker id="viz-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L8 4L0 8z" className="viz-arrowhead" /></marker></defs>
      {frame.nodes.map((n) => (
        <g key={n.id} data-mark={frame.marks[n.id]} className="viz-node">
          <rect x={24 + n.id * gap} y={top} width={w} height={36} rx={4} /><text x={cx(n.id)} y={top + 18} textAnchor="middle" dominantBaseline="middle">{n.value}</text>
          {n.next === null ? <text x={cx(n.id)} y={top + 56} textAnchor="middle" className="viz-null">null</text>
            : n.next === n.id + 1 ? <line x1={24 + n.id * gap + w} x2={24 + (n.id + 1) * gap - 2} y1={top + 18} y2={top + 18} markerEnd="url(#viz-arrow)" className="viz-edge" />
            : <path d={`M${cx(n.id)} ${top + 36} C${cx(n.id)} ${top + 80} ${cx(n.next)} ${top + 80} ${cx(n.next)} ${top + 38}`} fill="none" markerEnd="url(#viz-arrow)" className="viz-edge" data-back />}
        </g>
      ))}
      {frame.head !== null && <text x={cx(frame.head)} y={top - 26} textAnchor="middle" className="viz-head">head</text>}
      {[...new Set(names.filter(([, at]) => at !== null).map(([, at]) => at as number))].map((id) => <text key={id} x={cx(id)} y={top - 8} textAnchor="middle" className="viz-pointer">{names.filter(([, at]) => at === id).map(([n]) => n).join(" ")}</text>)}
      {names.filter(([, at]) => at === null).map(([name], k) => <text key={name} x={width - 24 - k * 60} y={top - 8} textAnchor="end" className="viz-pointer">{name} = null</text>)}
    </svg>
  );
}

function Linear({ frame }: { frame: LinearFrame }) {
  const stack = frame.kind === "stack";
  return (
    <div className="viz-linear" data-kind={frame.kind}>
      <p className="viz-aux-label">{stack ? "Top is at the top" : "Front on the left, back on the right"}</p>
      <ol aria-label={stack ? "Stack, top first" : "Queue, front first"} data-empty={frame.items.length === 0}>
        {(stack ? [...frame.items].map((v, i) => ({ v, i })).reverse() : frame.items.map((v, i) => ({ v, i }))).map(({ v, i }) => (
          <li key={`${i}-${v}`} data-mark={frame.marks[i]} aria-label={`${v}${stack && i === frame.items.length - 1 ? ", top" : !stack && i === 0 ? ", front" : ""}${frame.marks[i] ? `, ${MARK_TEXT[frame.marks[i]!]}` : ""}`}>{v}</li>
        ))}
        {frame.items.length === 0 && <li className="viz-empty">empty</li>}
      </ol>
      {frame.output && <p className="viz-aux-label">Scanned: <code>{frame.output}</code></p>}
    </div>
  );
}

function Tree({ frame }: { frame: TreeFrame }) {
  const at = layoutTree(frame.nodes, frame.root);
  if (frame.root === null) return <p className="app-muted viz-empty">The tree is empty.</p>;
  const xs = Object.values(at), cols = Math.max(...xs.map((p) => p.x)) + 1, rows = Math.max(...xs.map((p) => p.y)) + 1;
  const gx = 56, gy = 62, width = cols * gx + 24, height = rows * gy + 20;
  const pos = (id: number) => ({ x: 12 + at[id]!.x * gx + gx / 2, y: 16 + at[id]!.y * gy });
  return (
    <div className="viz-tree">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Binary tree with ${frame.nodes.length} node${frame.nodes.length === 1 ? "" : "s"}, root ${frame.nodes[frame.root]!.value}`} style={{ maxWidth: `${Math.max(width, 240)}px` }}>
        {frame.nodes.flatMap((n) => [n.left, n.right].map((c, k) => c === null ? null : <line key={`${n.id}-${k}`} x1={pos(n.id).x} y1={pos(n.id).y + 14} x2={pos(c).x} y2={pos(c).y - 14} className="viz-edge" />))}
        {frame.nodes.map((n) => <g key={n.id} data-mark={frame.marks[n.id]} className="viz-node"><circle cx={pos(n.id).x} cy={pos(n.id).y} r={16} /><text x={pos(n.id).x} y={pos(n.id).y} textAnchor="middle" dominantBaseline="middle">{n.value}</text></g>)}
      </svg>
      <dl className="viz-tree-facts">
        {frame.output.length > 0 && <div><dt>Output</dt><dd>{frame.output.join(", ")}</dd></div>}
        {frame.stack.length > 0 && <div><dt>Recursion path</dt><dd>{frame.stack.map((id) => frame.nodes[id]!.value).join(" → ")}</dd></div>}
        {(frame.queue.length > 0) && <div><dt>Queue</dt><dd>{frame.queue.map((id) => frame.nodes[id]!.value).join(", ")}</dd></div>}
      </dl>
    </div>
  );
}

export function Stage({ frame }: { frame: Frame }) {
  return frame.kind === "array" ? <Bars frame={frame} /> : frame.kind === "list" ? <ListView frame={frame} /> : frame.kind === "tree" ? <Tree frame={frame} /> : <Linear frame={frame} />;
}
