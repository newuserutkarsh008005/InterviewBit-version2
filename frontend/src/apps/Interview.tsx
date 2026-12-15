import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { getInterview, interviewAction, interviewSubmissions, interviewSubmit, listCompanies, getStressConfig, type Interview, type InterviewItem, type InterviewMode, type Outcome } from "../services/learning.ts";
import { Button, EmptyState, Loading, SegmentedControl } from "../ui";
import { useShell } from "./context.ts";
import { clock, currentIndex, remainingNow, usedShare } from "./interviewClock.ts";
import { beginInterview, day, forget, isOpen, useHistory, useResource, useViewState } from "./data.ts";
import { App, Difficulty, listKeys, SignedIn, SignedInUnless, verdictLabel } from "./parts.tsx";
import { ProblemPane, inputHintOf, Workspace } from "./ProblemPane.tsx";
import { Report } from "./Report.tsx";
import { Workbench, type Runner } from "./Workbench.tsx";

export default function InterviewApp() {
  const { id } = useParams();
  return id ? <Room key={id} id={id} /> : <Home />;
}

const NOTES = [
  "Up to three problems, chosen by the server around your rating.",
  "Moving on is permanent: you cannot return to an earlier problem.",
  "The server keeps the clock. Pausing stops it; closing the window does not.",
  "Python, JavaScript, C++, Java and C can be graded.",
];

function Home() {
  const navigate = useNavigate();
  const history = useHistory();
  const companies = useResource("companies", listCompanies, 10 * 60_000);
  const [form, setForm] = useViewState("interview-form", { mode: "ADAPTIVE" as InterviewMode, minutes: "60", company: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const open = history.data?.items.find(isOpen);
  const noCompanies = companies.data !== undefined && companies.data.length === 0;
  const start = async () => {
    setBusy(true); setError("");
    try {
      const id = await beginInterview({ mode: form.mode, durationSec: Number(form.minutes) * 60, ...(form.mode === "COMPANY" && { companySlug: form.company }) });
      navigate(`/interviews/${id}`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const rows = history.data?.items.filter((r) => r.mode !== "STRESS") ?? [];
  return (
    <App name="interview" title="Interview" meta="A timed session with up to three problems, graded by the server.">
      <SignedIn what="Interview sessions">
        <div className="lab">
          {open && <p className="app-notice">You have an open {open.mode.toLowerCase()} session. <Link to={`/interviews/${open.id}`}>Resume it</Link> before starting another.</p>}
          <fieldset className="prac-form">
            <legend>New interview</legend>
            <SegmentedControl label="Mode" value={form.mode} onChange={(mode) => setForm({ ...form, mode: mode as InterviewMode })} options={[{ value: "ADAPTIVE", label: "Adaptive" }, { value: "COMPANY", label: "Company" }]} />
            <SegmentedControl label="Length" value={form.minutes} onChange={(minutes) => setForm({ ...form, minutes })} options={[{ value: "30", label: "30 min" }, { value: "45", label: "45 min" }, { value: "60", label: "60 min" }, { value: "90", label: "90 min" }]} />
            {form.mode === "COMPANY" && (noCompanies
              ? <p className="app-muted">No company-tagged questions exist yet, so company interviews are unavailable.</p>
              : <label className="app-select">Company<select value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })}><option value="">Choose…</option>{companies.data?.map((c) => <option key={c.slug} value={c.slug}>{c.slug} ({c.questionCount})</option>)}</select></label>)}
            <Button variant="primary" disabled={busy || (form.mode === "COMPANY" && !form.company)} onClick={() => void start()}>{busy ? "Creating…" : "Create interview"}</Button>
          </fieldset>
          {error && <p className="app-alert" role="alert">{error}</p>}
          <ul className="app-bullets">{NOTES.map((n) => <li key={n}>{n}</li>)}</ul>
          <p className="app-muted">For pressure-focused sessions, use <Link to="/stress">Stress Lab</Link>. For unrated practice, use <Link to="/adaptive">Adaptive Practice</Link>.</p>
          <h2>Previous interviews</h2>
          {rows.length === 0 ? <p className="app-muted">{history.loading ? "Loading…" : history.error ?? "None yet."}</p> : (
            <ul className="app-rows" onKeyDown={listKeys}>{rows.map((row) => <li key={row.id}><Link to={`/interviews/${row.id}`}><span>{row.mode.toLowerCase()} · {day(row.createdAt)}</span><small>{row.status.toLowerCase()}</small><time>{row.questions?.filter((q) => q.status === "SOLVED").length ?? 0}/{row.questions?.length ?? 0} solved</time></Link></li>)}</ul>
          )}
        </div>
      </SignedIn>
    </App>
  );
}

type Confirm = "next" | "complete" | "abandon" | null;
const CONFIRM_TEXT: Record<Exclude<Confirm, null>, string> = {
  next: "Move to the next problem? You will not be able to come back to this one.",
  complete: "Finish the interview now? Unattempted problems count as skipped.",
  abandon: "Abandon this interview? No report is produced for an abandoned interview.",
};

/** One interview, whatever state it is in: waiting to start, running, paused, or finished. */
export function Room({ id }: { id: string }) {
  const { user } = useShell();
  const [state, setState] = useState<{ interview?: Interview; error?: string; at: number }>({ at: 0 });
  const [now, setNow] = useState(() => Date.now());
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [acting, setActing] = useState("");
  const [problem, setProblem] = useState("");
  const [view, setView] = useViewState<{ position: number }>(`room:${id}`, { position: 0 });
  const reloading = useRef(false);

  const apply = (interview: Interview) => setState({ interview, at: Date.now() });
  const load = async () => {
    if (reloading.current) return;
    reloading.current = true;
    try { apply(await getInterview(id)); } catch (e) { setState((s) => ({ ...s, error: (e as Error).message })); } finally { reloading.current = false; }
  };
  useEffect(() => { if (user) void load(); }, [id, user?.id]);

  const interview = state.interview;
  const running = interview?.status === "ACTIVE";
  // keep the local clock honest: tick every second, and resynchronise from the server regularly and when the tab returns
  useEffect(() => {
    if (!running) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    const sync = window.setInterval(() => void load(), 20_000);
    const visible = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", visible);
    return () => { window.clearInterval(tick); window.clearInterval(sync); document.removeEventListener("visibilitychange", visible); };
  }, [running, id]);
  const remaining = interview ? remainingNow(interview.remainingSec, interview.durationSec, interview.status, state.at, now) : null;
  useEffect(() => { if (running && remaining === 0) void load(); }, [running, remaining === 0]);

  const act = async (action: Parameters<typeof interviewAction>[1]) => {
    setActing(action); setProblem(""); setConfirm(null);
    try { apply(await interviewAction(id, action)); forget("history:"); forget("reports"); setView({ position: 0 }); }
    catch (e) { setProblem((e as Error).message); await load(); }
    finally { setActing(""); }
  };

  const stress = interview?.mode === "STRESS";
  const finished = interview && (interview.status === "COMPLETED" || interview.status === "EXPIRED");
  const items = interview?.questions ?? [];
  const at = interview ? currentIndex(items) : -1;
  const shown = items.find((q) => q.position === view.position) ?? items[at] ?? items[0];
  const isCurrent = !!shown && items[at]?.id === shown.id;
  const back = stress ? "/stress" : "/interview";

  return (
    <App name="interview" title={interview ? `${interview.mode.charAt(0)}${interview.mode.slice(1).toLowerCase()} ${interview.companySlug ? `· ${interview.companySlug} ` : ""}interview` : "Interview"}
      meta={interview ? `${interview.status.toLowerCase()} · ${day(interview.createdAt)}` : undefined} actions={<Link className="os-button" data-variant="quiet" to={back}>{stress ? "Stress Lab" : "All interviews"}</Link>}>
      <SignedInUnless keep={!!interview} what="This interview">
        {!interview ? (state.error ? <EmptyState tone="error" icon="alert" title="Could not open this interview" description={state.error} action={<Button onClick={() => void load()}>Try again</Button>} /> : <Loading label="Loading interview" />) : (
          <div className="room" data-mode={interview.mode.toLowerCase()} data-status={interview.status.toLowerCase()}>
            {!finished && <div className="room-bar">
              <div className="room-clock" role="timer" aria-label="Time remaining">
                <strong>{clock(remaining)}</strong>
                <small>{interview.status === "CREATED" ? "not started" : interview.status === "PAUSED" ? "paused" : running ? "server time, synced" : "ended"}</small>
                {(running || interview.status === "PAUSED") && stress && (
                  <div className="room-meter" aria-hidden="true"><span style={{ width: `${usedShare(remaining, interview.durationSec) * 100}%` }} /><i style={{ left: "66.7%" }} /><i style={{ left: "80%" }} /></div>
                )}
              </div>
              <ol className="room-rail" aria-label="Problems" onKeyDown={listKeys}>{items.map((q, i) => (
                <li key={q.id}><button type="button" aria-current={shown?.id === q.id ? "true" : undefined} data-state={q.status.toLowerCase()} disabled={q.status === "PENDING"} onClick={() => setView({ position: q.position })} title={q.question?.title ?? "Not reached yet"}>{i + 1}</button></li>
              ))}</ol>
              <div className="room-actions">
                {interview.status === "CREATED" && <Button variant="primary" disabled={!!acting} onClick={() => void act("start")}>{acting === "start" ? "Starting…" : "Start"}</Button>}
                {running && <Button disabled={!!acting} onClick={() => void act("pause")}>Pause</Button>}
                {interview.status === "PAUSED" && <Button variant="primary" disabled={!!acting} onClick={() => void act("resume")}>Resume</Button>}
                {running && at < items.length - 1 && <Button disabled={!!acting} onClick={() => setConfirm("next")}>Next problem</Button>}
                {(running || interview.status === "PAUSED") && <Button disabled={!!acting} onClick={() => setConfirm("complete")}>Finish</Button>}
                {(interview.status === "CREATED" || running || interview.status === "PAUSED") && <Button variant="danger" disabled={!!acting} onClick={() => setConfirm("abandon")}>Abandon</Button>}
              </div>
            </div>}
            {confirm && (
              <div className="room-confirm" role="alertdialog" aria-label="Confirm">
                <p>{CONFIRM_TEXT[confirm]}</p>
                <Button variant={confirm === "abandon" ? "danger" : "primary"} onClick={() => void act(confirm)}>Yes, {confirm === "next" ? "next problem" : confirm === "complete" ? "finish" : "abandon"}</Button>
                <Button variant="quiet" onClick={() => setConfirm(null)}>Cancel</Button>
              </div>
            )}
            {problem && <p className="app-alert" role="alert">{problem}</p>}
            {interview.status === "EXPIRED" && <p className="app-notice" role="status">Time ran out. The interview was ended by the server.</p>}
            {interview.status === "CREATED" && <section className="room-wait"><h2>Ready when you are</h2><ul className="app-bullets">{NOTES.map((n) => <li key={n}>{n}</li>)}</ul>{stress && <StressBrief />}<p className="app-muted">The clock starts when you press Start. Problems stay hidden until then.</p></section>}
            {interview.status === "ABANDONED" && <p className="app-notice">This interview was abandoned. It has no report.</p>}
            {finished && <Report interviewId={id} mode={interview.mode} />}
            {(running || interview.status === "PAUSED") && shown && shown.question && <Problem key={shown.id} interview={interview} item={shown} current={isCurrent} paused={interview.status === "PAUSED"} onDone={() => void load()} />}
          </div>
        )}
      </SignedInUnless>
    </App>
  );
}

function StressBrief() {
  const config = useResource("stress-config", getStressConfig, 10 * 60_000);
  if (!config.data) return null;
  return <><h3>How you will be measured</h3><ul className="app-bullets">{config.data.metrics.map((m) => <li key={m.key}>{m.definition}</li>)}</ul></>;
}

function Problem({ interview, item, current, paused, onDone }: { interview: Interview; item: InterviewItem; current: boolean; paused: boolean; onDone: () => void }) {
  const q = item.question!;
  const runner: Runner = {
    tests: ({ language, sourceCode, key }) => interviewSubmit(item.id, { language, sourceCode, kind: "RUN", idempotencyKey: key }) as Promise<Outcome>,
    submit: ({ language, sourceCode, key }) => interviewSubmit(item.id, { language, sourceCode, kind: "SUBMIT", idempotencyKey: key }) as Promise<Outcome>,
  };
  return (
    <Workspace problem={<>
      <p className="app-muted"><Difficulty level={q.difficulty} /> {q.topic?.name} · attempts {item.attempts}{item.finalVerdict ? ` · ${verdictLabel(item.finalVerdict)}` : ""}</p>
      <ProblemPane question={q} />
    </>}>
      <Workbench key={item.id} draftId={`interview:${interview.id}:${item.id}`} draftLabel={q.title} title={q.title} starterCode={q.starterCode} inputHint={inputHintOf(q)} runner={runner} judgedOnly
        readOnlyReason={!current ? "This problem is finished. You can read it, but not change it." : paused ? "Paused. Resume to keep working; the clock is stopped." : undefined}
        locked={undefined} signedInWhat="Interview grading" onDone={() => onDone()}
        history={{ key: item.id, load: async () => (await interviewSubmissions(item.id)).items }} />
    </Workspace>
  );
}

