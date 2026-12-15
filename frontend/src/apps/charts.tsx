/* Small SVG charts drawn from real series. They colour with theme tokens and carry text alternatives. */
type Point = { x: number; y: number; label: string };

export function LineChart({ points, label, unit = "", height = 140 }: { points: Point[]; label: string; unit?: string; height?: number }) {
  if (points.length === 0) return <p className="app-muted">No data yet.</p>;
  const width = 600, pad = 28;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const spanX = x1 - x0 || 1, spanY = y1 - y0 || 1;
  const at = (p: Point) => [pad + ((p.x - x0) / spanX) * (width - pad * 2), height - pad - ((p.y - y0) / spanY) * (height - pad * 2)] as const;
  const path = points.map((p, i) => `${i ? "L" : "M"}${at(p)[0].toFixed(1)} ${at(p)[1].toFixed(1)}`).join("");
  const summary = `${label}: from ${points[0]!.y}${unit} to ${points.at(-1)!.y}${unit} over ${points.length} point${points.length === 1 ? "" : "s"}, range ${y0}${unit} to ${y1}${unit}`;
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={summary}>
        <line x1={pad} x2={width - pad} y1={height - pad} y2={height - pad} className="chart-axis" />
        <path d={path} className="chart-line" fill="none" vectorEffect="non-scaling-stroke" />
        {points.map((p, i) => <circle key={i} cx={at(p)[0]} cy={at(p)[1]} r={3} className="chart-dot"><title>{`${p.label}: ${p.y}${unit}`}</title></circle>)}
        <text x={pad} y={12} className="chart-tick">{y1}{unit}</text>
        <text x={pad} y={height - 8} className="chart-tick">{y0}{unit}</text>
      </svg>
      <figcaption className="app-muted">{points[0]!.label}{points.length > 1 ? ` to ${points.at(-1)!.label}` : ""}</figcaption>
    </figure>
  );
}

export type Column = { label: string; total: number; part?: number };
/** Columns of `total`, with the `part` shaded inside each (for example accepted within submitted). */
export function Columns({ data, label, partName = "accepted", totalName = "submissions" }: { data: Column[]; label: string; partName?: string; totalName?: string }) {
  if (data.length === 0) return <p className="app-muted">No data yet.</p>;
  const max = Math.max(1, ...data.map((d) => d.total));
  const total = data.reduce((sum, d) => sum + d.total, 0);
  return (
    <figure className="chart">
      <div className="chart-columns" role="img" aria-label={`${label}: ${total} ${totalName} across ${data.length} days`}>
        {data.map((d) => (
          <span key={d.label} title={`${d.label}: ${d.total} ${totalName}${d.part !== undefined ? `, ${d.part} ${partName}` : ""}`}>
            <i style={{ height: `${(d.total / max) * 100}%` }}>{d.part !== undefined && d.total > 0 && <b style={{ height: `${(d.part / d.total) * 100}%` }} />}</i>
          </span>
        ))}
      </div>
      <figcaption className="app-muted">{data[0]!.label} to {data.at(-1)!.label}{data.some((d) => d.part !== undefined) ? ` · shaded: ${partName}` : ""}</figcaption>
    </figure>
  );
}

export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  return <span className="meter" role="img" aria-label={`${label}: ${value} of ${max}`}><i style={{ width: `${max ? (value / max) * 100 : 0}%` }} /></span>;
}
