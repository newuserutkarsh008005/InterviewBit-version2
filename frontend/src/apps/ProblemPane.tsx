import { useRef, type ReactNode } from "react";
import type { Question } from "../pages/types.ts";
import { Splitter } from "../ui";
import { useShell } from "./context.ts";

/** Statement, constraints and the sample inputs the server marks visible. Nothing hidden is ever in the payload. */
const show = (value: unknown) => JSON.stringify(value);

/** One line of help for the Input tab, from the stored signature. */
export function inputHintOf(question: Question | undefined | null): string | undefined {
  if (!question?.inputFormat) return undefined;
  return `${question.inputFormat} Run tests calls your function with each sample; Run program feeds this box to your own program as standard input.`;
}

export function ProblemPane({ question }: { question: Question }) {
  const samples = question.visibleTests ?? [];
  // The statement text repeats the examples that are shown structured below, so that tail is cut only when they are.
  const structured = samples.length > 0 && samples.every((t) => t.expected !== undefined && t.expected !== null);
  const statement = structured ? question.statement.split(/\n+Examples?\b[^\n]*?:/)[0]!.trimEnd() : question.statement;
  return (
    <>
      <p className="app-prose">{statement}</p>
      {question.inputFormat && <><h2>Input format</h2><p className="app-prose">{question.inputFormat}</p></>}
      {!!question.constraints?.length && <><h2>Constraints</h2><ul>{question.constraints.map((c) => <li key={c}><code>{c}</code></li>)}</ul></>}
      {!!question.visibleTests?.length && <><h2>Examples</h2><ol className="examples">{question.visibleTests.map((t, i) => (
        <li key={i}>
          <strong>Example {i + 1}{t.category && <small>{t.category.toLowerCase()}</small>}</strong>
          <div><span>Input</span><code>{t.input ? Object.entries(t.input).map(([name, value]) => `${name} = ${show(value)}`).join(", ") : t.stdin || "not shown"}</code></div>
          {t.expected !== undefined && t.expected !== null && <div><span>Output</span><code>{show(t.expected)}</code></div>}
        </li>))}</ol></>}
    </>
  );
}

/** Problem beside the editor, with a draggable divider whose position is remembered. Stacks on narrow windows. */
export function Workspace({ problem, children }: { problem: ReactNode | null; children: ReactNode }) {
  const { look, updateLook } = useShell();
  const box = useRef<HTMLDivElement>(null);
  const split = look.studio;
  return (
    <div ref={box} className="studio" data-problem={problem ? "true" : undefined} style={problem ? { gridTemplateColumns: `${split.problem * 100}% 0.5rem minmax(0, 1fr)` } : undefined}>
      {problem && (
        <>
          <section className="studio-problem" aria-label="Problem statement">{problem}</section>
          <Splitter orientation="vertical" label="Resize problem panel" value={split.problem} min={0.2} max={0.6} containerRef={box} onChange={(share) => updateLook({ studio: { problem: share } })} />
        </>
      )}
      {children}
    </div>
  );
}
