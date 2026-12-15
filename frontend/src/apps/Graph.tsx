import type { KeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { listDrafts } from "../os/drafts/store.ts";
import { Button, EmptyState } from "../ui";
import { useShell } from "./context.ts";
import { useQuestions, useViewState } from "./data.ts";
import { layoutGraph } from "./graphLayout.ts";
import { App, Resource } from "./parts.tsx";

export default function Graph() {
  const { owner, mobile } = useShell();
  const questions = useQuestions();
  const navigate = useNavigate();
  const [view, setView] = useViewState("graph", { closed: [] as string[], zoom: mobile ? 0.7 : 1 });
  const drafted = new Set(listDrafts(owner).map((draft) => draft.id.replace("practice:", "")));
  const zoom = (by: number) => setView({ ...view, zoom: Math.min(1.6, Math.max(0.6, view.zoom + by)) });
  const toggle = (topic: string) => setView({ ...view, closed: view.closed.includes(topic) ? view.closed.filter((t) => t !== topic) : [...view.closed, topic] });
  return (
    <App name="graph" title="Knowledge Graph" meta="Topics and problems in the question bank. A ring marks problems you have a draft for."
      actions={<><Button onClick={() => zoom(-0.2)} aria-label="Zoom out">−</Button><Button onClick={() => zoom(0.2)} aria-label="Zoom in">+</Button></>}>
      <Resource state={questions} label="the question bank">{(all) => {
        const { nodes, height } = layoutGraph(all, new Set(view.closed));
        if (!nodes.length) return <EmptyState title="Nothing to map" description="The question bank has no active problems." />;
        const byId = new Map(nodes.map((n) => [n.id, n]));
        const width = 540;
        return (
          <div className="graph-canvas">
            <svg width={width * view.zoom} height={(height + 20) * view.zoom} viewBox={`0 0 ${width} ${height + 20}`} role="group" aria-label="Topic map">
              {nodes.map((n) => {
                const p = n.parent ? byId.get(n.parent) : undefined;
                return p && <path key={`e-${n.id}`} className="graph-edge" d={`M${p.x + 8},${p.y} C${(p.x + n.x) / 2},${p.y} ${(p.x + n.x) / 2},${n.y} ${n.x - 8},${n.y}`} />;
              })}
              {nodes.map((n) => {
                const activate = () => { if (n.slug) navigate(`/studio/${n.slug}`); else if (n.parent) toggle(n.label); };
                const actionable = n.slug !== undefined || n.parent !== undefined;
                return (
                  <g key={n.id} className="graph-node" data-level={n.level} data-drafted={(n.slug && drafted.has(n.slug)) || undefined} transform={`translate(${n.x},${n.y})`}
                    {...(actionable && { role: "button", tabIndex: 0, onClick: activate, onKeyDown: (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(); } } })}
                    aria-label={n.slug ? `${n.label}, ${n.level}. Open in Code Studio` : actionable ? `${n.label}, ${n.count} problems` : undefined}
                    aria-expanded={!n.slug && n.parent ? !view.closed.includes(n.label) : undefined}>
                    <circle r={n.slug ? 5 : 7} />
                    <text x={n.parent && !n.slug ? 0 : 12} y={n.parent && !n.slug ? -13 : 4} textAnchor={n.parent && !n.slug ? "middle" : "start"}>{n.label}{!n.slug && ` (${n.count})`}</text>
                  </g>
                );
              })}
            </svg>
          </div>
        );
      }}</Resource>
      <p className="app-muted graph-legend"><span data-level="easy">● easy</span> <span data-level="medium">● medium</span> <span data-level="hard">● hard</span> · Prerequisite links are not provided by the server.</p>
    </App>
  );
}
