import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { getStressAnalytics, getStressConfig, type StressAnalytics } from "../services/learning.ts";
import { Button, SegmentedControl } from "../ui";
import { beginInterview, day, isOpen, minutes, useHistory, useResource, useViewState } from "./data.ts";
import { App, listKeys, Resource, SignedIn } from "./parts.tsx";
import { ScoreCard } from "./StressPanel.tsx";

const KEYS = ["pressureScore", "recoveryScore", "clutchScore", "panicScore"] as const;
const LABEL = { pressureScore: "Pressure", recoveryScore: "Recovery", clutchScore: "Clutch", panicScore: "Panic", timeManagement: "Time management" } as const;

/** Stress Lab is its own mode: a pressure-focused timed interview, with the server's pressure measures afterwards. */
export default function StressLab() {
  const navigate = useNavigate();
  const history = useHistory();
  const config = useResource("stress-config", getStressConfig, 10 * 60_000);
  const analytics = useResource("stress-analytics", getStressAnalytics, 30_000);
  const [length, setLength] = useViewState("stress", "45");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const open = history.data?.items.find(isOpen);
  const create = async () => {
    setBusy(true); setError("");
    try { navigate(`/interviews/${await beginInterview({ mode: "STRESS", durationSec: Number(length) * 60 })}`); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const bounds = config.data?.durationSec;
  const lengths = [25, 45, 60].filter((m) => !bounds || (m * 60 >= bounds.min && m * 60 <= bounds.max));
  const sessions = history.data?.items.filter((r) => r.mode === "STRESS").slice(0, 10) ?? [];
  return (
    <App name="stress" title="Stress Lab" meta="Timed sessions that measure how your work changes as the clock runs down.">
      <SignedIn what="Stress sessions">
        <div className="lab">
          {open && <p className="app-notice">You have an open {open.mode.toLowerCase()} session. <Link to={`/interviews/${open.id}`}>Resume it</Link> before starting another.</p>}
          <div className="lab-dial" data-kind="stress"><span>Time on the clock</span><strong>{length}<small> min</small></strong>
            {config.data && <small>{config.data.questionsPerSession} problems</small>}</div>
          {config.data?.selection && <p className="app-muted lab-note">How problems are chosen: {config.data.selection.replace(/\.$/, "")}.</p>}
          <SegmentedControl label="Session length" value={length} onChange={setLength} options={lengths.map((m) => ({ value: String(m), label: `${m} min` }))} />
          <Button variant="primary" disabled={busy} onClick={() => void create()}>{busy ? "Creating…" : "Create stress session"}</Button>
          <p className="app-muted">The clock starts when you press Start inside the session. Measures describe submission timing only, not your mind or character.</p>
          {error && <p className="app-alert" role="alert">{error}</p>}
          <h2>Long-term pressure profile</h2>
          <Resource state={analytics} label="stress analytics">{(a) => <Profile data={a} />}</Resource>
          <h2>Previous sessions</h2>
          {sessions.length === 0 ? <p className="app-muted">{history.loading ? "Loading…" : history.error ?? "None yet."}</p> : (
            <ul className="app-rows" onKeyDown={listKeys}>{sessions.map((row) => <li key={row.id}><Link to={`/interviews/${row.id}`}><span>{day(row.createdAt)}</span><small>{row.status.toLowerCase()}</small><time>{row.questions?.filter((q) => q.status === "SOLVED").length ?? 0}/{row.questions?.length ?? 0} · {minutes(row.durationSec ?? 0)}</time></Link></li>)}</ul>
          )}
        </div>
      </SignedIn>
    </App>
  );
}

function Profile({ data }: { data: StressAnalytics }) {
  if (data.sessions === 0) return <p className="app-muted">No finished stress sessions yet. After one, the averages and a trend appear here. {data.window}.</p>;
  const history = [...data.history].reverse();
  return (
    <>
      <p className="app-muted">{data.window}. Averages count only sessions where the measure had evidence.</p>
      <div className="stress-cards">{(Object.keys(LABEL) as Array<keyof typeof LABEL>).map((key) => {
        const mean = data.averages[key];
        return <ScoreCard key={key} name={LABEL[key]} hint={`${mean.sessions} session${mean.sessions === 1 ? "" : "s"} with evidence`} score={{ score: mean.mean, numerator: mean.sessions, denominator: data.sessions, definition: `Average over sessions with evidence (${data.policyVersion})` }} />;
      })}</div>
      <div className="stress-trend" role="img" aria-label="Pressure score by session, oldest to newest">
        {history.map((h) => <span key={h.interviewId} title={`${day(h.createdAt)}: pressure ${h.pressureScore ?? "no evidence"}`}><i style={{ height: `${h.pressureScore ?? 0}%` }} data-empty={h.pressureScore === null || undefined} /></span>)}
      </div>
      <p className="app-muted">Bars show each session's Pressure score; a faint bar means that session had no evidence.</p>
    </>
  );
}
