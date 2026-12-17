import type { RoadmapMap, StageRow } from "../../services/roadmaps.ts";

export const STATUS_TEXT = { locked: "Locked", open: "Open", passed: "Passed", skipped: "Skipped ahead" } as const;

/** The stage to carry on with: the first open or skipped one, or null when everything is passed or nothing is open. */
export function nextStage(map: RoadmapMap): StageRow | null {
  const all = map.sections.flatMap((s) => s.stages);
  return all.find((s) => s.status === "open") ?? all.find((s) => s.status === "skipped") ?? null;
}

export function summary(map: RoadmapMap) {
  const all = map.sections.flatMap((s) => s.stages);
  return { total: all.length, passed: all.filter((s) => s.status === "passed").length };
}

/** "9m 30s" until a date, or null once it has passed. */
export function waitText(retryAt: string | null, now = Date.now()): string | null {
  if (!retryAt) return null;
  const seconds = Math.ceil((new Date(retryAt).getTime() - now) / 1000);
  if (!(seconds > 0)) return null;
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s` : `${seconds}s`;
}

/* ---------- the map: stages as cards on a winding path, joined by edges ---------- */

export type MapNode = {
  id: string; kind: "stage" | "milestone"; x: number; y: number; w: number; h: number; title: string; section: string; sectionIndex: number;
  status: StageRow["status"]; slug?: string; position?: number; note?: string; done?: number; total?: number; tasks?: number; sectionLabel?: string;
};
export type MapEdge = { id: string; d: string; status: StageRow["status"]; from: [number, number]; to: [number, number] };
export type MapLayout = { width: number; height: number; nodes: MapNode[]; edges: MapEdge[] };

export const MAP = { cols: 3, width: 920, colGap: 290, rowGap: 172, top: 100, card: { w: 240, h: 92 }, pill: { w: 150, h: 40 }, reach: 34 } as const;

/**
 * Lays the stages out in the order they are taken, snaking left to right then right to left, with a milestone after the last stage of each section.
 * An edge takes the state of the node it leaves: it is "lit" once that stage is passed.
 */
export function layoutRoadmap(map: RoadmapMap): MapLayout {
  const { cols, width, colGap, rowGap, top, card, pill, reach } = MAP;
  const left = (width - colGap * (cols - 1)) / 2;
  const items: Array<Omit<MapNode, "x" | "y">> = [];
  map.sections.forEach((section, sectionIndex) => {
    section.stages.forEach((st, i) => items.push({
      id: st.slug, kind: "stage", w: card.w, h: card.h, title: st.title, section: section.title, sectionIndex, status: st.status, slug: st.slug, position: st.position,
      done: st.topicsDone, total: st.topicsTotal, tasks: st.tasks, ...(i === 0 && { sectionLabel: section.title })
    }));
    const finished = section.stages.length > 0 && section.stages.every((s) => s.status === "passed");
    items.push({ id: `${section.slug}-milestone`, kind: "milestone", w: pill.w, h: pill.h, title: "Milestone", section: section.title, sectionIndex, status: finished ? "passed" : "locked", note: section.milestone });
  });
  const nodes: MapNode[] = items.map((item, i) => {
    const row = Math.floor(i / cols), at = i % cols;
    const col = row % 2 === 0 ? at : cols - 1 - at;
    return { ...item, x: left + col * colGap, y: top + row * rowGap };
  });
  const edges: MapEdge[] = [];
  for (let i = 0; i + 1 < nodes.length; i++) {
    const a = nodes[i]!, b = nodes[i + 1]!;
    let d: string, from: [number, number], to: [number, number];
    if (a.y === b.y) {
      const dir = Math.sign(b.x - a.x);
      from = [a.x + (dir * a.w) / 2, a.y]; to = [b.x - (dir * b.w) / 2, b.y];
      const mid = (from[0] + to[0]) / 2;
      d = `M ${from[0]} ${from[1]} C ${mid} ${from[1]}, ${mid} ${to[1]}, ${to[0]} ${to[1]}`;
    } else {
      // the turn at the end of a row: leave the outer side, sweep round, come in at the outer side of the next row
      const out = a.x > width / 2 ? 1 : -1;
      from = [a.x + (out * a.w) / 2, a.y]; to = [b.x + (out * b.w) / 2, b.y];
      d = `M ${from[0]} ${from[1]} C ${from[0] + out * reach * 1.7} ${from[1]}, ${to[0] + out * reach * 1.7} ${to[1]}, ${to[0]} ${to[1]}`;
    }
    edges.push({ id: `${a.id}>${b.id}`, d, status: a.status, from, to });
  }
  const rows = Math.ceil(nodes.length / cols);
  return { width, height: top + (rows - 1) * rowGap + card.h / 2 + 40, nodes, edges };
}

/** The address as the server wants it, or a plain reason it will not do. Mirrors the server's rule so a typo is caught before a request. */
export function checkRepo(input: string): string | null {
  let url: URL;
  try { url = new URL(input.trim()); } catch { return "Paste the full address, starting with https://github.com/"; }
  if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com") return "Only public repositories on github.com work";
  const parts = url.pathname.split("/").filter(Boolean);
  return parts.length >= 2 ? null : "The address needs a name and a project, like https://github.com/name/project";
}

/** How a reviewed project reads: the score out of 100 and a short word for it. */
export function verdict(total: number): string {
  return total >= 85 ? "Excellent" : total >= 70 ? "Good" : total >= 50 ? "Getting there" : "Needs work";
}
