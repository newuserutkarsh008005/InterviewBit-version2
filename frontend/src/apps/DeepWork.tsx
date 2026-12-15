import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { ApiError } from "../api.ts";
import { endFocusSession, getFocusAnalytics, listFocusSessions, startFocusSession } from "../services/intelligence.ts";
import { newKey, type Outcome } from "../services/learning.ts";
import { toQuestion } from "./normalize.ts";
import { api } from "../api.ts";
import { Button } from "../ui";
import { useShell } from "./context.ts";
import { useQuestions, useResource, useViewState } from "./data.ts";
import { App, Difficulty } from "./parts.tsx";
import { Workspace, ProblemPane, inputHintOf } from "./ProblemPane.tsx";
import { makeRunner } from "./runner.ts";
import { Workbench } from "./Workbench.tsx";
import { begin, clockText, elapsedSec, finish, load, note, overran, progress, push, remainingSec, save, totals, type FocusRecord, type FocusStore } from "./focus/store.ts";

const PRESETS = [15, 25, 45, 60, 90];
const id = () => newKey();
const minutes = (sec: number) => (sec < 90 ? `${sec} s` : `${Math.round(sec / 60)} min`);

export default function DeepWork() {
  const { slug: seed } = useParams();
  const { owner, user, notify } = useShell();
  const [store, setStore] = useState<FocusStore>(() => load(owner));
  const [ended, setEnded] = useViewState<FocusRecord | null>("deepwork-ended", null);
  const [where, setWhere] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const storeRef = useRef(store); storeRef.current = store;
  const commit = (next: FocusStore) => { setStore(next); if (!save(owner, next)) setError("This browser's storage is full, so this session is not saved here."); };

  // a server session that ended elsewhere must not stay active here
  useEffect(() => {
    const active = storeRef.current.active;
    if (!active?.serverId || !user) return;
    listFocusSessions(50).then((page) => {
      const row = page.items.find((s) => s.id === active.serverId);
      if (row && row.status !== "ACTIVE") commit(push(storeRef.current, finish(active, row.status === "COMPLETED" ? "completed" : "abandoned", active.startedAt + row.elapsedSec * 1000)));
    }, () => {});
  }, [user?.id]);

  async function start(input: { label: string; questionSlug: string | null; plannedSec: number }) {
    setBusy(true); setError(""); setEnded(null); setWhere("");
    let serverId: string | null = null, startedAt = Date.now(), fallback = "";
    let record = { ...input, id: id() };
    if (user) {
      try { const s = await startFocusSession({ plannedSec: input.plannedSec, ...(input.label && { label: input.label }), ...(input.questionSlug && { questionSlug: input.questionSlug }) }); serverId = s.id; startedAt = Date.now() - s.elapsedSec * 1000; }
      catch (e) {
        if (e instanceof ApiError && e.code === "FOCUS_SESSION_ACTIVE") {
          const open = (await listFocusSessions(50).catch(() => null))?.items.find((s) => s.status === "ACTIVE");
          if (open) { serverId = open.id; startedAt = Date.now() - open.elapsedSec * 1000; record = { id: id(), label: open.label ?? "", questionSlug: open.questionSlug, plannedSec: open.plannedSec }; fallback = "You already had a running session on your account, so it was resumed."; }
          else fallback = "Saved on this device only: the server reports a running session it would not list.";
        } else fallback = `Saved on this device only: ${(e as Error).message}`;
      }
    } else fallback = "Saved on this device only. Sign in to keep a copy on your account too.";
    setWhere(fallback);
    commit({ ...storeRef.current, active: begin({ ...record, serverId, startedAt }) });
    setBusy(false);
  }

  async function end(status: "completed" | "abandoned") {
    const active = storeRef.current.active; if (!active) return;
    const done = finish(active, status);
    commit(push(storeRef.current, done)); setEnded(done);
    const mins = Math.max(1, Math.round(elapsedSec(done) / 60));
    notify(status === "completed"
      ? { category: "focus", level: "success", title: "Focus session complete", body: `${done.label || "Free coding"}: ${mins} min focused, ${done.activity.runs + done.activity.tests} runs, ${done.activity.submits} submissions.`, appId: "focus", path: "/focus" }
      : { category: "focus", level: "info", title: "Focus session discarded", body: `${done.label || "Free coding"} ended after ${mins} min and was not counted.`, appId: "focus", path: "/focus" });
    if (active.serverId) { try { await endFocusSession(active.serverId, status === "completed" ? "complete" : "abandon"); } catch (e) { setWhere(`The session ended here, but the server could not record it: ${(e as Error).message}`); } }
  }
  const tally = (kind: "run" | "tests" | "submit", outcome: Outcome) => {
    const active = storeRef.current.active; if (!active) return;
    commit({ ...storeRef.current, active: note(active, kind, String(outcome.verdict ?? outcome.status ?? "").toUpperCase() === "ACCEPTED") });
  };

  return (
    <App name="deepwork" title="Deep Work" meta="A quiet place to work on one thing with a timer. Your draft is saved as you type.">
      {error && <p className="app-alert" role="alert">{error}</p>}
      {store.active
        ? <Session key={store.active.id} record={store.active} where={where} onEnd={end} onTally={tally} />
        : ended ? <Summary record={ended} where={where} onAgain={() => setEnded(null)} />
          : <Setup seed={seed} busy={busy} onStart={start} store={store} />}
    </App>
  );
}

function Setup({ seed, busy, onStart, store }: { seed?: string; busy: boolean; onStart: (i: { label: string; questionSlug: string | null; plannedSec: number }) => void; store: FocusStore }) {
  const { user } = useShell();
  const questions = useQuestions();
  const [task, setTask] = useViewState<"problem" | "free">("deepwork-task", seed ? "problem" : "free");
  const [slug, setSlug] = useViewState("deepwork-slug", seed ?? "");
  const [search, setSearch] = useState("");
  const [mins, setMins] = useViewState("deepwork-mins", 25);
  const [label, setLabel] = useState("");
  const chosen = seed && seed !== slug ? seed : slug;
  useEffect(() => { if (seed) { setTask("problem"); setSlug(seed); } }, [seed]);
  const list = useMemo(() => (questions.data ?? []).filter((q) => !search.trim() || q.title.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 8), [questions.data, search]);
  const picked = questions.data?.find((q) => q.slug === chosen);
  const valid = mins >= 1 && mins <= 240 && (task === "free" || !!chosen);
  const account = useResource(user ? "focus-analytics" : null, () => getFocusAnalytics(30), 60_000);
  const local = totals(store.history, 30);
  return (
    <div className="dw-setup">
      <form onSubmit={(e) => { e.preventDefault(); if (valid) onStart({ label: label.trim() || (task === "problem" ? picked?.title ?? "" : ""), questionSlug: task === "problem" ? chosen : null, plannedSec: Math.round(mins * 60) }); }}>
        <fieldset><legend>Task</legend>
          <div className="os-row" role="radiogroup" aria-label="Task type">
            <label><input type="radio" name="task" checked={task === "problem"} onChange={() => setTask("problem")} /> A problem</label>
            <label><input type="radio" name="task" checked={task === "free"} onChange={() => setTask("free")} /> Free coding</label>
          </div>
          {task === "problem" && (
            <div className="dw-pick">
              <label className="viz-field">Find a problem<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by title" autoComplete="off" /></label>
              {questions.error && !questions.data ? <p className="app-alert" role="alert">Could not load problems: {questions.error}</p> : (
                <ul className="app-list" aria-label="Problems">{list.map((q) => <li key={q.slug}><button type="button" aria-pressed={q.slug === chosen} onClick={() => setSlug(q.slug)}><span>{q.title}</span><Difficulty level={q.difficulty} /></button></li>)}
                  {list.length === 0 && <li className="app-muted">{questions.data ? "No problem matches." : "Loading problems…"}</li>}</ul>
              )}
              {chosen && <p className="app-muted">Selected: <strong>{picked?.title ?? chosen}</strong></p>}
            </div>
          )}
          <label className="viz-field">What will you do? <small>(optional)</small><input value={label} maxLength={100} onChange={(e) => setLabel(e.target.value)} placeholder={task === "problem" ? "Defaults to the problem title" : "For example: practise two pointers"} /></label>
        </fieldset>
        <fieldset><legend>Length</legend>
          <div className="os-row">{PRESETS.map((m) => <Button key={m} type="button" variant={m === mins ? "primary" : "default"} aria-pressed={m === mins} onClick={() => setMins(m)}>{m} min</Button>)}
            <label className="viz-field dw-custom">Custom<input type="number" min={1} max={240} value={mins} onChange={(e) => setMins(Number(e.target.value))} aria-invalid={!valid} /></label></div>
          {(mins < 1 || mins > 240 || !Number.isFinite(mins)) && <p className="app-alert" role="alert">Choose 1 to 240 minutes.</p>}
        </fieldset>
        <Button type="submit" variant="primary" disabled={!valid || busy}>{busy ? "Starting…" : "Start focus session"}</Button>
      </form>
      <section aria-labelledby="dw-stats"><h2 id="dw-stats">Your focus, last 30 days</h2>
        <dl className="ana-figures">
          <div><dt>Completed</dt><dd>{(account.data ?? local).completed}</dd></div>
          <div><dt>Focused time</dt><dd>{minutes((account.data?.focusedSec ?? local.focusedSec))}</dd></div>
          <div><dt>Average session</dt><dd>{(account.data?.averageSessionSec ?? local.averageSec) === null ? "None yet" : minutes((account.data?.averageSessionSec ?? local.averageSec)!)}</dd></div>
          <div><dt>Completion rate</dt><dd>{(account.data?.completionRate ?? local.completionRate) === null ? "None yet" : `${Math.round((account.data?.completionRate ?? local.completionRate)! * 100)}%`}</dd></div>
        </dl>
        <p className="app-muted">{account.data ? "From your account, across devices." : user ? "Your account's focus totals are unavailable, so these figures come from sessions started in this browser." : "From sessions started in this browser. Sign in to keep them on your account."}</p>
        {store.history.length > 0 && <ul className="app-rows" aria-label="Recent sessions">{store.history.slice(0, 6).map((h) => <li key={h.id}><div><span>{h.label || "Free coding"}</span><small>{h.status} · {minutes(elapsedSec(h))} of {minutes(h.plannedSec)} · {new Date(h.startedAt).toLocaleDateString()}</small></div></li>)}</ul>}
      </section>
    </div>
  );
}

function Countdown({ record, onZero }: { record: FocusRecord; onZero: () => void }) {
  const [now, setNow] = useState(Date.now());
  const fired = useRef(false);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = remainingSec(record, now);
  useEffect(() => { if (left === 0 && !fired.current && !overran(record, now)) { fired.current = true; onZero(); } }, [left]);
  return (
    <div className="dw-clock" role="timer" aria-label="Time remaining">
      <strong>{clockText(left)}</strong>
      <span className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress(record, now) * 100)} aria-label="Session progress"><i style={{ width: `${progress(record, now) * 100}%` }} /></span>
      <small>{minutes(elapsedSec(record, now))} of {minutes(record.plannedSec)}</small>
    </div>
  );
}

function Session({ record, where, onEnd, onTally }: { record: FocusRecord; where: string; onEnd: (s: "completed" | "abandoned") => void; onTally: (k: "run" | "tests" | "submit", o: Outcome) => void }) {
  const slug = record.questionSlug;
  const problem = useResource(slug ? `question:${slug}` : null, async () => toQuestion(await api(`/questions/${slug}`)), 5 * 60_000);
  const question = problem.data;
  const [confirm, setConfirm] = useState<"finish" | "abandon" | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  useEffect(() => { const f = () => setFull(!!document.fullscreenElement); document.addEventListener("fullscreenchange", f); return () => document.removeEventListener("fullscreenchange", f); }, []);
  const runner = useMemo(() => makeRunner(slug ?? undefined), [slug]);
  const late = overran(record);
  const toggleFull = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void root.current?.requestFullscreen?.().catch(() => {}); };
  const a = record.activity;
  return (
    <div ref={root} className="dw-session" data-full={full || undefined}>
      <header className="dw-bar">
        <div className="dw-task"><small>Focusing on</small><strong>{record.label || question?.title || "Free coding"}</strong></div>
        <Countdown record={record} onZero={() => onEnd("completed")} />
        <div className="dw-actions">
          {confirm ? (
            <span className="os-row" role="group" aria-label="Confirm"><span>{confirm === "finish" ? "Finish now and keep the time?" : "Discard this session?"}</span>
              <Button variant="primary" onClick={() => onEnd(confirm === "finish" ? "completed" : "abandoned")}>{confirm === "finish" ? "Yes, finish" : "Yes, discard"}</Button><Button variant="quiet" onClick={() => setConfirm(null)}>Keep going</Button></span>
          ) : <>
            <Button onClick={() => setConfirm("finish")}>Finish</Button><Button variant="quiet" onClick={() => setConfirm("abandon")}>Discard</Button>
            {document.fullscreenEnabled && <Button variant="quiet" onClick={toggleFull} aria-pressed={full}>{full ? "Exit full screen" : "Full screen"}</Button>}
          </>}
        </div>
      </header>
      {late && <p className="app-notice" role="status">This session ran past its planned time while the page was closed. Finish to record it, or discard it.</p>}
      <p className="app-muted dw-line">{a.runs + a.tests} run{a.runs + a.tests === 1 ? "" : "s"} · {a.submits} submission{a.submits === 1 ? "" : "s"} ({a.accepted} accepted) this session{where ? ` · ${where}` : ""}</p>
      <div className="dw-work">
        {slug && problem.error && !question ? <p className="app-alert" role="alert">Could not load the problem: {problem.error} <Button onClick={problem.reload}>Try again</Button></p> : (
          <Workspace problem={slug ? (!question ? <p className="app-muted">Loading problem…</p> : <ProblemPane question={question} />) : null}>
            <Workbench draftId={slug ? (question ? `practice:${slug}` : undefined) : "scratch"} draftLabel={slug ? question?.title ?? "" : "Scratchpad"} title={question?.title ?? "Scratchpad"}
              starterCode={question?.starterCode} inputHint={inputHintOf(question)} runner={runner} onDone={onTally} />
          </Workspace>
        )}
      </div>
    </div>
  );
}

function Summary({ record, where, onAgain }: { record: FocusRecord; where: string; onAgain: () => void }) {
  const spent = elapsedSec(record);
  const a = record.activity;
  const full = spent >= record.plannedSec - 5;
  return (
    <section className="dw-summary" aria-labelledby="dw-done">
      <h2 id="dw-done">{record.status === "completed" ? (full ? "Session complete" : "Session finished early") : "Session discarded"}</h2>
      <p>{record.label || "Free coding"}</p>
      <dl className="ana-figures">
        <div><dt>Focused</dt><dd>{minutes(spent)}<small> of {minutes(record.plannedSec)} planned</small></dd></div>
        <div><dt>Runs</dt><dd>{a.runs + a.tests}</dd></div>
        <div><dt>Submissions</dt><dd>{a.submits}<small> {a.accepted} accepted</small></dd></div>
      </dl>
      <p className="app-muted">{record.status === "abandoned" ? "A discarded session does not count toward your focus time. " : ""}Runs and submissions are counted in this browser while the session was open. {where}</p>
      <div className="os-row"><Button variant="primary" onClick={onAgain}>Start another</Button></div>
    </section>
  );
}
