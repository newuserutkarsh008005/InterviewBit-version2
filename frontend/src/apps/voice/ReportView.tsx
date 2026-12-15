import { useMemo, useState } from "react";
import { Button } from "../../ui";
import { Meter } from "../charts.tsx";
import { STAGE_LABEL } from "./conversation.ts";
import { codingFacts, highlight, parseReport, SCORE_KEYS, SCORE_LABEL, SCORE_NOTE, scoreText, scoreWord, searchTranscript, verdictWords } from "./report.ts";

const List = ({ title, items, empty }: { title: string; items: string[]; empty?: string }) => (
  <section className="vr-block" aria-label={title}>
    <h3>{title}</h3>
    {items.length ? <ul>{items.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="app-muted">{empty ?? "Nothing to show."}</p>}
  </section>
);

/** The interview's report, exactly as the server gave it. Nothing here is scored or judged by the page. */
export function ReportView({ raw, role, level, onDelete, onAgain }: { raw: unknown; role?: string; level?: string; onDelete?: () => Promise<void>; onAgain: () => void }) {
  const report = useMemo(() => parseReport(raw), [raw]);
  const facts = useMemo(() => codingFacts(report.coding.attempts), [report]);
  const [query, setQuery] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const found = useMemo(() => searchTranscript(report.transcript, query), [report, query]);

  async function remove() {
    if (!onDelete) return;
    setBusy(true); setProblem("");
    try { await onDelete(); } catch (e) { setProblem((e as Error).message); setBusy(false); }
  }

  return (
    <article className="vr">
      <header className="vr-head">
        <div><h2>Interview report</h2>{(role || level) && <p className="app-muted">{[role, level].filter(Boolean).join(" · ")}</p>}</div>
        <div className="os-row vr-actions"><Button onClick={() => window.print()}>Print or save as PDF</Button><Button variant="primary" onClick={onAgain}>Start another</Button></div>
      </header>

      {report.status === "PARTIAL" && <p className="app-notice" role="status">The written assessment could not be generated, so there are no scores. The coding results and the full conversation below are complete.</p>}
      {report.status === "COMPLETED" && report.evidence.level !== "SUFFICIENT" && (
        <p className="app-notice" role="status"><strong>{report.evidence.level === "INSUFFICIENT" ? "Very little to go on." : "Limited evidence."}</strong> {report.evidence.notes.join(" ")}</p>
      )}
      <p className="app-muted vr-disclaimer">This assessment is written by an AI from the conversation and your code. It can be wrong and is not a hiring decision. Coding results come from running your code against the tests.</p>

      {report.summary && <section className="vr-block"><h3>Summary</h3><p>{report.summary}</p></section>}

      <section className="vr-block" aria-label="Scores">
        <h3>Scores</h3>
        <ul className="vr-scores">
          {SCORE_KEYS.map((k) => {
            const v = report.scores[k];
            return (
              <li key={k} data-overall={k === "overall"}>
                <div className="vr-score-head"><span>{SCORE_LABEL[k]}</span><strong>{scoreText(v)}</strong></div>
                {v === null ? <small className="app-muted">Not enough evidence to score this.</small> : <Meter value={v} max={5} label={SCORE_LABEL[k]} />}
                <small className="app-muted">{v === null ? SCORE_NOTE[k] : `${scoreWord(v)}. ${SCORE_NOTE[k]}`}</small>
              </li>
            );
          })}
        </ul>
      </section>

      {report.assessments.map((a) => <section className="vr-block" key={a.label}><h3>{a.label}</h3><p>{a.text}</p></section>)}
      <div className="vr-columns">
        <List title="Strengths" items={report.strengths} empty="None stood out." />
        <List title="Concerns" items={report.concerns} empty="None noted." />
      </div>
      <List title="Resume observations" items={report.resumeObservations} empty="No observations." />

      <section className="vr-block" aria-label="Coding performance">
        <h3>Coding performance</h3>
        {!facts.total ? <p className="app-muted">{report.coding.question ? `You were given ${report.coding.question.title}, but no runs or submissions were recorded.` : "There was no coding in this interview."}</p> : (
          <>
            {report.coding.question && <p><strong>{report.coding.question.title}</strong>{report.coding.question.difficulty && <span className="app-muted"> · {report.coding.question.difficulty.toLowerCase()}</span>}</p>}
            <dl className="ana-figures">
              <div><dt>Test runs</dt><dd>{facts.runs}</dd></div>
              <div><dt>Submissions</dt><dd>{facts.submissions}</dd></div>
              <div><dt>Accepted</dt><dd>{facts.accepted ? "Yes" : "No"}</dd></div>
              {facts.best && <div><dt>Best attempt</dt><dd>{facts.best.passedTests} of {facts.best.totalTests}<small> tests</small></dd></div>}
            </dl>
            <table className="vr-table"><caption className="os-sr-only">Every run and submission</caption>
              <thead><tr><th scope="col">#</th><th scope="col">Type</th><th scope="col">Language</th><th scope="col">Result</th><th scope="col">Tests</th></tr></thead>
              <tbody>{report.coding.attempts.map((a, i) => <tr key={i}><td>{i + 1}</td><td>{a.kind === "RUN" ? "Run" : "Submit"}</td><td>{a.language}</td><td>{verdictWords(a.verdict)}</td><td>{a.totalTests ? `${a.passedTests ?? 0} of ${a.totalTests}` : "–"}</td></tr>)}</tbody>
            </table>
          </>
        )}
      </section>

      <section className="vr-block vr-transcript" aria-label="Transcript">
        <h3>Transcript <small className="app-muted">{report.candidateTurns} answers</small></h3>
        <div className="vr-search">
          <label className="os-sr-only" htmlFor="vr-q">Search the transcript</label>
          <input id="vr-q" type="search" className="voice-type" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the transcript" />
          {query.trim() && <span className="app-muted" role="status">{found.matches} match{found.matches === 1 ? "" : "es"} in {found.turns.length} message{found.turns.length === 1 ? "" : "s"}</span>}
        </div>
        {report.transcript.length === 0 ? <p className="app-muted">The transcript is not available.</p> : found.turns.length === 0 ? <p className="app-muted">Nothing matches “{query.trim()}”.</p> : (
          <ol className="vr-turns">
            {found.turns.map((t) => (
              <li key={t.position} data-who={t.speaker === "AI" ? "ai" : "you"}>
                <header>{t.speaker === "AI" ? "Interviewer" : "You"} <span className="app-muted">· {STAGE_LABEL[t.stage] ?? t.stage}</span></header>
                <p>{highlight(t.text, query).map((p, i) => p.match ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>)}</p>
              </li>
            ))}
          </ol>
        )}
      </section>

      {onDelete && (
        <footer className="vr-foot">
          {problem && <p className="app-alert" role="alert">{problem}</p>}
          {confirm
            ? <span className="os-row"><span>Delete this report and transcript for good?</span><Button variant="primary" onClick={() => void remove()} disabled={busy}>{busy ? "Deleting…" : "Yes, delete"}</Button><Button variant="quiet" onClick={() => setConfirm(false)}>Keep</Button></span>
            : <Button variant="quiet" onClick={() => setConfirm(true)}>Delete this report</Button>}
        </footer>
      )}
    </article>
  );
}
