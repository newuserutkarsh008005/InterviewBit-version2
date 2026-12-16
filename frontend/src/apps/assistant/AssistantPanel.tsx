import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../api.ts";
import { explain, review, type ExplainKind } from "../../services/intelligence.ts";
import { Button } from "../../ui";
import { useShell } from "../context.ts";
import { Markdown } from "./Markdown.tsx";
import type { PanelContext } from "../Workbench.tsx";
import { buildContext, debugKind, effectiveScope, HINT_LEVELS, hintAsk, isFailure, nextHintLevel, QUESTION_LIMIT, REVIEW_LANGUAGES, scopeLabel, SOLUTION_LEVEL, splitFences, STATEMENT_LIMIT, taskFor, type Mode, type Problem, type Scope } from "./prompts.ts";
import { hintsGiven, hintText, parseThread, serializeThread, threadKey, type Message, type Thread } from "./thread.ts";

const id = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
const label: Record<string, string> = { explain: "Explain", debug: "Debug", complexity: "Complexity", optimize: "Optimize", ask: "Question", hint: "Hint" };

function failure(error: unknown): { text: string; disabled: boolean } {
  if (error instanceof ApiError) {
    if (error.code === "AI_DISABLED") return { text: "AI assistance is turned off on this server.", disabled: true };
    if (error.status === 429) return { text: "Too many requests. Wait a moment and try again.", disabled: false };
    if (error.status === 502) return { text: "The AI provider did not answer. Nothing was changed; try again.", disabled: false };
    if (error.status === 404) return { text: "This server has no AI endpoint.", disabled: true };
    return { text: error.message, disabled: false };
  }
  return { text: (error as Error).message || "The request failed.", disabled: false };
}

/** The AI pair programmer, as a panel beside the editor. It never judges code: verdicts come from running tests. */
export function AssistantPanel({ ctx, slug, problem }: { ctx: PanelContext; slug: string | undefined; problem: Problem }) {
  const { owner } = useShell();
  const storeKey = threadKey(owner, slug ?? "scratch");
  const [thread, setThread] = useState<Thread>(() => parseThread(localStorage.getItem(storeKey)));
  const [busy, setBusy] = useState("");
  const [scope, setScope] = useState<Scope>("selection");
  const [text, setText] = useState("");
  const [disabled, setDisabled] = useState("");
  const [confirmSolution, setConfirmSolution] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const live = useRef<HTMLParagraphElement>(null);

  useEffect(() => { try { localStorage.setItem(storeKey, serializeThread(thread)); } catch { /* storage full: the conversation stays on screen only */ } }, [thread, storeKey]);
  useEffect(() => { end.current?.scrollIntoView?.({ block: "nearest" }); }, [thread.messages.length, busy]);

  const used = effectiveScope(scope, ctx.selection);
  const given = hintsGiven(thread);
  const next = nextHintLevel(given);
  const hasCode = ctx.code.trim().length > 0;
  const push = (...m: Message[]) => setThread((t) => ({ messages: [...t.messages, ...m] }));
  const context = (earlier?: string) => buildContext({ problem, code: ctx.code, language: ctx.language, selection: ctx.selection, scope: used, run: ctx.result, earlier });

  async function run(mode: string, shown: string, task: () => Promise<string>, level?: number) {
    setBusy(mode); setConfirmSolution(false);
    push({ id: id(), role: "user", mode, text: shown, at: Date.now(), scope: scopeLabel(used, ctx.selection), ...(level && { level }) });
    try { push({ id: id(), role: "assistant", mode, text: await task(), at: Date.now(), ...(level && { level }) }); }
    catch (error) { const f = failure(error); if (f.disabled) setDisabled(f.text); push({ id: id(), role: "error", mode, text: f.text, at: Date.now() }); }
    finally { setBusy(""); }
  }
  const ask = (mode: Exclude<Mode, "optimize">, kind: ExplainKind, question: string, shown: string) =>
    run(mode, shown, async () => (await explain({ kind, context: context(), question: question.slice(0, QUESTION_LIMIT) })).explanation);
  const hint = (level: number) => run("hint", `${HINT_LEVELS[level - 1]!.label} (hint ${level} of ${SOLUTION_LEVEL})`, async () =>
    (await explain({ kind: "hint", context: buildContext({ problem, code: ctx.code, language: ctx.language, selection: ctx.selection, scope: effectiveScope(scope === "problem" ? "problem" : "file", null), run: ctx.result, earlier: hintText(thread, level) }), question: hintAsk(level) })).explanation, level);
  const optimize = () => run("optimize", "Suggest optimizations", async () => {
    if (!(REVIEW_LANGUAGES as readonly string[]).includes(ctx.language)) throw new Error(`The review service does not accept ${ctx.language}.`);
    const code = used === "selection" && ctx.selection ? ctx.selection.text : ctx.code;
    return (await review({ language: ctx.language as (typeof REVIEW_LANGUAGES)[number], sourceCode: code, statement: (problem?.statement ?? "").slice(0, STATEMENT_LIMIT) })).review;
  });

  const off = !!busy || !!disabled;
  const failed = isFailure(ctx.result);
  return (
    <div className="assist">
      {disabled && <p className="app-notice" role="status">{disabled} <Button variant="quiet" onClick={() => setDisabled("")}>Try again</Button></p>}
      <p className="app-muted assist-note">AI replies are generated text and can be wrong. They never decide a verdict: run the tests for that. They are not available in interviews.</p>
      <div className="assist-bar">
        <label className="app-select">Context
          <select value={scope} onChange={(e) => setScope(e.target.value as Scope)} disabled={!ctx.ready}>
            <option value="selection">Selected code{ctx.selection ? ` (lines ${ctx.selection.startLine}-${ctx.selection.endLine})` : " (else whole file)"}</option>
            <option value="file">Whole file</option>
            {problem && <option value="problem">Problem only</option>}
          </select>
        </label>
        <span className="assist-actions">
          <Button onClick={() => void ask("explain", "concept", taskFor("explain"), "Explain this code")} disabled={off || (!hasCode && used !== "problem")}>Explain</Button>
          <Button onClick={() => void ask("debug", debugKind(ctx.result), taskFor("debug"), "Help me debug this")} disabled={off || !hasCode} title={failed ? "Uses the last run's error" : "Run the tests first so the assistant can see what failed"}>Debug</Button>
          <Button onClick={() => void ask("complexity", "complexity", taskFor("complexity"), "Analyse the complexity")} disabled={off || !hasCode}>Complexity</Button>
          <Button onClick={() => void optimize()} disabled={off || !hasCode}>Optimize</Button>
        </span>
      </div>
      {!failed && <p className="app-muted assist-note">{ctx.result ? "The last run passed, so Debug has no error to read." : "Run your code first: Debug reads the last run's error output."}</p>}

      <fieldset className="assist-hints" disabled={off || !problem}>
        <legend>Hints, one step at a time</legend>
        {!problem && <p className="app-muted">Open a problem to get hints. The scratchpad has none.</p>}
        <ol>
          {HINT_LEVELS.map((h) => {
            const done = given.includes(h.level);
            const available = h.level === next && !done;
            return (
              <li key={h.level} data-state={done ? "done" : available ? "next" : "locked"}>
                <span>{h.level}. {h.label}</span>
                {done ? <small>shown</small>
                  : h.level === SOLUTION_LEVEL && available
                    ? (confirmSolution
                      ? <span className="os-row"><Button variant="primary" onClick={() => void hint(h.level)}>Yes, reveal it</Button><Button variant="quiet" onClick={() => setConfirmSolution(false)}>Keep trying</Button></span>
                      : <Button onClick={() => setConfirmSolution(true)}>Reveal solution…</Button>)
                    : <Button onClick={() => void hint(h.level)} disabled={!available}>{available ? "Get hint" : "Locked"}</Button>}
              </li>
            );
          })}
        </ol>
        <p className="app-muted">Hints 1 to 3 ask the assistant not to include code. The server does not enforce that, so check what you read before relying on it.</p>
      </fieldset>

      <div className="assist-thread" role="log" aria-label="Conversation" aria-live="polite">
        {thread.messages.length === 0 && <p className="app-muted">Nothing asked yet. Select code in the editor and choose Explain, or type a question below.</p>}
        {thread.messages.map((m) => (
          <article key={m.id} data-role={m.role}>
            <header><strong>{m.role === "user" ? "You" : m.role === "error" ? "Problem" : "Assistant"}</strong><span>{label[m.mode] ?? m.mode}{m.scope ? ` · ${m.scope}` : ""}</span>{m.role === "assistant" && <em>AI-generated · not a verdict</em>}</header>
            {m.role === "assistant"
              ? splitFences(m.text).map((p, i) => (p.kind === "code" ? <pre key={i} data-lang={p.lang}><code>{p.text}</code></pre> : <Markdown key={i} text={p.text} />))
              : <p>{m.text}</p>}
          </article>
        ))}
        {busy && <p className="app-muted" role="status">Waiting for the assistant…</p>}
        <div ref={end} />
      </div>

      <form className="assist-ask" onSubmit={(e) => { e.preventDefault(); const q = text.trim(); if (!q || off) return; setText(""); void ask("ask", "concept", q, q); }}>
        <label className="os-sr-only" htmlFor="assist-question">Ask about the code or the problem</label>
        <textarea id="assist-question" value={text} maxLength={QUESTION_LIMIT} rows={2} placeholder={used === "selection" && ctx.selection ? "Ask about the selected code" : used === "problem" ? "Ask about the problem" : "Ask about your code or the problem"}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
        <Button type="submit" variant="primary" disabled={off || !text.trim()}>{busy === "ask" ? "Asking…" : "Ask"}</Button>
        {thread.messages.length > 0 && (confirmClear
          ? <span className="os-row"><Button onClick={() => { setThread({ messages: [] }); setConfirmClear(false); }}>Yes, clear</Button><Button variant="quiet" onClick={() => setConfirmClear(false)}>Keep</Button></span>
          : <Button variant="quiet" onClick={() => setConfirmClear(true)}>Clear conversation</Button>)}
      </form>
      <p ref={live} className="os-sr-only" role="status">{busy ? "Waiting for the assistant" : ""}</p>
    </div>
  );
}
