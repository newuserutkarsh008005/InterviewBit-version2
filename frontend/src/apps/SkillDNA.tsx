import { useState } from "react";
import { Link } from "react-router-dom";
import { getMastery, getProfile, getSignals, getStrengths, getTrends, getWeaknesses, type Signal } from "../services/intelligence.ts";
import { getTopics } from "../services/learning.ts";
import { EmptyState, SegmentedControl } from "../ui";
import { Columns, LineChart } from "./charts.tsx";
import { day, useResource, useViewState } from "./data.ts";
import { App, Resource, SignedIn } from "./parts.tsx";
import { Recommendations } from "./Recommendations.tsx";
import { compareWindows, duration, mergeMap, nameMap, percent, radarAxes, radarPath, tone, type Tile } from "./skills.ts";

const TABS = [{ value: "profile", label: "Profile" }, { value: "map", label: "Skill map" }, { value: "trends", label: "Trends" }, { value: "next", label: "Next steps" }];

export default function SkillDNA() {
  const [tab, setTab] = useViewState("skills-tab", "profile");
  return (
    <App name="skills" title="Skill DNA" meta="Measured from your own graded activity. A figure with no evidence says so instead of showing zero.">
      <SignedIn what="Your skill profile">
        <SegmentedControl label="Section" value={tab} onChange={setTab} options={TABS} />
        {tab === "profile" ? <ProfileTab /> : tab === "map" ? <MapTab /> : tab === "trends" ? <TrendsTab /> : <Recommendations />}
      </SignedIn>
    </App>
  );
}

/** Splits a label over at most two lines so long signal names stay inside the chart. */
const wrap = (label: string): string[] => { if (label.length <= 14) return [label]; const mid = label.lastIndexOf(" ", 14) > 0 ? label.lastIndexOf(" ", 14) : label.indexOf(" ", 14); return mid > 0 ? [label.slice(0, mid), label.slice(mid + 1)] : [label]; };

function Radar({ signals }: { signals: Signal[] }) {
  const axes = radarAxes(signals);
  const measured = axes.filter((a) => a.point);
  const summary = measured.length ? `Skill radar. ${axes.map((a) => `${a.label}: ${a.value === null ? "no evidence" : `${percent(a.value)}%`}`).join("; ")}` : "Skill radar: no measured signals yet";
  return (
    <svg className="radar" viewBox="-75 -5 350 210" role="img" aria-label={summary}>
      {[0.25, 0.5, 0.75, 1].map((r) => <polygon key={r} className="radar-ring" points={axes.map((a) => `${(100 + Math.cos(a.angle) * 80 * r).toFixed(1)},${(100 + Math.sin(a.angle) * 80 * r).toFixed(1)}`).join(" ")} />)}
      {axes.map((a) => <line key={a.key} className="radar-spoke" x1={100} y1={100} x2={100 + Math.cos(a.angle) * 80} y2={100 + Math.sin(a.angle) * 80} data-measured={a.value !== null} />)}
      {measured.length > 0 && <path className="radar-shape" d={radarPath(axes)} />}
      {measured.map((a) => <circle key={a.key} className="radar-dot" cx={a.point![0]} cy={a.point![1]} r={3}><title>{`${a.label}: ${percent(a.value)}% from ${a.n} record${a.n === 1 ? "" : "s"}`}</title></circle>)}
      {axes.map((a) => <text key={a.key} className="radar-label" data-measured={a.value !== null} x={a.anchor[0]} y={a.anchor[1]} textAnchor={Math.abs(Math.cos(a.angle)) < 0.2 ? "middle" : Math.cos(a.angle) > 0 ? "start" : "end"} dominantBaseline="middle">{wrap(a.label).map((line, k, all) => <tspan key={k} x={a.anchor[0]} dy={k === 0 ? `${-(all.length - 1) * 0.55}em` : "1.1em"}>{line}</tspan>)}</text>)}
    </svg>
  );
}

const show = (s: Signal) => {
  if (s.status === "not_measured") return "Not measured";
  if (s.status === "insufficient" || s.value === null) return "No evidence";
  if (s.unit === "ratio") return `${percent(s.value)}%`;
  if (s.unit === "seconds") return duration(s.value);
  return `${s.value} ${s.unit ?? ""}`.trim();
};

function ProfileTab() {
  const profile = useResource("skill-profile", getProfile, 60_000);
  const signals = useResource("skill-signals", getSignals, 60_000);
  const strengths = useResource("skill-strengths", getStrengths, 60_000);
  const weaknesses = useResource("skill-weaknesses", getWeaknesses, 60_000);
  const tree = useResource("topics", getTopics, 10 * 60_000);
  const name = nameMap(tree.data ?? []);
  return (
    <div className="ana">
      <Resource state={profile} label="profile">{(p) => (
        <dl className="ana-figures">
          <div><dt>Rating</dt><dd>{p.rating}</dd></div>
          <div><dt>Solved</dt><dd>{p.questionsSolved}<small> of {p.questionsAttempted} tried</small></dd></div>
          <div><dt>Streak</dt><dd>{p.streak.current}<small> day{p.streak.current === 1 ? "" : "s"}, best {p.streak.longest}</small></dd></div>
          <div><dt>Signals measured</dt><dd>{p.signalsMeasured}<small> of {p.signalsTotal}</small></dd></div>
          <div><dt>Overall confidence</dt><dd>{percent(p.overallConfidence)}%<small> from {p.questionsSolved} solved</small></dd></div>
        </dl>
      )}</Resource>
      <Resource state={signals} label="skill signals">{(list) => {
        const speed = list.find((s) => s.key === "timeEfficiency"), attempts = list.find((s) => s.key === "attemptsToSolve");
        return (
          <div className="dna">
            <section aria-labelledby="dna-radar"><h2 id="dna-radar">Skill DNA</h2><Radar signals={list} />
              <p className="app-muted">Only ratio signals are drawn. A signal without evidence is left off the shape, not drawn as zero.</p></section>
            <section aria-labelledby="dna-signals"><h2 id="dna-signals">Signals</h2>
              <table className="report-table"><thead><tr><th>Signal</th><th>Value</th><th>Based on</th><th>Confidence</th></tr></thead>
                <tbody>{list.map((s) => (
                  <tr key={s.key} data-status={s.status} title={s.definition}><th scope="row">{s.label}<small className="dna-def">{s.definition}</small></th><td>{show(s)}</td><td>{s.n ? `${s.n} record${s.n === 1 ? "" : "s"}` : ""}</td><td>{s.status === "measured" ? `${percent(s.confidence)}%` : ""}</td></tr>
                ))}</tbody></table>
              <dl className="ana-figures dna-speed">
                <div><dt>Solving speed</dt><dd>{speed && speed.status === "measured" && speed.value !== null ? duration(speed.value) : "No evidence"}<small> {speed?.n ? `median over ${speed.n} interview question${speed.n === 1 ? "" : "s"}` : "interview questions only"}</small></dd></div>
                <div><dt>Submissions per solve</dt><dd>{attempts && attempts.status === "measured" && attempts.value !== null ? attempts.value : "No evidence"}<small> {attempts?.n ? `average over ${attempts.n} solved` : ""}</small></dd></div>
              </dl>
            </section>
          </div>
        );
      }}</Resource>
      <div className="ana-pair">
        <section aria-labelledby="dna-strong"><h2 id="dna-strong">Strengths</h2>
          <Resource state={strengths} label="strengths">{(rows) => rows.length === 0 ? <p className="app-muted">None yet. A strength needs at least two attempted problems and an 80% solve rate.</p> :
            <ul className="app-rows">{rows.map((r) => <li key={`${r.level}:${r.slug}`}><div><span>{name(r.slug)} <small>{r.level}</small></span><small>{r.mastery}% · {r.solved} of {r.attempted}</small></div></li>)}</ul>}</Resource></section>
        <section aria-labelledby="dna-weak"><h2 id="dna-weak">Weaknesses</h2>
          <Resource state={weaknesses} label="weaknesses">{(rows) => rows.length === 0 ? <p className="app-muted">None flagged. A weakness needs at least two attempted problems and a solve rate under 60%.</p> :
            <ul className="app-rows">{rows.map((r) => <li key={`${r.level}:${r.slug}`}><div><span>{name(r.slug)} <small>{r.level}</small></span><small>{r.mastery}% · {r.solved} of {r.attempted}</small></div></li>)}</ul>}</Resource></section>
      </div>
    </div>
  );
}

function MapTab() {
  const tree = useResource("topics", getTopics, 10 * 60_000);
  const topics = useResource("skill-topics", () => getMastery("topics"), 60_000);
  const patterns = useResource("skill-patterns", () => getMastery("patterns"), 60_000);
  const [level, setLevel] = useViewState("skills-level", "topics");
  const [picked, setPicked] = useViewState("skills-picked", "");
  if (tree.error && !tree.data) return <EmptyState tone="error" icon="alert" title="Could not load the topic map" description={tree.error} />;
  if (!tree.data) return <Resource state={tree} label="skill map">{() => null}</Resource>;
  if (!topics.data) return <Resource state={topics} label="skill map">{() => null}</Resource>;
  if (!patterns.data) return <Resource state={patterns} label="skill map">{() => null}</Resource>;
  const tiles = mergeMap(tree.data, topics.data, patterns.data);
  if (tiles.length === 0) return <EmptyState icon="graph" title="The server publishes no topics" description="The map is built from the question bank's topics." />;
  const flat = tiles.flatMap((t) => t.patterns.map((p) => ({ ...p, parent: t.slug, count: 0 })));
  const cells = level === "topics" ? tiles : flat;
  const selected = level === "topics" ? tiles.find((t) => t.slug === picked) : undefined;
  const legend = <p className="app-muted map-legend"><i data-tone="none" /> not attempted <i data-tone="weak" /> below 60% <i data-tone="mid" /> 60-79% <i data-tone="strong" /> 80% and up</p>;
  return (
    <div className="ana">
      <SegmentedControl label="Level" value={level} onChange={setLevel} options={[{ value: "topics", label: "Topics" }, { value: "patterns", label: "Patterns" }]} />
      {legend}
      <div className="map" role="group" aria-label={level === "topics" ? "Topics" : "Patterns"}>
        {cells.map((c) => (
          <button key={c.slug} type="button" className="map-tile" data-tone={tone(c.mastery)} aria-pressed={level === "topics" && picked === c.slug} disabled={level !== "topics"}
            onClick={() => setPicked(picked === c.slug ? "" : c.slug)} aria-label={`${c.name}: ${c.mastery === null ? "not attempted" : `${c.mastery}% mastery, ${c.solved} of ${c.attempted} solved`}`}>
            <strong>{c.name}</strong>
            <span>{c.mastery === null ? "Not attempted" : `${c.mastery}%`}</span>
            <small>{c.mastery === null ? ("count" in c && c.count ? `${c.count} problems` : "") : `${c.solved} of ${c.attempted} solved`}</small>
          </button>
        ))}
      </div>
      {level === "patterns" && <p className="app-muted">Pattern tiles are read-only. Choose Topics to open a topic and see its patterns.</p>}
      {selected && <TileDetail tile={selected} />}
    </div>
  );
}

function TileDetail({ tile }: { tile: Tile }) {
  return (
    <section className="map-detail" aria-label={`${tile.name} detail`}>
      <h2>{tile.name}</h2>
      <p className="app-muted">{tile.mastery === null ? `Not attempted yet. The bank has ${tile.count} problem${tile.count === 1 ? "" : "s"} here.` : `${tile.mastery}% mastery: ${tile.solved} of ${tile.attempted} attempted solved. Confidence ${percent(tile.confidence)}% (it grows with the number of questions behind the figure).`}</p>
      {tile.patterns.length > 0 && (
        <ul className="app-rows" aria-label="Patterns in this topic">{tile.patterns.map((p) => (
          <li key={p.slug}><div><span>{p.name}</span><small>{p.mastery === null ? "not attempted" : `${p.mastery}% · ${p.solved} of ${p.attempted}`}</small><i className="map-pip" data-tone={tone(p.mastery)} /></div></li>
        ))}</ul>
      )}
      <div className="os-row"><Link className="os-button" data-variant="primary" to={`/adaptive/new/${tile.slug}`}>Practise {tile.name}</Link><Link className="os-button" data-variant="quiet" to="/questions">Browse problems</Link></div>
    </section>
  );
}

function TrendsTab() {
  const trends = useResource("skill-trends", () => getTrends(12), 60_000);
  return (
    <Resource state={trends} label="trends">{(t) => {
      const active = t.weeks.filter((w) => w.submissions > 0);
      const cmp = compareWindows(t.weeks, 4);
      return (
        <div className="ana">
          {active.length === 0 ? <EmptyState icon="analytics" title="No graded submissions in these 12 weeks" description="Weekly accuracy appears once you submit solutions." /> : (
            <>
              <section aria-labelledby="tr-week"><h2 id="tr-week">Submissions per week</h2><Columns label="Weekly submissions" data={t.weeks.map((w) => ({ label: w.weekStarting, total: w.submissions, part: w.accepted }))} totalName="submissions" /></section>
              <section aria-labelledby="tr-acc"><h2 id="tr-acc">Accuracy per week</h2>
                <LineChart label="Weekly accuracy" unit="%" points={active.map((w) => ({ x: Date.parse(w.weekStarting), y: Math.round((w.accuracy ?? 0) * 100), label: w.weekStarting }))} />
                <p className="app-muted">Weeks with no submissions are left out, not drawn as 0%.</p></section>
              <section aria-labelledby="tr-cmp"><h2 id="tr-cmp">Is it improving?</h2>
                {cmp.change === null ? <p className="app-muted">Not enough history: both the latest 4 weeks and the 4 before them need submissions.</p> : (
                  <p>Accuracy over the latest 4 weeks is <strong>{percent(cmp.recent.accuracy)}%</strong> ({cmp.recent.accepted} of {cmp.recent.submissions}), against <strong>{percent(cmp.before.accuracy)}%</strong> ({cmp.before.accepted} of {cmp.before.submissions}) in the 4 weeks before: {cmp.change === 0 ? "no change" : `${cmp.change > 0 ? "up" : "down"} ${Math.abs(Math.round(cmp.change * 100))} percentage points`}.</p>
                )}
                <p className="app-muted">Calculated here by adding up the weekly counts above. Small counts move a lot, so read the counts too.</p></section>
            </>
          )}
          <section aria-labelledby="tr-rating"><h2 id="tr-rating">Rating</h2>
            {t.rating.length === 0 ? <p className="app-muted">No rating changes yet. Your rating moves when you finish an interview.</p> : <LineChart label="Rating" points={t.rating.map((r) => ({ x: Date.parse(r.at), y: r.rating, label: day(r.at) }))} />}</section>
        </div>
      );
    }}</Resource>
  );
}
