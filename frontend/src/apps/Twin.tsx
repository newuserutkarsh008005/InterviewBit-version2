import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import { getActivity, getFocusAnalytics, getServerInsights, getSignals, getWeaknesses } from "../services/intelligence.ts";
import { getStressAnalytics, getTopics } from "../services/learning.ts";
import { Columns, Meter } from "./charts.tsx";
import { useShell } from "./context.ts";
import { useResource } from "./data.ts";
import { load as loadFocus, totals as focusTotals } from "./focus/store.ts";
import { App, Resource, SignedIn } from "./parts.tsx";
import { Recommendations } from "./Recommendations.tsx";
import { duration, nameMap, percent } from "./skills.ts";
import { attemptsBeforeSolve, failureBreakdown, graded, hourHistogram, hourLabel, languageShare, peakWindow, recurring, repeatedFailures } from "./twin.ts";

const verdictText = (v: string) => v.toLowerCase().replaceAll("_", " ");
const Badge = ({ kind }: { kind: "measured" | "inferred" }) => <span className="twin-badge" data-kind={kind}>{kind === "measured" ? "Measured" : "Inferred"}</span>;
const Section = ({ id, title, kind, note, children }: { id: string; title: string; kind: "measured" | "inferred"; note?: ReactNode; children: ReactNode }) => (
  <section className="twin-section" data-kind={kind} aria-labelledby={id}><h2 id={id}>{title} <Badge kind={kind} /></h2>{note && <p className="app-muted">{note}</p>}{children}</section>
);

export default function Twin() {
  return (
    <App name="twin" title="Developer Twin" meta="How you actually work, over time. Measured figures are counted from your records. Inferred ones are a rule's reading of those counts, shown with the numbers it used.">
      <SignedIn what="Your developer twin">
        <div className="twin">
          <p className="twin-key app-muted"><Badge kind="measured" /> counted from your graded submissions, runs and sessions. <Badge kind="inferred" /> a statement produced by a server rule from the counts, with its evidence beside it. Nothing here is predicted.</p>
          <Habits />
          <Mistakes />
          <Inferred />
          <section className="twin-section" aria-labelledby="tw-next"><h2 id="tw-next">Next steps <span className="twin-badge" data-kind="server">From the server</span></h2>
            <p className="app-muted">The server's recommendations for what to do next, with its reasons. They are not written by this page.</p>
            <Recommendations limitRevision={3} />
          </section>
        </div>
      </SignedIn>
    </App>
  );
}

function Habits() {
  const { owner } = useShell();
  const act = useResource("twin-activity", getActivity, 60_000);
  const signals = useResource("skill-signals", getSignals, 60_000);
  const focus = useResource("focus-analytics", () => getFocusAnalytics(30), 60_000);
  const stress = useResource("stress-analytics", getStressAnalytics, 60_000);
  const local = focusTotals(loadFocus(owner).history, 30);
  return (
    <Section id="tw-habits" title="Problem-solving habits" kind="measured">
      <Resource state={act} label="recent activity">{(a) => {
        const g = graded(a.rows), hist = hourHistogram(a.rows), peak = peakWindow(hist), langs = languageShare(a.rows), tries = attemptsBeforeSolve(a.rows);
        const consistency = signals.data?.find((s) => s.key === "consistency"), speed = signals.data?.find((s) => s.key === "timeEfficiency");
        return (
          <>
            {a.notes.map((n) => <p key={n} className="app-notice" role="status">{n}</p>)}
            <p className="app-muted">Based on your latest {g.length} graded submission{g.length === 1 ? "" : "s"} (up to 100 from practice and 100 from interviews).</p>
            {g.length === 0 ? <p className="app-muted">No graded submissions yet, so there is no habit to show.</p> : (
              <>
                <dl className="ana-figures">
                  <div><dt>Solved on the first try</dt><dd>{tries.solved ? `${tries.firstTry} of ${tries.solved}` : "No data"}<small> practice problems</small></dd></div>
                  <div><dt>Submissions per solve</dt><dd>{tries.mean === null ? "No data" : tries.mean.toFixed(1)}<small> practice, average</small></dd></div>
                  <div><dt>Active days, last 28</dt><dd>{consistency?.status === "measured" && consistency.value !== null ? Math.round(consistency.value * 28) : "No data"}</dd></div>
                  <div><dt>Median time to solve</dt><dd>{speed?.status === "measured" && speed.value !== null ? duration(speed.value) : "No data"}<small> interviews</small></dd></div>
                </dl>
                <h3>When you submit <small className="app-muted">(your local time)</small></h3>
                <Columns label="Graded submissions by hour of day" data={hist.map((b) => ({ label: hourLabel(b.hour), total: b.submissions, part: b.accepted }))} totalName="submissions" />
                <p>{peak ? <>Most of your submissions ({peak.submissions} of {peak.total}) fall between <strong>{hourLabel(peak.from)}</strong> and <strong>{hourLabel(peak.to)}</strong>.</> : <span className="app-muted">Too few submissions (under 10) to name a busiest time of day.</span>}</p>
                <h3>Languages</h3>
                <ul className="ana-bars">{langs.map((l) => <li key={l.language}><span>{l.language}</span><Meter value={l.count} max={g.length} label={`${l.language} submissions`} /><small>{l.count} ({percent(l.share)}%)</small></li>)}</ul>
              </>
            )}
          </>
        );
      }}</Resource>
      <h3>Focus and pressure</h3>
      <dl className="ana-figures">
        <div><dt>Focus sessions, 30 days</dt><dd>{focus.data?.completed ?? local.completed}<small> {focus.data ? "on your account" : "on this device"}</small></dd></div>
        <div><dt>Focused time</dt><dd>{duration(focus.data?.focusedSec ?? local.focusedSec)}</dd></div>
        <div><dt>Stress sessions</dt><dd>{stress.data ? stress.data.sessions : "Unavailable"}</dd></div>
        <div><dt>Retries within 30 s of a failure</dt><dd>{stress.data?.averages.panicScore.mean == null ? "No data" : `${Math.round(stress.data.averages.panicScore.mean)}%`}<small> stress sessions</small></dd></div>
      </dl>
    </Section>
  );
}

function Mistakes() {
  const act = useResource("twin-activity", getActivity, 60_000);
  return (
    <Section id="tw-mistakes" title="Recurring mistakes" kind="measured" note="How your graded submissions failed. A mistake counts as recurring when the same verdict appears at least 3 times.">
      <Resource state={act} label="recent activity">{(a) => {
        const fails = failureBreakdown(a.rows), repeat = recurring(fails), stuck = repeatedFailures(a.rows);
        const total = fails.reduce((n, f) => n + f.count, 0);
        return total === 0 ? <p className="app-muted">No failed graded submissions in your recent activity.</p> : (
          <>
            <ul className="ana-bars" aria-label="Failed submissions by verdict">{fails.map((f) => <li key={f.verdict}><span>{verdictText(f.verdict)}</span><Meter value={f.count} max={total} label={verdictText(f.verdict)} /><small>{f.count} ({percent(f.share)}%)</small></li>)}</ul>
            {repeat.length > 0 ? <p>Recurring: {repeat.map((f) => `${verdictText(f.verdict)} (${f.count} times)`).join(", ")}.</p> : <p className="app-muted">No verdict has repeated 3 times yet.</p>}
            {stuck.length > 0 && <><h3>Problems you failed repeatedly</h3><ul className="app-rows">{stuck.slice(0, 5).map((s) => <li key={s.slug}><div><Link to={`/studio/${s.slug}`}>{s.slug}</Link><small>{s.failures} failed submissions · {s.solved ? "solved since" : "not solved yet"}</small></div></li>)}</ul></>}
            <p className="app-muted">Interview submissions are counted above but cannot be tied to a problem, so the problem list uses practice submissions only.</p>
          </>
        );
      }}</Resource>
    </Section>
  );
}

function Inferred() {
  const insights = useResource("skill-insights", getServerInsights, 60_000);
  const weak = useResource("skill-weaknesses", getWeaknesses, 60_000);
  const tree = useResource("topics", getTopics, 10 * 60_000);
  const name = nameMap(tree.data ?? []);
  return (
    <Section id="tw-inferred" title="What the server infers" kind="inferred" note="Each statement comes from a fixed server rule applied to your counts. The evidence is the number the rule used, so you can check it.">
      <Resource state={insights} label="insights">{(list) => list.length === 0 ? <p className="app-muted">No rule has fired yet. Insights need enough graded activity to rest on.</p> : (
        <ul className="twin-insights">{list.map((i) => <li key={`${i.type}:${i.message}`}><strong>{i.message}</strong><small className="app-muted">{i.type} · evidence: {Object.entries(i.evidence).map(([k, v]) => `${k.replace(/([A-Z])/g, " $1").toLowerCase()} ${String(v)}`).join(", ")}</small></li>)}</ul>
      )}</Resource>
      <h3>Weak patterns and topics</h3>
      <Resource state={weak} label="weaknesses">{(rows) => rows.length === 0 ? <p className="app-muted">None flagged: a weakness needs at least 2 attempted problems and a solve rate under 60%.</p> : (
        <ul className="app-rows">{rows.map((r) => <li key={`${r.level}:${r.slug}`}><div><span>{name(r.slug)} <small>{r.level}</small></span><small>{r.mastery}% · {r.solved} of {r.attempted} solved</small></div></li>)}</ul>
      )}</Resource>
    </Section>
  );
}
