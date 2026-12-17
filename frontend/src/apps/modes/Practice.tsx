import { useMemo, useRef, useState } from "react";
import { Button, EmptyState } from "../../ui";
import { checkAnswer, type Answer, type Checked, type Skill } from "../../services/modes.ts";
import { Difficulty } from "../parts.tsx";
import { answerText, toSend } from "./logic.ts";
import { Question } from "./Question.tsx";

/** A topic: its lessons, then one question at a time. */
export function Practice({ skill, onAnswered }: { skill: Skill; onAnswered: () => void }) {
  const firstNew = useMemo(() => Math.max(0, skill.items.findIndex((i) => !i.result)), [skill.slug]);
  const [at, setAt] = useState(firstNew);
  const [value, setValue] = useState<Answer | null>(null);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // one key per try, so a repeated click or a retry is counted once
  const key = useRef(crypto.randomUUID());
  const shownAt = useRef(Date.now());
  const item = skill.items[at];

  const go = (next: number) => { setAt(next); setValue(null); setChecked(null); setError(""); key.current = crypto.randomUUID(); shownAt.current = Date.now(); };
  const submit = async () => {
    const response = toSend(value);
    if (!item || !response || busy || checked) return;
    setBusy(true); setError("");
    try {
      setChecked(await checkAnswer(item.id, { response, idempotencyKey: key.current, timeSpentSec: Math.min(86_400, Math.round((Date.now() - shownAt.current) / 1000)) }));
      onAnswered();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <>
      {skill.resources.length > 0 && (
        <section aria-label="Lessons">
          <h2>Learn first</h2>
          <ul className="modes-resources">
            {skill.resources.map((r) => (
              <li key={r.url}><a href={r.url} target="_blank" rel="noopener noreferrer"><strong>{r.title}</strong><span className="app-muted">{[r.kind.toLowerCase(), r.creator, r.language].filter(Boolean).join(" · ")}</span></a></li>
            ))}
          </ul>
        </section>
      )}
      {!item ? <EmptyState icon="inbox" title="No questions yet" description="Questions for this topic have not been published." /> : (
        <section aria-label="Practice" className="modes-card">
          <header className="modes-row"><h2>Question {at + 1} of {skill.items.length}</h2><Difficulty level={item.difficulty} />{item.result && !checked && <span className="app-muted">Tried before: {item.result}</span>}</header>
          <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <Question key={item.id} id={item.id} type={item.type} prompt={item.prompt} passage={item.passage} options={item.options} value={value} correct={checked?.answer} disabled={Boolean(checked) || busy} onChange={setValue} />
            {!checked && <Button type="submit" variant="primary" disabled={busy || !toSend(value)}>Check answer</Button>}
          </form>
          {error && <p className="app-alert" role="alert">{error}</p>}
          {checked && (
            <div className="modes-verdict" role="status" data-correct={checked.correct}>
              <strong>{checked.correct ? "Correct" : "Not quite"}</strong>
              {!checked.correct && <p>Answer: {answerText(item.type, item.options, checked.answer)}</p>}
              {checked.explanation && <p className="app-prose">{checked.explanation}</p>}
              <p className="app-muted">{checked.ratingDelta === null ? "Repeat attempts do not change your rating." : `Rating ${checked.rating} (${checked.ratingDelta >= 0 ? "+" : ""}${checked.ratingDelta})`}</p>
            </div>
          )}
          <footer className="modes-row">
            <Button disabled={at === 0} onClick={() => go(at - 1)}>Previous</Button>
            <Button disabled={at >= skill.items.length - 1} onClick={() => go(at + 1)}>{checked ? "Next question" : "Skip"}</Button>
          </footer>
        </section>
      )}
    </>
  );
}
