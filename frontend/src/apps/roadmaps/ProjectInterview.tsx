import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../api.ts";
import { Button } from "../../ui";
import { ANSWER_MAX, getInterview, pollInterview, sendAnswers, startInterview, type Interview } from "../../services/roadmaps.ts";
import { verdict } from "./logic.ts";

const POLL_MS = 3000;

/** A written interview about a reviewed repository. The questions come from the student's own code; marks are feedback only. */
export function ProjectInterview({ submissionId }: { submissionId: string }) {
  const [state, setState] = useState<{ available: boolean; interview: Interview | null } | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const load = () => getInterview(submissionId).then((d) => { if (alive.current) setState({ available: d.available, interview: d.interview }); }).catch(() => undefined);
  useEffect(() => { setState(null); setDraft({}); setProblem(""); void load(); }, [submissionId]);

  const current = state?.interview ?? null;
  const waiting = current?.status === "preparing" || current?.status === "scoring";
  useEffect(() => {
    if (!current || !waiting) return;
    const timer = setInterval(() => { pollInterview(current.id).then((i) => { if (alive.current && i.status !== current.status) void load(); }).catch(() => undefined); }, POLL_MS);
    return () => clearInterval(timer);
  }, [current?.id, current?.status]);

  async function run(work: () => Promise<unknown>) {
    setProblem(""); setBusy(true);
    try { await work(); await load(); }
    catch (error) { setProblem(error instanceof ApiError ? error.message : "Something went wrong. Try again."); }
    finally { if (alive.current) setBusy(false); }
  }

  if (!state || !state.available) return null;
  const startable = !current || current.status === "done" || current.status === "failed";
  return (
    <div className="rm-interview">
      <h4>Project interview</h4>
      {problem && <p className="app-alert" role="alert">{problem}</p>}
      {startable && (
        <>
          <p className="app-muted">Answer five questions about your own code in writing, to check you understand what you built. Marks are feedback only.</p>
          {current?.status === "failed" && <p className="app-alert" role="alert">{current.error}</p>}
          <Button disabled={busy} onClick={() => void run(() => startInterview(submissionId))}>{current ? "Start another interview" : "Start the interview"}</Button>
        </>
      )}
      {waiting && <p role="status" className="rm-reviewing"><span className="rm-spin" aria-hidden="true" /> {current!.status === "preparing" ? "Reading your code and writing questions…" : "Marking your answers…"}</p>}
      {current?.status === "asking" && current.questions && (
        <form onSubmit={(e) => { e.preventDefault(); void run(() => sendAnswers(current.id, current.questions!.map((q) => ({ id: q.id, text: draft[q.id] ?? "" })))); }}>
          {current.questions.map((q, i) => (
            <label key={q.id} className="rm-field">
              <span><strong>{i + 1}.</strong> {q.prompt} {q.file && <code>{q.file}</code>}</span>
              <textarea rows={4} maxLength={ANSWER_MAX} value={draft[q.id] ?? ""} onChange={(e) => setDraft({ ...draft, [q.id]: e.target.value })} placeholder="Write your answer in your own words" />
              <span className="app-muted">{(draft[q.id] ?? "").length}/{ANSWER_MAX}</span>
            </label>))}
          <Button variant="primary" type="submit" disabled={busy}>Send answers</Button>
          <p className="app-muted">Unanswered questions score 0. You cannot change answers after sending.</p>
        </form>
      )}
      {current?.status === "done" && current.answers && (
        <div className="rm-result-card" aria-live="polite">
          <div className="rm-score"><strong>{current.total}</strong><span>/100</span> <span className="app-muted">{verdict(current.total ?? 0)}</span></div>
          {current.summary && <p>{current.summary}</p>}
          <ul className="rm-criteria">{current.answers.map((a, i) => (
            <li key={a.id}>
              <div className="rm-crit-head"><span>{i + 1}. {current.questions?.find((q) => q.id === a.id)?.prompt}</span><span>{a.score}/10</span></div>
              <div className="rm-bar" role="img" aria-label={`${a.score} of 10`}><i style={{ width: `${a.score * 10}%` }} /></div>
              <p className="app-muted">Your answer: {a.text || "(none)"}</p>
              <p>{a.feedback}</p>
            </li>))}</ul>
        </div>
      )}
    </div>
  );
}
