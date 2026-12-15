import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { Button } from "../ui";
import { useViewState } from "./data.ts";
import { App } from "./parts.tsx";
import { ALGORITHMS, execute, type Algorithm, type Inputs } from "./viz/engine.ts";
import { clampStep, intervalFor, reduce, SPEEDS, type Action, type Player } from "./viz/player.ts";
import { LEGEND, Stage } from "./viz/Stage.tsx";

const GROUPS = ["Arrays", "Sorting", "Linked lists", "Stacks", "Queues", "Trees"] as const;
const defaultsOf = (a: Algorithm): Inputs => ({ numbers: a.defaults.numbers ?? "", target: a.defaults.target ?? "", ops: a.defaults.ops ?? "", text: a.defaults.text ?? "" });

export default function Visualizer() {
  const [id, setId] = useViewState("viz-algorithm", ALGORITHMS[0]!.id);
  const { id: requested } = useParams();
  // /visualizer/<id> opens that algorithm (from the Knowledge Constellation)
  useEffect(() => { if (requested && ALGORITHMS.some((a) => a.id === requested)) setId(requested); }, [requested]);
  const algorithm = ALGORITHMS.find((a) => a.id === id) ?? ALGORITHMS[0]!;
  return (
    <App name="visualizer" title="Algorithm Visualizer" meta="Each algorithm really runs on your input. The steps you see are its recorded states, so you can go back as well as forward.">
      <div className="app-split viz">
        <label className="viz-field viz-picker">Algorithm
          <select value={algorithm.id} onChange={(e) => setId(e.target.value)}>
            {GROUPS.map((g) => <optgroup key={g} label={g}>{ALGORITHMS.filter((a) => a.group === g).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>)}
          </select>
        </label>
        <nav className="collection-index viz-index" aria-label="Algorithms">
          {GROUPS.map((g) => (
            <section key={g}><h2 className="viz-group">{g}</h2>
              <ul className="app-list">{ALGORITHMS.filter((a) => a.group === g).map((a) => <li key={a.id}><button type="button" aria-pressed={a.id === algorithm.id} onClick={() => setId(a.id)}><span>{a.name}</span><em>{a.time}</em></button></li>)}</ul>
            </section>
          ))}
        </nav>
        <Player key={algorithm.id} algorithm={algorithm} />
      </div>
    </App>
  );
}

function Player({ algorithm }: { algorithm: Algorithm }) {
  const [draft, setDraft] = useState<Inputs>(defaultsOf(algorithm));
  const [applied, setApplied] = useState<Inputs>(defaultsOf(algorithm));
  const outcome = useMemo(() => execute(algorithm, applied), [algorithm, applied]);
  const run = outcome.ok ? outcome.value : null;
  const count = run?.steps.length ?? 0;
  const [speed, setSpeed] = useState<number>(1);
  const [state, dispatch] = useReducer((s: Player, a: Action) => reduce(s, a, count), { index: 0, playing: false });
  const stage = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");

  // a new run starts from its first state
  useEffect(() => { dispatch({ type: "first" }); }, [run]);
  useEffect(() => {
    if (!state.playing) return;
    const timer = setInterval(() => dispatch({ type: "tick" }), intervalFor(speed));
    return () => clearInterval(timer);
  }, [state.playing, speed, run]);

  const index = clampStep(state.index, count);
  const step = run?.steps[index];
  const apply = (next: Inputs) => { const check = execute(algorithm, next); if (check.ok) { setApplied(next); setError(""); } else setError(check.error); };
  const random = () => {
    const n = 6 + Math.floor(Math.random() * 3);
    const values = Array.from({ length: n }, () => 1 + Math.floor(Math.random() * 60));
    const next = { ...draft, numbers: values.join(", "), target: String(values[Math.floor(Math.random() * n)]) };
    setDraft(next); apply(next);
  };
  const keys = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, textarea, select")) return;
    const map: Record<string, Action> = { ArrowRight: { type: "next" }, ArrowLeft: { type: "prev" }, Home: { type: "first" }, End: { type: "last" } };
    const action = map[e.key] ?? (e.key === " " && !(e.target as HTMLElement).closest("button") ? { type: "toggle" } as Action : null);
    if (action) { e.preventDefault(); dispatch(action); }
  };
  const field = (key: keyof Inputs, label: string, wide = false) => (
    <label className="viz-field" data-wide={wide || undefined}>{label}
      <input value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} spellCheck={false} autoComplete="off" aria-invalid={!!error} />
    </label>
  );
  return (
    <section className="viz-main" aria-label={algorithm.name} onKeyDown={keys}>
      <header><h2>{algorithm.name}</h2><p className="app-muted">{algorithm.summary} Time {algorithm.time}, space {algorithm.space}.</p></header>
      <form className="viz-inputs" onSubmit={(e) => { e.preventDefault(); apply(draft); }}>
        {algorithm.input === "stack-ops" || algorithm.input === "queue-ops" ? field("ops", `Operations (${algorithm.input === "stack-ops" ? "push n, pop, peek" : "enqueue n, dequeue, front"})`, true)
          : algorithm.input === "brackets" ? field("text", "Brackets", true)
            : <>{field("numbers", algorithm.sortedInput ? "Numbers (sorted for you)" : "Numbers", true)}{algorithm.input === "numbers+target" && field("target", "Target")}</>}
        <Button type="submit" variant="primary">Run</Button>
        {(algorithm.input === "numbers" || algorithm.input === "numbers+target") && <Button type="button" onClick={random}>Random</Button>}
        <Button type="button" variant="quiet" onClick={() => { const d = defaultsOf(algorithm); setDraft(d); apply(d); }}>Reset</Button>
      </form>
      {error && <p className="app-alert" role="alert">{error}</p>}
      {run && step && (
        <>
          <div ref={stage} className="viz-stage" tabIndex={0} role="group" aria-label="Visualization. Space plays or pauses, left and right arrows step, Home and End jump.">
            <Stage frame={step.frame} />
          </div>
          <ul className="viz-legend" aria-label="Colour key">{LEGEND.map(([mark, text]) => <li key={mark}><i data-mark={mark} />{text}</li>)}</ul>
          <div className="viz-controls" role="group" aria-label="Playback">
            <Button variant="quiet" onClick={() => dispatch({ type: "first" })} disabled={index === 0} aria-label="Restart">⏮</Button>
            <Button onClick={() => dispatch({ type: "prev" })} disabled={index === 0} aria-label="Previous step">◀ Previous</Button>
            <Button variant="primary" onClick={() => dispatch({ type: "toggle" })} disabled={count < 2} aria-pressed={state.playing}>{state.playing ? "Pause" : index >= count - 1 ? "Replay" : "Play"}</Button>
            <Button onClick={() => dispatch({ type: "next" })} disabled={index >= count - 1} aria-label="Next step">Next ▶</Button>
            <label className="viz-speed">Speed<select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}</select></label>
            <label className="viz-scrub"><span className="os-sr-only">Step</span><input type="range" min={0} max={Math.max(0, count - 1)} value={index} onChange={(e) => dispatch({ type: "seek", to: Number(e.target.value) })} aria-valuetext={`Step ${index + 1} of ${count}`} /></label>
            <span className="viz-count" aria-hidden>Step {index + 1} of {count}</span>
          </div>
          <p className="viz-note" role="status" aria-live={state.playing ? "off" : "polite"}><strong>Step {index + 1}.</strong> {step.note}</p>
          {index === count - 1 && <p className="viz-result" role="status">Result: <strong>{run.result}</strong>{run.truncated ? ` (recording stopped at the step limit)` : ""}</p>}
          <ol className="viz-code" aria-label="Pseudocode">{algorithm.code.map((line, i) => <li key={i} aria-current={i === step.line ? "step" : undefined}><code>{line}</code></li>)}</ol>
        </>
      )}
    </section>
  );
}
