import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useItems } from "../os/local/collection.ts";
import { createPracticeSession } from "../services/learning.ts";
import { getGraph, getLearningPath, type Graph, type LearningPath } from "../services/knowledge.ts";
import { Button, EmptyState, SegmentedControl, TextField } from "../ui";
import { buildMap, matches, pathPoints, percent, related, toneOf, TONE_TEXT, visualFor, type Constellation as Map_, type Filter, type MapNode, type Tone } from "./constellation.ts";
import { useShell } from "./context.ts";
import { useResource, useViewState } from "./data.ts";
import { App, Difficulty, Resource } from "./parts.tsx";

type Loaded = { graph: Graph; notice: string };
type View = { selected: string; filter: Filter; showPath: boolean };

export default function Constellation() {
  const { user, owner, mobile, host } = useShell();
  const { id: routed } = useParams();
  // The personal graph adds this account's mastery. If it cannot be loaded the public one is shown, and the page says so.
  const graph = useResource<Loaded>(`constellation:${user?.id ?? "public"}`, async () => {
    if (user) {
      try { return { graph: await getGraph(true), notice: "" }; }
      catch (e) { return { graph: await getGraph(false), notice: `Your mastery could not be loaded (${(e as Error).message}), so the map is not coloured by it.` }; }
    }
    return { graph: await getGraph(false), notice: "" };
  }, 5 * 60_000);
  const path = useResource<LearningPath>(user ? `constellation-path:${user.id}` : null, getLearningPath, 60_000);
  const [view, setView] = useViewState<View>("constellation", { selected: "", filter: "all", showPath: true });
  const [query, setQuery] = useState("");
  return (
    <App name="constellation" title="Knowledge Constellation" meta="Topics, the patterns inside them, and how they connect, from the server's knowledge graph."
      actions={<Button variant="quiet" onClick={() => { graph.reload(); path.reload(); }}>Refresh</Button>}>
      <Resource state={graph} label="the knowledge graph">{(loaded) => (
        <Map graph={loaded.graph} notice={loaded.notice} path={path.data} pathError={user ? path.error : undefined} view={{ ...view, selected: routed ? `pattern:${routed}` : view.selected }}
          setView={(v) => setView({ ...view, ...v })} query={query} setQuery={setQuery} owner={owner} mobile={mobile} go={host.go} signedIn={!!user} />
      )}</Resource>
    </App>
  );
}

const TONE_ORDER: Tone[] = ["strong", "progressing", "weak", "early", "none"];

function Map({ graph, notice, path, pathError, view, setView, query, setQuery, owner, mobile, go, signedIn }: {
  graph: Graph; notice: string; path: LearningPath | undefined; pathError: string | undefined; view: View; setView: (v: Partial<View>) => void; query: string; setQuery: (q: string) => void;
  owner: string; mobile: boolean; go: (path: string) => void; signedIn: boolean;
}) {
  const map = useMemo(() => buildMap(graph), [graph]);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number; moved: boolean } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const personal = graph.personal;
  const selected = map.byId.get(view.selected);
  const steps = pathPoints(map, path);

  if (!map.topics.length) return <EmptyState title="Nothing to map" description="The server's knowledge graph has no topics yet." />;

  const vb = { w: map.box.w / zoom, h: map.box.h / zoom };
  const viewBox = `${map.box.x + (map.box.w - vb.w) / 2 + pan.x} ${map.box.y + (map.box.h - vb.h) / 2 + pan.y} ${vb.w} ${vb.h}`;
  const select = (id: string) => setView({ selected: view.selected === id ? "" : id });
  const key = (id: string) => (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); select(id); } };

  const onDown = (e: PointerEvent<SVGSVGElement>) => { if ((e.target as Element).closest("[data-node]")) return; drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y, moved: false }; svg.current?.setPointerCapture(e.pointerId); };
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current, el = svg.current;
    if (!d || !el) return;
    const scale = vb.w / el.clientWidth;
    d.moved ||= Math.hypot(e.clientX - d.x, e.clientY - d.y) > 3;
    setPan({ x: d.px - (e.clientX - d.x) * scale, y: d.py - (e.clientY - d.y) * scale });
  };
  const onUp = () => { drag.current = null; };

  const hot = new Set<string>();
  if (selected) { hot.add(selected.id); for (const l of map.links) if (l.from === selected.id || l.to === selected.id) { hot.add(l.from); hot.add(l.to); } }
  const shown = (n: MapNode) => matches(n, query, view.filter, personal);
  const firstMatch = query.trim() ? [...map.topics, ...map.patterns].find(shown) : undefined;
  const counts = TONE_ORDER.map((t) => [t, [...map.topics, ...map.patterns].filter((n) => toneOf(n.mastery) === t).length] as const);

  return (
    <div className="const">
      {notice && <p className="app-notice" role="status">{notice}</p>}
      {!signedIn && <p className="app-notice" role="status">Sign in to colour this map by your own mastery and to see the server's suggested learning path.</p>}
      <div className="const-tools">
        <TextField label="Find a topic or pattern" type="search" icon="search" value={query} onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && firstMatch) select(firstMatch.id); }} placeholder="For example: frequency" />
        {personal && <SegmentedControl<Filter> label="Show" value={view.filter} onChange={(filter) => setView({ filter })}
          options={[{ value: "all", label: "All" }, { value: "weak", label: "Needs work" }, { value: "none", label: "Not tried" }, { value: "strong", label: "Strong" }]} />}
        {steps.length > 0 && <label className="const-check"><input type="checkbox" checked={view.showPath} onChange={(e) => setView({ showPath: e.target.checked })} /> Show suggested path</label>}
        <span className="os-row const-zoom" role="group" aria-label="Zoom">
          <Button onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.25).toFixed(2)))} aria-label="Zoom out">−</Button>
          <Button onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))} aria-label="Zoom in">+</Button>
          <Button onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>Reset</Button>
        </span>
      </div>
      <div className="const-body">
        <div className="const-map">
          <svg ref={svg} viewBox={viewBox} role="group" aria-label="Knowledge constellation. Topics are large nodes; patterns are small nodes joined to the topics that contain them."
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
            onWheel={(e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom((z) => Math.min(3, Math.max(0.6, +(z - Math.sign(e.deltaY) * 0.15).toFixed(2)))); } }}>
            <g className="const-links">
              {map.links.map((l) => { const a = map.byId.get(l.from)!, b = map.byId.get(l.to)!; return <line key={`${l.from}|${l.to}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} data-hot={hot.has(l.from) && hot.has(l.to) ? "" : undefined} />; })}
            </g>
            {view.showPath && steps.length > 1 && (
              <polyline className="const-path" points={steps.map((s) => `${s.node.x},${s.node.y}`).join(" ")} fill="none" />
            )}
            {[...map.patterns, ...map.topics].map((n) => {
              const tone = toneOf(n.mastery);
              const dim = !shown(n);
              const sel = selected?.id === n.id;
              const label = n.type === "topic" || sel || (query.trim() && !dim) || map.patterns.length <= 18 || hot.has(n.id);
              const m = n.mastery;
              const spoken = `${n.label}, ${n.type}, ${map.problems.get(n.id)?.length ?? 0} problems. ${personal ? (m && m.attempted ? `${TONE_TEXT[tone]}: ${m.solved} of ${m.attempted} attempted solved.` : TONE_TEXT[tone]) : ""}`;
              return (
                <g key={n.id} data-node={n.id} data-type={n.type} data-tone={tone} data-selected={sel || undefined} data-dim={dim || undefined} transform={`translate(${n.x} ${n.y})`}
                  role="button" tabIndex={0} aria-pressed={sel} aria-label={spoken} onClick={() => select(n.id)} onKeyDown={key(n.id)}>
                  <circle className="const-halo" r={n.r + 5} />
                  <circle className="const-star" r={n.r} />
                  {label && <text y={n.type === "topic" ? -n.r - 8 : n.r + 14} textAnchor="middle">{n.label}</text>}
                </g>
              );
            })}
            {view.showPath && steps.map((s) => (
              <g key={`path-${s.node.id}`} className="const-badge" transform={`translate(${s.node.x + s.node.r + 4} ${s.node.y - s.node.r - 4})`} aria-hidden="true">
                <circle r="8" /><text textAnchor="middle" y="3.5">{s.step.order}</text>
              </g>
            ))}
          </svg>
          <p className="app-muted const-hint">Drag to pan. Select a node for details. Prerequisite links are not part of the server's graph, so none are drawn.</p>
        </div>
        <aside className="const-detail" aria-label="Details" aria-live="polite">
          {selected ? <Detail key={selected.id} node={selected} map={map} graph={graph} path={path} personal={personal} owner={owner} go={go} select={select} /> : (
            <div className="os-stack">
              <h2>How to read this</h2>
              <p className="app-muted">Large nodes are topics and small ones are patterns. A pattern joined to two topics is a real connection between them. Node size follows how many problems sit under it.</p>
              {personal ? (
                <>
                  <p className="app-muted">Outline and fill show your mastery, from the server's figures. A node with no attempts is hollow.</p>
                  <ul className="const-legend" aria-label="Mastery key">{counts.map(([t, n]) => <li key={t} data-tone={t}><span aria-hidden="true" />{TONE_TEXT[t]} <small>{n}</small></li>)}</ul>
                </>
              ) : <p className="app-muted">Sign in to see your mastery on the map.</p>}
              {path && path.steps.length > 0 && <p className="app-muted">Numbered nodes are the first steps of the server's learning path: {path.order.toLowerCase()}.</p>}
              {pathError && <p className="app-muted" role="status">The learning path could not be loaded: {pathError}</p>}
            </div>
          )}
        </aside>
      </div>
      <details className="const-list">
        <summary>Topics and patterns as a list</summary>
        <ul>{map.topics.map((t) => (
          <li key={t.id}>
            <button type="button" aria-pressed={view.selected === t.id} onClick={() => select(t.id)}>{t.label}<small>{map.problems.get(t.id)?.length ?? 0} problems</small></button>
            <ul>{map.patterns.filter((p) => p.topics.includes(t.id)).map((p) => <li key={p.id}><button type="button" aria-pressed={view.selected === p.id} onClick={() => select(p.id)}>{p.label}</button></li>)}</ul>
          </li>
        ))}</ul>
      </details>
      {mobile && <span hidden />}
    </div>
  );
}

function Detail({ node, map, graph, path, personal, owner, go, select }: { node: MapNode; map: Map_; graph: Graph; path: LearningPath | undefined; personal: boolean; owner: string; go: (p: string) => void; select: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const notes = useItems("notes", owner).items.filter((n) => `${n.title} ${n.body}`.toLowerCase().includes(node.label.toLowerCase())).slice(0, 3);
  const snippets = useItems("snippets", owner).items.filter((n) => `${n.title} ${n.body}`.toLowerCase().includes(node.label.toLowerCase())).slice(0, 3);
  const problems = map.problems.get(node.id) ?? [];
  const tone = toneOf(node.mastery);
  const m = node.mastery;
  const step = path?.steps.find((s) => s.pattern.id === node.id);
  const parents = node.topics.map((id) => map.byId.get(id)).filter(Boolean) as MapNode[];
  const kids = node.type === "topic" ? map.patterns.filter((p) => p.topics.includes(node.id)) : [];
  const links = node.type === "pattern" ? related(map, node.id, graph) : [];
  const visual = visualFor(node.label);
  const practise = async () => {
    setBusy(true); setError("");
    try { const s = await createPracticeSession({ pattern: node.slug }); go(`/adaptive/session/${s.id}`); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="os-stack const-card">
      <h2>{node.label}</h2>
      <p className="app-muted">{node.type === "topic" ? "Topic" : "Pattern"} · {problems.length} problem{problems.length === 1 ? "" : "s"}{parents.length > 1 ? ` · under ${parents.map((p) => p.label).join(" and ")}` : parents[0] && node.type === "pattern" ? ` · in ${parents[0].label}` : ""}</p>
      {personal && (
        <section aria-label="Your mastery" className="const-mastery" data-tone={tone}>
          <strong>{TONE_TEXT[tone]}</strong>
          {m && m.attempted > 0
            ? <p>{m.solved} of {m.attempted} attempted problems solved ({percent(m.solveRate)}). Evidence: {percent(m.confidence)}, from {m.attempted} problem{m.attempted === 1 ? "" : "s"}.</p>
            : <p>You have not attempted anything here yet.</p>}
          <small>Measured by the server from your submissions. {m && m.attempted > 0 && m.attempted < 2 ? "With fewer than 2 problems it does not judge yet." : ""}</small>
        </section>
      )}
      {step && (
        <section aria-label="Learning path">
          <strong>Step {step.order} of the suggested path</strong>
          <p>{step.status === "weak" ? "Needs work" : step.status === "new" ? "Not tried yet" : "In progress"}: {step.evidence}. {step.remaining} unsolved.</p>
        </section>
      )}
      <div className="os-row const-actions">
        <Button variant="primary" onClick={() => go(`/questions/by/${node.type === "topic" ? "topic" : "pattern"}/${node.slug}`)}>Browse {problems.length} problem{problems.length === 1 ? "" : "s"}</Button>
        {node.type === "topic" ? <Button onClick={() => go(`/adaptive/new/${node.slug}`)}>Practise this topic</Button> : <Button onClick={() => void practise()} disabled={busy || !personal}>{busy ? "Creating…" : "Practise this pattern"}</Button>}
        {visual && <Button onClick={() => go(`/visualizer/${visual.id}`)}>Visualize: {visual.label}</Button>}
        {personal && <Button variant="quiet" onClick={() => go("/skills")}>Skill DNA</Button>}
      </div>
      {node.type === "pattern" && !personal && <p className="app-muted">Sign in to start a practice session on a pattern.</p>}
      {error && <p className="app-alert" role="alert">{error}</p>}
      {kids.length > 0 && <section aria-label="Patterns in this topic"><h3>Patterns in this topic</h3><div className="const-chips">{kids.map((p) => <button key={p.id} type="button" data-tone={toneOf(p.mastery)} onClick={() => select(p.id)}>{p.label}</button>)}</div></section>}
      {parents.length > 0 && node.type === "pattern" && <section aria-label="Topics"><h3>{parents.length > 1 ? "Connects these topics" : "Topic"}</h3><div className="const-chips">{parents.map((p) => <button key={p.id} type="button" onClick={() => select(p.id)}>{p.label}</button>)}</div></section>}
      {links.length > 0 && (
        <section aria-label="Related patterns"><h3>Practised alongside</h3>
          <ul className="app-rows">{links.map((l) => <li key={l.node.id}><div><button type="button" className="const-link" onClick={() => select(l.node.id)}>{l.node.label}</button><small>{l.via}</small></div></li>)}</ul>
        </section>
      )}
      {problems.length > 0 && (
        <section aria-label="Problems"><h3>Problems</h3>
          <ul className="app-rows">{problems.slice(0, 8).map((q) => (
            <li key={q.id}><Link to={`/studio/${q.slug}`}><span>{q.label}</span>{q.difficulty && <Difficulty level={q.difficulty} />}{personal && <small>{q.solved ? "Solved" : q.practised ? "Tried" : ""}</small>}</Link></li>
          ))}</ul>
          {problems.length > 8 && <p className="app-muted">{problems.length - 8} more in the Problem Explorer.</p>}
        </section>
      )}
      {(notes.length > 0 || snippets.length > 0) && (
        <section aria-label="Your notes"><h3>Your notes and snippets that mention this</h3>
          <ul className="app-rows">{notes.map((n) => <li key={n.id}><Link to={`/notebook/${n.id}`}><span>{n.title || "Untitled"}</span><small>Note</small></Link></li>)}{snippets.map((n) => <li key={n.id}><Link to={`/snippets/${n.id}`}><span>{n.title || "Untitled"}</span><small>Snippet</small></Link></li>)}</ul>
        </section>
      )}
      {node.type === "topic" && (map.subtopics.get(node.id)?.length ?? 0) > 0 && <p className="app-muted">Subtopics: {map.subtopics.get(node.id)!.map((s) => s.label).join(", ")}.</p>}
    </div>
  );
}
