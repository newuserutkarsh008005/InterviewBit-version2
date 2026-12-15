import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type Point = { label: string; value: number };
const AXIS = { stroke: "var(--os-text-muted)", fontSize: 11, tickLine: false } as const;
const TIP = { contentStyle: { background: "var(--os-bg-2)", border: "1px solid var(--os-line)", borderRadius: 8, color: "var(--os-text)", fontSize: 12 }, labelStyle: { color: "var(--os-text-strong)" } } as const;

/** The same numbers as a table, for screen readers and for anyone who wants the exact values. */
function DataFallback({ points, name }: { points: Point[]; name: string }) {
  return (
    <details className="adm-chart-data"><summary>View data</summary>
      <table><caption className="os-sr-only">{name}</caption><thead><tr><th scope="col">When</th><th scope="col">{name}</th></tr></thead>
        <tbody>{points.map((p) => <tr key={p.label}><td>{p.label}</td><td>{p.value}</td></tr>)}</tbody></table>
    </details>
  );
}

export function TimeSeriesChart({ points, name, height = 220 }: { points: Point[]; name: string; height?: number }) {
  if (points.length === 0) return <p className="app-muted">No data in this period.</p>;
  const summary = `${name}: ${points.length} points, from ${points[0]!.value} to ${points.at(-1)!.value}, highest ${Math.max(...points.map((p) => p.value))}`;
  return (
    <figure className="adm-chart">
      <div role="img" aria-label={summary} style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
            <CartesianGrid stroke="var(--os-line)" vertical={false} />
            <XAxis dataKey="label" {...AXIS} minTickGap={24} /><YAxis {...AXIS} allowDecimals={false} width={44} />
            <Tooltip {...TIP} /><Line type="monotone" dataKey="value" name={name} stroke="var(--os-ice)" strokeWidth={2} dot={points.length < 40} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <DataFallback points={points} name={name} />
    </figure>
  );
}

export function BarsChart({ points, name, height = 220, layout = "vertical" }: { points: Point[]; name: string; height?: number; layout?: "vertical" | "horizontal" }) {
  if (points.length === 0) return <p className="app-muted">No data in this period.</p>;
  const summary = `${name}: ${points.length} bars, largest ${Math.max(...points.map((p) => p.value))}`;
  const horizontal = layout === "horizontal";
  return (
    <figure className="adm-chart">
      <div role="img" aria-label={summary} style={{ height: horizontal ? Math.max(height, points.length * 28 + 24) : height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={points} layout={horizontal ? "vertical" : "horizontal"} margin={{ top: 8, right: 12, bottom: 0, left: horizontal ? 32 : -12 }}>
            <CartesianGrid stroke="var(--os-line)" horizontal={!horizontal} vertical={horizontal} />
            {horizontal ? <><XAxis type="number" {...AXIS} allowDecimals={false} /><YAxis type="category" dataKey="label" {...AXIS} width={110} /></> : <><XAxis dataKey="label" {...AXIS} minTickGap={16} /><YAxis {...AXIS} allowDecimals={false} width={44} /></>}
            <Tooltip {...TIP} cursor={{ fill: "var(--os-fill-hover)" }} /><Bar dataKey="value" name={name} fill="var(--os-ice)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <DataFallback points={points} name={name} />
    </figure>
  );
}
