import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import type { Context, Line } from "../os/commands/host.ts";
import { complete, execute, suggest } from "../os/commands/registry.ts";
import { useSearchable } from "../os/commands/useSearchable.ts";
import { Icon } from "../ui";
import { useShell } from "./context.ts";

/*
 * A command line for this desktop. It runs only the commands that `help` lists, against the real apps and data
 * (see os/commands/fs.ts for the folders). There is no shell underneath: no processes, no scripts, no evaluation.
 */
type Row = { id: number; kind: "cmd" | Line["kind"]; text: string; link?: Line["link"]; at?: string; cwd?: string; status?: number };
type Session = { id: number; name: string; rows: Row[]; cwd: string; input: string; recall: number | null; draft: string; last: number };
const KEEP_HISTORY = 100, KEEP_ROWS = 500, MAX_SESSIONS = 6;
const historyKey = (owner: string) => `ibos.terminal.v1:${owner}`;

function loadHistory(owner: string): string[] {
  try {
    const data = JSON.parse(localStorage.getItem(historyKey(owner)) ?? "[]");
    return Array.isArray(data) ? data.filter((x): x is string => typeof x === "string").slice(-KEEP_HISTORY) : [];
  } catch { return []; }
}
const saveHistory = (owner: string, list: string[]) => { try { localStorage.setItem(historyKey(owner), JSON.stringify(list.slice(-KEEP_HISTORY))); } catch { /* kept in memory */ } };
const clock = () => new Date().toLocaleTimeString([], { hour12: false });

/** Lays names out in columns the way a shell does after a second Tab. */
export function columns(items: string[], width = 72): string[] {
  const cell = Math.max(...items.map((i) => i.length)) + 2;
  const per = Math.max(1, Math.floor(width / cell));
  const rows: string[] = [];
  for (let i = 0; i < items.length; i += per) rows.push(items.slice(i, i + per).map((x) => x.padEnd(cell)).join("").trimEnd());
  return rows;
}

const WELCOME: Line[] = [
  { kind: "head", text: "InterviewBit OS terminal" },
  { kind: "info", text: "Runs the commands help lists, on this desktop only. No shell, no scripts." },
  { kind: "info", text: "The desktop is folders: try ls, cd problems, cat notes/<name>, open apps/studio. Tab completes; press it twice to list." },
];

let rowId = 1, sessionId = 1;
const fresh = (): Session => ({ id: sessionId, name: `Session ${sessionId++}`, rows: WELCOME.map((l) => ({ id: rowId++, ...l })), cwd: "/", input: "", recall: null, draft: "", last: 0 });

export default function Terminal() {
  const { owner, host, user, mobile } = useShell();
  const { data, questionsError, loading } = useSearchable();
  const [sessions, setSessions] = useState<Session[]>(() => [fresh()]);
  const [activeId, setActiveId] = useState(() => sessionId - 1);
  const [history, setHistory] = useState(() => loadHistory(owner));
  const [note, setNote] = useState("");
  const [caretAtEnd, setCaretAtEnd] = useState(true);
  const results = useRef<Context["results"]["current"]>([]);
  const field = useRef<HTMLInputElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const who = useMemo(() => (user?.name ? user.name.trim().split(/\s+/)[0]!.toLowerCase().replace(/[^a-z0-9]/g, "") || "user" : "guest"), [user?.name]);
  const session = sessions.find((s) => s.id === activeId) ?? sessions[0]!;

  const ctxFor = (s: Session, hist = history): Context => ({ host, data, history: hist, cwd: s.cwd, user: who, results: { get current() { return results.current; }, set current(v) { results.current = v; } } });
  const ctx = useMemo(() => ctxFor(session), [host, data, history, session.cwd, who]);
  const live = useMemo(() => (session.input ? suggest(session.input, ctx) : null), [session.input, ctx]);
  const ghost = useMemo(() => {
    if (!live || !caretAtEnd || !live.items.length) return "";
    const first = live.items.find((i) => i.toLowerCase().startsWith(live.partial.toLowerCase()) && i.length > live.partial.length);
    return first && !live.quote ? first.slice(live.partial.length) : "";
  }, [live, caretAtEnd]);

  const patch = (id: number, change: Partial<Session> | ((s: Session) => Partial<Session>)) => setSessions((all) => all.map((s) => (s.id === id ? { ...s, ...(typeof change === "function" ? change(s) : change) } : s)));
  const append = (id: number, items: Array<Omit<Row, "id">>) => patch(id, (s) => ({ rows: [...s.rows, ...items.map((r) => ({ ...r, id: rowId++ }))].slice(-KEEP_ROWS) }));

  useEffect(() => { screen.current?.scrollTo({ top: screen.current.scrollHeight }); }, [session.rows.length, session.id]);
  useEffect(() => { field.current?.focus({ preventScroll: true }); }, [activeId]);

  const open = () => {
    if (sessions.length >= MAX_SESSIONS) return setNote(`At most ${MAX_SESSIONS} sessions can be open.`);
    const s = fresh(); setSessions((all) => [...all, s]); setActiveId(s.id); setNote("");
  };
  const close = (id: number) => {
    if (sessions.length === 1) return;
    const at = sessions.findIndex((s) => s.id === id);
    const rest = sessions.filter((s) => s.id !== id);
    setSessions(rest);
    if (id === activeId) setActiveId(rest[Math.max(0, at - 1)]!.id);
  };

  const run = (line: string) => {
    const s = session; const text = line.trim();
    patch(s.id, { input: "", recall: null, draft: "" });
    setNote("");
    if (!text) return append(s.id, [{ kind: "cmd", text: "", cwd: s.cwd, at: clock(), status: s.last }]);
    const remembered = history[history.length - 1] === text ? history : [...history, text].slice(-KEEP_HISTORY);
    setHistory(remembered); saveHistory(owner, remembered);
    const outcome = execute(text, ctxFor(s, remembered));
    const status = outcome.status ?? 0;
    if (outcome.exit) {
      if (sessions.length > 1) return close(s.id);
      return append(s.id, [{ kind: "cmd", text, cwd: s.cwd, at: clock(), status: 0 }, { kind: "info", text: "This is the only session, so it stays open. Use + to open another first." }]);
    }
    const cmd: Omit<Row, "id"> = { kind: "cmd", text, cwd: s.cwd, at: clock(), status };
    if (outcome.clear) return patch(s.id, { rows: [], last: status });
    patch(s.id, (cur) => ({ cwd: outcome.cd ?? cur.cwd, last: status, rows: [...cur.rows, ...[cmd, ...outcome.lines.map((l): Omit<Row, "id"> => ({ kind: l.kind, text: l.text, link: l.link }))].map((r) => ({ ...r, id: rowId++ }))].slice(-KEEP_ROWS) }));
  };

  const tab = () => {
    const done = complete(session.input, ctx);
    if (done.line !== session.input) return patch(session.id, { input: done.line });
    if (done.items.length > 1) append(session.id, [{ kind: "cmd", text: session.input, cwd: session.cwd }, ...columns(done.items.slice(0, 60)).map((t): Omit<Row, "id"> => ({ kind: "info", text: t }))]);
  };
  const recall = (dir: -1 | 1) => {
    if (!history.length) return;
    if (dir === -1) {
      const at = session.recall === null ? history.length - 1 : Math.max(0, session.recall - 1);
      patch(session.id, { recall: at, input: history[at]!, draft: session.recall === null ? session.input : session.draft });
    } else if (session.recall !== null) {
      const at = session.recall + 1;
      if (at >= history.length) patch(session.id, { recall: null, input: session.draft }); else patch(session.id, { recall: at, input: history[at]! });
    }
  };
  const interrupt = () => { append(session.id, [{ kind: "cmd", text: `${session.input}^C`, cwd: session.cwd, at: clock(), status: 130 }]); patch(session.id, { input: "", recall: null, last: 130 }); };

  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    const el = event.currentTarget;
    const ctrl = event.ctrlKey && !event.altKey && !event.metaKey;
    if (event.key === "Enter") { event.preventDefault(); return run(session.input); }
    if (event.key === "Tab") { event.preventDefault(); return tab(); }
    if (event.key === "ArrowUp") { event.preventDefault(); return recall(-1); }
    if (event.key === "ArrowDown") { event.preventDefault(); return recall(1); }
    if ((event.key === "ArrowRight" || event.key === "End") && ghost && el.selectionStart === session.input.length) { event.preventDefault(); return patch(session.id, { input: complete(session.input, ctx).line }); }
    if (ctrl && event.key.toLowerCase() === "l") { event.preventDefault(); return patch(session.id, { rows: [] }); }
    if (ctrl && event.key.toLowerCase() === "u") { event.preventDefault(); return patch(session.id, { input: "" }); }
    if (ctrl && event.key.toLowerCase() === "d" && !session.input) { event.preventDefault(); return run("exit"); }
    if (ctrl && event.key.toLowerCase() === "c" && !window.getSelection()?.toString() && el.selectionStart === el.selectionEnd) { event.preventDefault(); return interrupt(); }
  };

  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData("text");
    if (!/[\r\n]/.test(text)) return;
    event.preventDefault();
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    const el = event.currentTarget;
    const first = lines[0] ?? "";
    patch(session.id, { input: session.input.slice(0, el.selectionStart ?? session.input.length) + first + session.input.slice(el.selectionEnd ?? session.input.length), recall: null });
    if (lines.length > 1) setNote(`The pasted text had ${lines.length} lines. Only the first was inserted, so nothing runs unless you press Enter.`);
  };

  const copy = async () => {
    const selected = window.getSelection()?.toString();
    const rows = session.rows; let from = rows.length - 1;
    while (from > 0 && !(rows[from]!.kind === "cmd" && rows[from]!.text)) from--;
    const block = rows.slice(Math.max(0, from)).map((r) => (r.kind === "cmd" ? `${who}@ibos:${r.cwd ?? "/"} $ ${r.text}` : r.text)).join("\n");
    try { await navigator.clipboard.writeText(selected || block); setNote(selected ? "Copied the selection." : "Copied the last command and its output."); }
    catch { setNote("This browser did not allow copying. Select the text and press Ctrl or ⌘ C."); }
  };

  const insertKey = (what: "tab" | "up" | "down" | "c") => { if (what === "tab") tab(); else if (what === "up") recall(-1); else if (what === "down") recall(1); else interrupt(); field.current?.focus(); };

  return (
    <div className="os-native term-app" data-app-view="terminal">
      <h1 className="os-sr-only">Terminal</h1>
      <div className="term-bar">
        <div role="tablist" aria-label="Terminal sessions" className="term-tabs">
          {sessions.map((s) => (
            <span key={s.id} className="term-tab" data-active={s.id === session.id}>
              <button type="button" role="tab" aria-selected={s.id === session.id} onClick={() => setActiveId(s.id)}><Icon name="terminal" />{s.name}</button>
              {sessions.length > 1 && <button type="button" className="term-tab-close" aria-label={`Close ${s.name}`} onClick={() => close(s.id)}><Icon name="close" /></button>}
            </span>
          ))}
          <button type="button" className="term-new" aria-label="New session" title="New session" onClick={open}><Icon name="plus" /></button>
        </div>
        <span className="os-spacer" />
        <button type="button" className="term-tool" onMouseDown={(e) => e.preventDefault()} onClick={() => void copy()} title="Copy the selection, or the last command and its output"><Icon name="copy" />Copy</button>
        <button type="button" className="term-tool" onClick={() => { patch(session.id, { rows: [] }); field.current?.focus(); }} title="Clear the screen (Ctrl L)"><Icon name="trash" />Clear</button>
      </div>
      <div className="term-screen" ref={screen} onClick={(e) => { if (!(e.target as HTMLElement).closest("button, input") && !window.getSelection()?.toString()) field.current?.focus(); }}>
        <div className="term-out" role="log" aria-live="polite" aria-label={`${session.name} output`}>
          {session.rows.map((r) => r.kind === "cmd"
            ? (
              <div key={r.id} className="term-row" data-kind="cmd">
                <span className="term-ps1"><span className="term-user">{who}@ibos</span><span className="term-path">{r.cwd ?? "/"}</span></span>
                <span className="term-dollar" data-fail={!!r.status}>$</span>
                <span className="term-cmd">{r.text}</span>
                <span className="term-meta">{!!r.status && <span className="term-exit">exit {r.status}</span>}{r.at && <time>{r.at}</time>}</span>
              </div>
            )
            : (
              <div key={r.id} className="term-row" data-kind={r.kind}>
                <span className="term-text">{r.text}</span>
                {r.link && <button type="button" className="term-link" onClick={r.link.run}>{r.link.label}</button>}
              </div>
            ))}
        </div>
        <form className="term-row term-live" onSubmit={(e) => { e.preventDefault(); run(session.input); }}>
          <label htmlFor="term-input" className="term-ps1"><span className="term-user">{who}@ibos</span><span className="term-path">{session.cwd}</span><span className="os-sr-only">Command</span></label>
          <span className="term-dollar" data-fail={!!session.last} aria-hidden="true">$</span>
          <span className="term-field">
            <span className="term-ghost" aria-hidden="true"><span>{session.input}</span>{ghost}</span>
            <input id="term-input" ref={field} value={session.input} onChange={(e) => { patch(session.id, { input: e.target.value, recall: null }); setCaretAtEnd(e.target.selectionStart === e.target.value.length); }}
              onSelect={(e) => setCaretAtEnd(e.currentTarget.selectionStart === e.currentTarget.value.length && e.currentTarget.selectionEnd === e.currentTarget.value.length)}
              onKeyDown={onKey} onPaste={onPaste} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} enterKeyHint="go" aria-describedby="term-note" aria-label="Command" />
          </span>
        </form>
      </div>
      {mobile && (
        <div className="term-keys" role="toolbar" aria-label="Terminal keys">
          <button type="button" onClick={() => insertKey("tab")}>Tab</button>
          <button type="button" onClick={() => insertKey("up")} aria-label="Previous command">↑</button>
          <button type="button" onClick={() => insertKey("down")} aria-label="Next command">↓</button>
          <button type="button" onClick={() => insertKey("c")}>Ctrl C</button>
          <button type="button" onClick={() => { patch(session.id, { rows: [] }); field.current?.focus(); }}>Clear</button>
        </div>
      )}
      <p id="term-note" className="term-note" role="status">
        {note || (loading ? "Loading the problem list so it can be listed and searched… " : questionsError ? "Problems could not be loaded, so /problems is empty. " : "Only the commands from help run, and only on this desktop. History is kept in this browser; screen contents are not.")}
      </p>
    </div>
  );
}
