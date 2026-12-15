import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Context, Line } from "../os/commands/host.ts";
import { complete, execute, suggest } from "../os/commands/registry.ts";
import { useSearchable } from "../os/commands/useSearchable.ts";
import { App } from "./parts.tsx";
import { useShell } from "./context.ts";

type Entry = { id: number; kind: "cmd" | Line["kind"]; text: string; link?: Line["link"] };
const KEEP_HISTORY = 100, KEEP_LINES = 500;
const historyKey = (owner: string) => `ibos.terminal.v1:${owner}`;

function loadHistory(owner: string): string[] {
  try {
    const data = JSON.parse(localStorage.getItem(historyKey(owner)) ?? "[]");
    return Array.isArray(data) ? data.filter((x): x is string => typeof x === "string").slice(-KEEP_HISTORY) : [];
  } catch { return []; }
}
const saveHistory = (owner: string, list: string[]) => { try { localStorage.setItem(historyKey(owner), JSON.stringify(list.slice(-KEEP_HISTORY))); } catch { /* keep in memory */ } };

const WELCOME: Line[] = [
  { kind: "head", text: "InterviewBit OS terminal" },
  { kind: "info", text: "A command line for this desktop. It runs the commands listed by help and nothing else: no shell, no scripts." },
  { kind: "info", text: "Try: open studio · search binary · practice array · theme light · workspace new. Tab completes, ↑ recalls." },
];

export default function Terminal() {
  const { owner, host } = useShell();
  const { data, questionsError, loading } = useSearchable();
  const [entries, setEntries] = useState<Entry[]>(() => WELCOME.map((l, i) => ({ id: i, ...l })));
  const [input, setInput] = useState("");
  const [history, setHistory] = useState(() => loadHistory(owner));
  const [cursor, setCursor] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [tabbed, setTabbed] = useState<string[]>([]);
  const next = useRef(WELCOME.length);
  const results = useRef<Context["results"]["current"]>([]);
  const field = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);

  const ctx: Context = useMemo(() => ({ host, data, history, results: { get current() { return results.current; }, set current(v) { results.current = v; } } }), [host, data, history]);
  const live = useMemo(() => (input.trim() ? suggest(input, ctx).items.slice(0, 8) : []), [input, ctx]);

  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [entries]);
  useEffect(() => { field.current?.focus({ preventScroll: true }); }, []);

  const append = (items: Array<Omit<Entry, "id">>) => setEntries((old) => [...old, ...items.map((e) => ({ ...e, id: next.current++ }))].slice(-KEEP_LINES));

  const run = (line: string) => {
    const text = line.trim();
    setInput(""); setCursor(null); setTabbed([]);
    if (!text) return append([{ kind: "cmd", text: "" }]);
    const remembered = history[history.length - 1] === text ? history : [...history, text].slice(-KEEP_HISTORY);
    setHistory(remembered); saveHistory(owner, remembered);
    const outcome = execute(text, { ...ctx, history: remembered });
    if (outcome.clear) return setEntries([]);
    append([{ kind: "cmd", text }, ...outcome.lines.map((l) => ({ kind: l.kind, text: l.text, link: l.link }))]);
  };

  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") { event.preventDefault(); return run(input); }
    if (event.key === "Tab") {
      event.preventDefault();
      const done = complete(input, ctx);
      setInput(done.line);
      setTabbed(done.items.length > 1 ? done.items.slice(0, 12) : []);
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (!history.length) return;
      event.preventDefault();
      if (event.key === "ArrowUp") {
        const at = cursor === null ? history.length - 1 : Math.max(0, cursor - 1);
        if (cursor === null) setDraft(input);
        setCursor(at); setInput(history[at]!);
      } else if (cursor !== null) {
        const at = cursor + 1;
        if (at >= history.length) { setCursor(null); setInput(draft); } else { setCursor(at); setInput(history[at]!); }
      }
      return;
    }
    if (event.ctrlKey && event.key.toLowerCase() === "l") { event.preventDefault(); setEntries([]); return; }
    if (event.ctrlKey && event.key.toLowerCase() === "c" && !window.getSelection()?.toString()) { event.preventDefault(); append([{ kind: "cmd", text: `${input}^C` }]); setInput(""); setCursor(null); return; }
    if (event.key === "Escape") setTabbed([]);
  };

  const insert = (item: string) => {
    const s = suggest(input, ctx);
    setInput(`${s.head}${s.quote ?? (/\s/.test(item) ? '"' : "")}${item}${s.quote ?? (/\s/.test(item) ? '"' : "")} `);
    setTabbed([]);
    field.current?.focus();
  };

  return (
    <App name="terminal" title="Terminal" meta="Commands for this desktop. Type help to see them.">
      <div className="term" onClick={(e) => { if (!(e.target as HTMLElement).closest("button") && !window.getSelection()?.toString()) field.current?.focus(); }}>
        <div className="term-log" ref={log} role="log" aria-live="polite" aria-label="Terminal output" tabIndex={-1}>
          {entries.map((e) => e.kind === "cmd"
            ? <div key={e.id} className="term-line" data-kind="cmd"><span className="term-prompt" aria-hidden="true">›</span><span>{e.text}</span></div>
            : (
              <div key={e.id} className="term-line" data-kind={e.kind}>
                <span className="term-text">{e.text}</span>
                {e.link && <button type="button" className="term-link" onClick={e.link.run}>{e.link.label}</button>}
              </div>
            ))}
        </div>
        {(tabbed.length > 0 || live.length > 0) && (
          <ul className="term-suggest" aria-label="Suggestions">
            {(tabbed.length ? tabbed : live).map((s) => <li key={s}><button type="button" onClick={() => insert(s)}>{s}</button></li>)}
          </ul>
        )}
        <form className="term-form" onSubmit={(e) => { e.preventDefault(); run(input); }}>
          <label htmlFor="term-input" className="term-prompt">›<span className="os-sr-only">Command</span></label>
          <input id="term-input" ref={field} value={input} onChange={(e) => { setInput(e.target.value); setCursor(null); setTabbed([]); }} onKeyDown={onKey}
            autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} enterKeyHint="go" placeholder="Type a command" aria-describedby="term-note" />
          <button type="submit" className="term-run">Run</button>
        </form>
        <p id="term-note" className="app-muted term-note">
          {loading ? "Loading the problem list for search… " : ""}{questionsError ? "Problems could not be loaded, so they are not searchable. " : ""}
          Only the listed commands run, and only on this desktop.
        </p>
      </div>
    </App>
  );
}
