import { useCallback, useEffect, useRef, useState } from "react";
import { Button, EmptyState, Loading } from "../../ui";
import { getResult, getSession, nextSection, saveAnswer, submitTest, type Answer, type Result, type Session } from "../../services/modes.ts";
import { minutes } from "../data.ts";
import { announceTime, answerText, clock, paletteState, toSend } from "./logic.ts";
import { Question } from "./Question.tsx";

/** A running test. The server owns the time: the countdown only displays it, and reaching zero asks the server what happens next. */
export function TestRun({ id, onFinished }: { id: string; onFinished: () => void }) {
  const [session, setSession] = useState<Session | null>(null);
  const [at, setAt] = useState(0);
  const [left, setLeft] = useState(0);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const deadline = useRef(0);
  // saves go out one after another, so an older answer can never overwrite a newer one
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(new Map<string, { response: Answer | null; marked: boolean }>());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const show = useCallback((next: Session) => {
    if (next.status === "COMPLETED") return onFinished();
    deadline.current = Date.now() + next.secondsLeft * 1000;
    setLeft(next.secondsLeft); setConfirming(false);
    setSession((old) => { if (old?.section !== next.section) setAt(0); return next; });
  }, [onFinished]);
  const load = useCallback(() => getSession(id).then(show, (e: Error) => setError(e.message)), [id, show]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    for (const [itemId, body] of waiting.current) {
      waiting.current.delete(itemId);
      queue.current = queue.current.then(() => saveAnswer(id, itemId, body)).then(() => setError(""), (e: Error) => {
        setError(`An answer was not saved: ${e.message}`);
        // still the newest unless something was typed since
        if (!waiting.current.has(itemId)) waiting.current.set(itemId, body);
      });
    }
    return queue.current;
  }, [id]);

  useEffect(() => { void load(); return () => { void flush(); }; }, [load, flush]);
  useEffect(() => {
    const tick = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000));
      setLeft(seconds);
      if (seconds === 0 && deadline.current) { deadline.current = 0; void flush().then(load); }
    }, 500);
    return () => clearInterval(tick);
  }, [load, flush]);

  if (!session) return error ? <EmptyState tone="error" icon="alert" title="Could not open the test" description={error} action={<Button onClick={() => void load()}>Try again</Button>} /> : <Loading label="Opening your test" />;
  const item = session.items[at];
  const last = session.section >= session.sections.length - 1;
  const change = (patch: { response?: Answer | null; marked?: boolean }) => {
    if (!item) return;
    const next = { ...item, ...patch };
    setSession({ ...session, items: session.items.map((i) => (i.id === item.id ? next : i)) });
    waiting.current.set(item.id, { response: toSend(next.response), marked: next.marked });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 500);
  };
  const leave = async () => {
    try { await flush(); show(last ? await submitTest(id) : await nextSection(id, session.section)); }
    catch (e) { setError((e as Error).message); }
  };

  return (
    <div className="modes-test">
      <header className="modes-row modes-testbar">
        <div><strong>{session.title}</strong><p className="app-muted">Section {session.section + 1} of {session.sections.length}: {session.sections[session.section]!.name}</p></div>
        <span className="modes-clock" data-low={left <= 60 || undefined} aria-hidden="true">{clock(left)}</span>
        <span className="os-sr-only" role="status">{announceTime(left)}</span>
      </header>
      {error && <p className="app-alert" role="alert">{error}</p>}
      <nav className="modes-palette" aria-label="Questions in this section">
        {session.items.map((q, i) => <button key={q.id} type="button" data-state={paletteState(q)} aria-current={i === at ? "step" : undefined} aria-label={`Question ${i + 1}, ${paletteState(q)}`} onClick={() => setAt(i)}>{i + 1}</button>)}
      </nav>
      {item && (
        <section className="modes-card" aria-label={`Question ${at + 1}`}>
          <p className="app-muted">Question {at + 1} · {item.marks} mark{item.marks === 1 ? "" : "s"}{item.penalty ? ` · −${item.penalty} if wrong` : ""}</p>
          <Question key={item.id} id={item.id} type={item.type} prompt={item.prompt} passage={item.passage} options={item.options} value={item.response} onChange={(response) => change({ response })} />
          <div className="modes-row">
            <Button disabled={at === 0} onClick={() => setAt(at - 1)}>Previous</Button>
            <Button disabled={at >= session.items.length - 1} onClick={() => setAt(at + 1)}>Next</Button>
            <Button variant="quiet" onClick={() => change({ marked: !item.marked })}>{item.marked ? "Unmark" : "Mark for review"}</Button>
            <Button variant="quiet" onClick={() => change({ response: null })}>Clear answer</Button>
          </div>
        </section>
      )}
      <footer className="modes-row">
        {!confirming ? <Button variant="primary" onClick={() => setConfirming(true)}>{last ? "Submit test" : "Finish section"}</Button> : (
          <>
            <span role="alert">{session.items.filter((q) => toSend(q.response) === null).length} unanswered. {last ? "Submit now?" : "You cannot come back to this section."}</span>
            <Button variant="primary" onClick={() => void leave()}>{last ? "Yes, submit" : "Yes, next section"}</Button>
            <Button onClick={() => setConfirming(false)}>Keep working</Button>
          </>
        )}
      </footer>
    </div>
  );
}

export function TestResult({ id }: { id: string }) {
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => { setError(""); getResult(id).then(setResult, (e: Error) => setError(e.message)); }, [id]);
  useEffect(load, [load]);
  if (!result) return error ? <EmptyState tone="error" icon="alert" title="Could not load the result" description={error} action={<Button onClick={load}>Try again</Button>} /> : <Loading label="Loading your result" />;
  return (
    <>
      <section className="modes-card" aria-label="Score">
        <h2>{result.title}</h2>
        <p className="modes-score">{result.score} <span className="app-muted">of {result.maxScore}</span></p>
        <p className="app-muted">{result.correct} correct · {result.wrong} wrong · {result.skipped} skipped · {minutes(result.timeSpentSec)}</p>
        <table className="modes-table">
          <thead><tr><th>Section</th><th>Correct</th><th>Wrong</th><th>Skipped</th><th>Score</th></tr></thead>
          <tbody>{result.sections.map((s) => <tr key={s.name}><td>{s.name}</td><td>{s.correct}</td><td>{s.wrong}</td><td>{s.skipped}</td><td>{s.score} / {s.maxScore}</td></tr>)}</tbody>
        </table>
      </section>
      <section aria-label="Review">
        <h2>Review</h2>
        {result.review.map((q, i) => (
          <article key={i} className="modes-card">
            <p className="app-muted">Question {i + 1} · {q.section} · {q.skill} · {q.correct === null ? "skipped" : q.correct ? "correct" : "wrong"}</p>
            <Question id={`r${i}`} type={q.type} prompt={q.prompt} passage={q.passage} options={q.options} value={q.response} correct={q.answer} disabled />
            {q.type === "NUMERIC" && <p>Correct answer: {answerText(q.type, q.options, q.answer)}</p>}
            {q.explanation && <p className="app-prose">{q.explanation}</p>}
          </article>
        ))}
      </section>
    </>
  );
}
