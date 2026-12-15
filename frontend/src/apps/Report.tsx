import { Link } from "react-router-dom";
import { getReport, getSummary } from "../services/learning.ts";
import { minutes, useResource } from "./data.ts";
import { Resource, verdictLabel } from "./parts.tsx";
import { StressPanel } from "./StressPanel.tsx";

function Bars({ rows }: { rows: Array<[string, number, string?]> }) {
  const max = Math.max(1, ...rows.map(([, n]) => n));
  return <ul className="ana-bars">{rows.map(([label, n, extra]) => <li key={label}><span>{label}</span><i style={{ width: `${(n / max) * 100}%` }} /><code>{extra ?? n}</code></li>)}</ul>;
}

/** The finished-interview report: everything shown is a field of the server's report, summary or stress response. */
export function Report({ interviewId, mode }: { interviewId: string; mode: string }) {
  const report = useResource(`report:${interviewId}`, () => getReport(interviewId), 60_000);
  const summary = useResource(`isummary:${interviewId}`, () => getSummary(interviewId), 60_000);
  return (
    <Resource state={report} label="report">{(r) => {
      const s = r.summary;
      return (
        <div className="report">
          <dl className="ana-figures">
            <div><dt>Solved</dt><dd>{s.totals.solved}<small> of {s.totals.questions}</small></dd></div>
            <div><dt>Accuracy</dt><dd>{Math.round(s.accuracy * 100)}%</dd></div>
            <div><dt>Graded submissions</dt><dd>{s.submissions}</dd></div>
            <div><dt>Time on problems</dt><dd>{minutes(s.timeSpentSec)}</dd></div>
            <div><dt>Rating</dt><dd>{s.rating.before !== null && s.rating.after !== null ? <>{s.rating.before} → {s.rating.after}<small> ({s.rating.delta >= 0 ? "+" : ""}{s.rating.delta})</small></> : "Unchanged"}</dd></div>
          </dl>
          <section aria-label="Questions">
            <h2>Questions</h2>
            <table className="report-table"><thead><tr><th>#</th><th>Problem</th><th>Result</th><th>Attempts</th><th>Time</th></tr></thead>
              <tbody>{s.questions.map((q) => <tr key={q.position}><td>{q.position}</td><td><Link to={`/studio/${q.slug}`}>{q.title}</Link> <small>{q.difficulty.toLowerCase()}</small></td><td data-status={q.status}>{q.status.toLowerCase()}{q.finalVerdict ? ` · ${verdictLabel(q.finalVerdict)}` : ""}</td><td>{q.attempts}</td><td>{minutes(q.timeSpentSec)}</td></tr>)}</tbody></table>
          </section>
          <div className="ana-pair">
            <section><h2>Where the time went</h2><Bars rows={r.timeDistribution.map((t) => [`Question ${t.position}`, t.share, `${Math.round(t.share * 100)}% · ${minutes(t.timeSpentSec)}`])} /></section>
            <section><h2>Verdicts</h2>{Object.keys(s.verdicts).length ? <Bars rows={Object.entries(s.verdicts).map(([k, v]) => [verdictLabel(k), v])} /> : <p className="app-muted">No graded submissions.</p>}</section>
          </div>
          {s.topics.length > 0 && <section><h2>By topic</h2><Bars rows={s.topics.map((t) => [t.topic, t.solved, `${t.solved} of ${t.questions} solved`])} /></section>}
          {mode === "STRESS" && <StressPanel interviewId={interviewId} />}
          <section aria-label="Recommendations">
            <h2>What to work on</h2>
            {r.recommendations.length === 0 ? <p className="app-muted">Nothing flagged: every question was solved.</p> : <ul className="app-rows">{r.recommendations.map((x) => <li key={x.action}><span>{x.action}</span><small>{x.evidence}</small></li>)}</ul>}
          </section>
          {summary.data && (
            <section aria-label="How questions were chosen">
              <h2>How the questions were chosen</h2>
              <ul className="app-rows">{summary.data.questions.map((q) => <li key={q.position}><span>{q.question?.title ?? `Question ${q.position}, not reached`}</span><small>policy {q.selection.policy} · rated {q.selection.ratingAtSelection ?? "unknown"}{q.selection.candidateRating !== null ? ` for a ${q.selection.candidateRating} candidate` : ""}{q.selection.targetsWeakArea ? " · targets a weaker area" : ""}{q.ratingDelta !== null ? ` · rating ${q.ratingDelta >= 0 ? "+" : ""}${q.ratingDelta}` : ""}</small></li>)}</ul>
            </section>
          )}
          <p className="app-muted">Report policy {r.policyVersion}. Hidden tests and reference solutions are never part of a report.</p>
        </div>
      );
    }}</Resource>
  );
}
