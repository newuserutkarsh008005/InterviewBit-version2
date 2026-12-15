import { useRef, type ReactNode } from "react";
import type { Question } from "../pages/types.ts";
import { Splitter } from "../ui";
import { useShell } from "./context.ts";

/** Statement, constraints and the sample inputs the server marks visible. Nothing hidden is ever in the payload. */
export function ProblemPane({ question }: { question: Question }) {
  return (
    <>
      <p className="app-prose">{question.statement}</p>
      {!!question.constraints?.length && <><h2>Constraints</h2><ul>{question.constraints.map((c) => <li key={c}><code>{c}</code></li>)}</ul></>}
      {!!question.visibleTests?.length && <><h2>Examples</h2><ol className="examples">{question.visibleTests.map((t, i) => <li key={i}><span>Input</span><code>{t.stdin || "not shown"}</code>{t.category && <small>{t.category.toLowerCase()}</small>}</li>)}</ol><p className="app-muted">Expected outputs for samples are not published; Run tests reports whether each visible test passes.</p></>}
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
