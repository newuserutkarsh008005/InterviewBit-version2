import { Link } from "react-router-dom";
import type { RoadmapMap } from "../../services/roadmaps.ts";
import { layoutRoadmap, STATUS_TEXT, type MapNode } from "./logic.ts";

const base = "/roadmaps";

const Check = () => <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" /></svg>;
const Lock = () => <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.8" /><path d="M5.5 7V5.5a2.5 2.5 0 0 1 5 0V7" /></svg>;
const Flag = () => <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 14V2.5M4 3h7.5l-1.8 2.7L11.5 8.5H4" /></svg>;

function Badge({ node }: { node: MapNode }) {
  return <span className="rm-badge-dot" aria-hidden="true">{node.status === "passed" ? <Check /> : node.status === "locked" ? <Lock /> : node.position}</span>;
}

/** The path: each stage is a card, joined to the next by a line that lights up as you pass stages. A locked stage can still be opened to take its jump test. */
export function RoadmapGraph({ map, slug }: { map: RoadmapMap; slug: string }) {
  const layout = layoutRoadmap(map);
  const place = (n: MapNode) => ({ left: n.x - n.w / 2, top: n.y - n.h / 2, width: n.w, height: n.h });
  return (
    <div className="rm-graph-wrap">
      <div className="rm-map" role="group" aria-label={`${map.title} roadmap`} style={{ width: layout.width, height: layout.height }}>
        <svg className="rm-edges" width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} aria-hidden="true">
          {layout.edges.map((e) => (
            <g key={e.id} className="rm-edge" data-status={e.status}>
              <path d={e.d} />
              <circle cx={e.from[0]} cy={e.from[1]} r={3.5} />
              <circle cx={e.to[0]} cy={e.to[1]} r={3.5} />
            </g>
          ))}
        </svg>
        {layout.nodes.map((n) => {
          if (n.kind === "milestone") {
            return (
              <div key={n.id} className="rm-pill" data-status={n.status} style={place(n)} title={n.note || "Milestone"}>
                <Flag /><span>{n.status === "passed" ? "Milestone reached" : "Milestone"}</span>
              </div>
            );
          }
          const percent = n.total ? Math.round(((n.done ?? 0) / n.total) * 100) : 0;
          const label = n.sectionLabel;
          return (
            <div key={n.id}>
              {label && <p className="rm-sec" style={{ left: n.x - n.w / 2, top: n.y - n.h / 2 - 30, maxWidth: layout.width - (n.x - n.w / 2) - 24 }}>{label}</p>}
              <Link className="rm-card-node" data-status={n.status} style={place(n)} to={`${base}/${slug}/${n.slug}`}
                aria-label={`Stage ${n.position}: ${n.title}, ${STATUS_TEXT[n.status]}${n.total ? `, ${n.done} of ${n.total} topics ticked` : ""}`}>
                <Badge node={n} />
                <span className="rm-card-text">
                  <strong>{n.title}</strong>
                  <small>{STATUS_TEXT[n.status]}{n.status !== "locked" && n.total ? ` · ${n.done}/${n.total} topics` : ""}</small>
                </span>
                {n.status !== "locked" && n.total ? <span className="rm-meter" aria-hidden="true"><i style={{ width: `${percent}%` }} /></span> : null}
              </Link>
            </div>
          );
        })}
      </div>
    </div>
  );
}
