import { useEffect, useRef, useState, type ReactNode } from "react";
import Editor, { type Monaco, type OnMount } from "@monaco-editor/react";
import { useDraft } from "../os/drafts/useDraft.ts";
import { newItem, saveItem } from "../os/local/collection.ts";
import { newKey, type Outcome, type Submission } from "../services/learning.ts";
import { Button, Icon, Kbd, Popover, SegmentedControl, Splitter, Switch } from "../ui";
import { useShell } from "./context.ts";
import { LANGUAGES } from "./languages.ts";
import { SignedIn } from "./parts.tsx";
import { EXTENSION, enclosingSymbol, parseRuntimeErrors } from "./studioTools.ts";

type Marker = { owner: string; severity: number; message: string; startLineNumber: number; startColumn: number };
type Tab = string;
export type EditorSelection = { text: string; startLine: number; endLine: number };
/** What a panel added by the host can see of the editor. */
export type PanelContext = { code: string; language: string; selection: EditorSelection | null; result: Outcome | null; ready: boolean; show: () => void };
export type ExtraTab = { id: string; label: string; render: (ctx: PanelContext) => ReactNode };
const SEVERITY: Record<number, string> = { 8: "error", 4: "warning", 2: "info", 1: "hint" };

export type Runner = {
  /** Runs the program against custom input. Only where the server offers it. */
  program?: (job: { language: string; sourceCode: string; stdin: string }) => Promise<Outcome>;
  /** Runs the visible tests only. */
  tests?: (job: { language: string; sourceCode: string; key: string }) => Promise<Outcome>;
  /** A graded submission. */
  submit?: (job: { language: string; sourceCode: string; key: string }) => Promise<Outcome>;
};

/** The editor, toolbar, panels and status bar. What a run or a submission means is decided by the caller's `runner`. */
export function Workbench({ draftId, draftLabel, title, starterCode, runner, locked, signedInWhat = "run results", history, extraActions, extraTabs, onDone, readOnlyReason, judgedOnly }: {
  draftId: string | undefined; draftLabel: string; title: string; starterCode: Record<string, string> | undefined; runner: Runner;
  /** Why running is paused (for example an interview that has not started). Editing stays possible unless `readOnlyReason` is set. */
  locked?: string; signedInWhat?: string; history?: { load: () => Promise<Submission[]>; key: string };
  extraActions?: (ctx: { code: string; language: string; busy: string; work: (label: string, task: () => Promise<void>) => Promise<void>; setReview: (text: string) => void }) => ReactNode;
  /** Extra panels beside Output and Problems, for example the AI assistant. */
  extraTabs?: ExtraTab[];
  onDone?: (kind: "tests" | "submit" | "run", outcome: Outcome) => void; readOnlyReason?: string;
  /** Interview and practice grading accepts only these languages. */
  judgedOnly?: boolean;
}) {
  const { owner, user, mobile, look, updateLook, theme } = useShell();
  const prefs = look.editor;
  const draft = useDraft(draftId, draftLabel, prefs.language);
  const { language, stdin } = draft;
  const starter = starterCode?.[language] ?? "";
  const code = draft.codeFor(starter);
  const [result, setResult] = useState<Outcome | null>(null);
  const [review, setReview] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [tab, setTab] = useState<Tab>("output");
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [ran, setRan] = useState("");
  const [past, setPast] = useState<Submission[] | string | null>(null);
  const [replace, setReplace] = useState("");
  const [selection, setSelection] = useState<EditorSelection | null>(null);
  const testable = language === "python" || language === "javascript";
  const readOnly = !!readOnlyReason;
  const column = useRef<HTMLDivElement>(null);
  const tabStrip = useRef<HTMLDivElement>(null);
  // on a narrow screen the strip scrolls, so the chosen tab is brought into view
  useEffect(() => { tabStrip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ inline: "nearest", block: "nearest" }); }, [tab]);
  const editor = useRef<Parameters<OnMount>[0] | null>(null);
  const monaco = useRef<Monaco | null>(null);
  const glyphs = useRef<{ clear: () => void } | null>(null);
  const handlers = useRef({ run: () => {}, tests: () => {}, submit: () => {}, keep: () => {}, ask: () => {}, prefs });
  const updateLookRef = useRef(updateLook);
  updateLookRef.current = updateLook;
  const file = `solution.${EXTENSION[language] ?? "txt"}`;
  const stop = !user || !!busy || !!locked || readOnly || !code.trim();
  const choices = judgedOnly ? LANGUAGES.filter((l) => l.value === "python" || l.value === "javascript") : LANGUAGES;

  async function work(label: string, task: () => Promise<void>) {
    setBusy(label); setNote(""); setResult(null); setReview(""); setTab("output");
    try { await task(); } catch (error) { setNote((error as Error).message); } finally { setBusy(""); }
  }
  const refreshHistory = () => { if (history) history.load().then(setPast, (error: Error) => setPast(error.message)); };
  useEffect(() => { setPast(null); if (history && user) refreshHistory(); }, [history?.key, user?.id]);

  const finish = (kind: "tests" | "submit" | "run", outcome: Outcome) => { setResult(outcome); onDone?.(kind, outcome); refreshHistory(); };
  const runProgram = () => work("run", async () => {
    setRan(`run ${file}`);
    const outcome = await runner.program!({ language, sourceCode: code, stdin });
    finish("run", outcome);
    const model = editor.current?.getModel();
    if (model && monaco.current) {
      const found = parseRuntimeErrors([outcome.exception, outcome.stderr, outcome.stdout].filter(Boolean).join("\n"), language, model.getLineCount());
      monaco.current.editor.setModelMarkers(model, "runtime", found.map((m) => ({ severity: monaco.current!.MarkerSeverity.Error, message: m.message, startLineNumber: m.line, endLineNumber: m.line, startColumn: 1, endColumn: model.getLineMaxColumn(m.line) })));
    }
  });
  const runTests = () => work("tests", async () => {
    setRan(`test ${file}`);
    const outcome = await runner.tests!({ language, sourceCode: code, key: newKey() });
    finish("tests", outcome);
    // an older server ignores the question and just runs the program
    if (outcome.totalTests === undefined && outcome.totalTests !== null && !outcome.tests) setNote("This server ran your program but not the tests.");
  });
  const submit = () => work("submit", async () => {
    setRan(`submit ${file}`);
    const sent = code;
    const outcome = await runner.submit!({ language, sourceCode: sent, key: newKey() });
    draft.markSubmitted(language, sent);
    finish("submit", outcome);
  });
  /** Extra panels (the AI assistant) need room to read, so opening one gives the panel at least half the column. */
  const chooseTab = (id: string) => { setTab(id); if (extraTabs?.some((t) => t.id === id) && look.studio.panel < 0.5) updateLook({ studio: { panel: 0.55 } }); };
  const keep = () => { saveItem("snippets", owner, newItem({ title, body: code, tag: language })); setNote("Saved to the Snippet Library."); };
  handlers.current = {
    run: () => { if (runner.program && !stop) void runProgram(); },
    tests: () => { if (runner.tests && !stop && testable) void runTests(); },
    submit: () => { if (runner.submit && !stop && testable) void submit(); },
    keep, prefs,
    ask: () => { const first = extraTabs?.[0]; if (first) chooseTab(first.id); },
  };

  useEffect(() => {
    const instance = editor.current;
    if (!instance) return;
    glyphs.current?.clear();
    glyphs.current = instance.createDecorationsCollection(markers.filter((m) => m.severity === 8).map((m) => ({
      range: { startLineNumber: m.startLineNumber, startColumn: 1, endLineNumber: m.startLineNumber, endColumn: 1 },
      options: { glyphMarginClassName: "studio-glyph-error", glyphMarginHoverMessage: { value: m.message } },
    })));
  }, [markers]);

  const mount: OnMount = (instance, api2) => {
    editor.current = instance;
    monaco.current = api2;
    instance.onDidChangeCursorPosition((event) => setCursor({ line: event.position.lineNumber, column: event.position.column }));
    instance.onDidChangeCursorSelection((event) => {
      const model = instance.getModel(); const range = event.selection;
      const text = model && !range.isEmpty() ? model.getValueInRange(range) : "";
      setSelection(text.trim() ? { text: text.slice(0, 20000), startLine: range.startLineNumber, endLine: range.endLineNumber } : null);
    });
    instance.onDidChangeModelContent(() => { const model = instance.getModel(); if (model) api2.editor.setModelMarkers(model, "runtime", []); });
    const action = (id: string, label: string, keybindings: number[], run: () => void) => instance.addAction({ id, label, keybindings, contextMenuGroupId: "navigation", run });
    action("ibos.run", "Run program", [api2.KeyMod.CtrlCmd | api2.KeyCode.Enter], () => (runner.program ? handlers.current.run() : handlers.current.tests()));
    action("ibos.tests", "Run tests", [api2.KeyMod.CtrlCmd | api2.KeyMod.Shift | api2.KeyCode.Enter], () => handlers.current.tests());
    action("ibos.submit", "Submit solution", [api2.KeyMod.CtrlCmd | api2.KeyMod.Alt | api2.KeyCode.Enter], () => handlers.current.submit());
    action("ibos.save", "Save as snippet", [api2.KeyMod.CtrlCmd | api2.KeyCode.KeyS], () => handlers.current.keep());
    if (extraTabs?.length) action("ibos.ask", `Ask the ${extraTabs[0]!.label} about this`, [api2.KeyMod.CtrlCmd | api2.KeyMod.Alt | api2.KeyCode.KeyA], () => handlers.current.ask());
    action("ibos.minimap", "Toggle minimap", [], () => updateLookRef.current({ editor: { minimap: !handlers.current.prefs.minimap } }));
    action("ibos.wrap", "Toggle word wrap", [api2.KeyMod.Alt | api2.KeyCode.KeyZ], () => updateLookRef.current({ editor: { wordWrap: !handlers.current.prefs.wordWrap } }));
  };

  const defineThemes = (api2: Monaco) => {
    api2.editor.defineTheme("obsidian-dark", { base: "vs-dark", inherit: true, rules: [], colors: { "editor.background": "#0b0e11", "editorCursor.foreground": "#8fdceb", "editor.selectionBackground": "#8fdceb33", "editorLineNumber.activeForeground": "#8fdceb", "editorGutter.background": "#0b0e11" } });
    api2.editor.defineTheme("obsidian-light", { base: "vs", inherit: true, rules: [], colors: { "editor.background": "#fbfcfd", "editorCursor.foreground": "#0a6f82", "editor.selectionBackground": "#0a6f8233", "editorLineNumber.activeForeground": "#0a6f82", "editorGutter.background": "#fbfcfd" } });
  };
  const reveal = (marker: Marker) => { editor.current?.revealLineInCenter(marker.startLineNumber); editor.current?.setPosition({ lineNumber: marker.startLineNumber, column: marker.startColumn }); editor.current?.focus(); };
  const restore = (row: Submission) => {
    if (replace !== row.id) return setReplace(row.id);
    if (row.language !== language) draft.setLanguage(row.language.toLowerCase());
    draft.setCode(row.sourceCode, starterCode?.[row.language.toLowerCase()] ?? "");
    setReplace(""); setNote("Loaded that submission into the editor.");
  };
  const errors = markers.filter((m) => m.severity === 8).length;
  const warnings = markers.filter((m) => m.severity === 4).length;
  const symbol = enclosingSymbol(code, cursor.line, language);
  const split = look.studio;
  const tabs: Array<[Tab, string]> = [["output", "Output"], ...(runner.program ? [["input", "Input"] as [Tab, string]] : []), ["problems", `Problems${markers.length ? ` (${markers.length})` : ""}`], ...(history ? [["history", "Submissions"] as [Tab, string]] : []), ...(extraTabs ?? []).map((t): [Tab, string] => [t.id, t.label])];

  return (
    <section ref={column} className="studio-code" aria-label="Editor">
      <div className="studio-bar">
        <label className="studio-language"><span className="os-sr-only">Language</span>
          <select value={language} disabled={!draft.ready || readOnly} onChange={(e) => { draft.setLanguage(e.target.value); setResult(null); }}>
            {choices.map((l) => <option key={l.value} value={l.value}>{l.label} (.{EXTENSION[l.value]}){l.value === "python" || l.value === "javascript" ? " · graded" : ""}</option>)}
          </select>
        </label>
        <span className="os-spacer" />
        <Button variant="quiet" onClick={keep} disabled={!code.trim()} title="Save as snippet (Ctrl/⌘ S)">Save snippet</Button>
        {user && extraActions?.({ code, language, busy, work, setReview })}
        {runner.program && <Button onClick={() => void runProgram()} disabled={stop} title="Run program (Ctrl/⌘ Enter)">{busy === "run" ? "Running…" : "Run program"}</Button>}
        {runner.tests && <Button onClick={() => void runTests()} disabled={stop || !testable} title={testable ? "Run the visible tests (Ctrl/⌘ Shift Enter)" : "Tests run in Python and JavaScript only"}>{busy === "tests" ? "Testing…" : "Run tests"}</Button>}
        {runner.submit && <Button variant="primary" onClick={() => void submit()} disabled={stop || !testable} title={testable ? "Submit for grading (Ctrl/⌘ Alt Enter)" : "Grading supports Python and JavaScript only"}>{busy === "submit" ? "Submitting…" : "Submit"}</Button>}
        <Popover label="Editor settings" icon="settings" iconOnly variant="quiet">
          <div className="os-pad os-stack studio-settings">
            <h2 className="os-heading">Editor</h2>
            <label className="os-slider">Font size: {prefs.fontSize}px<input type="range" min={10} max={24} value={prefs.fontSize} onChange={(e) => updateLook({ editor: { fontSize: Number(e.target.value) } })} /></label>
            <SegmentedControl label="Tab size" value={String(prefs.tabSize)} onChange={(size) => updateLook({ editor: { tabSize: Number(size) as 2 | 4 | 8 } })} options={[{ value: "2", label: "2" }, { value: "4", label: "4" }, { value: "8", label: "8" }]} />
            <Switch label="Minimap" checked={prefs.minimap} onChange={(minimap) => updateLook({ editor: { minimap } })} />
            <Switch label="Line numbers" checked={prefs.lineNumbers} onChange={(lineNumbers) => updateLook({ editor: { lineNumbers } })} />
            <Switch label="Word wrap" checked={prefs.wordWrap} onChange={(wordWrap) => updateLook({ editor: { wordWrap } })} />
            <Switch label="Breadcrumbs" checked={prefs.breadcrumbs} onChange={(breadcrumbs) => updateLook({ editor: { breadcrumbs } })} />
            <Switch label="Sticky scroll" checked={prefs.stickyScroll} onChange={(stickyScroll) => updateLook({ editor: { stickyScroll } })} />
            <h2 className="os-heading">Shortcuts</h2>
            <dl className="studio-keys">
              {runner.program && <div><dt>Run program</dt><dd><Kbd>Ctrl/⌘</Kbd> <Kbd>Enter</Kbd></dd></div>}
              {runner.tests && <div><dt>Run tests</dt><dd><Kbd>Ctrl/⌘</Kbd> <Kbd>Shift</Kbd> <Kbd>Enter</Kbd></dd></div>}
              {runner.submit && <div><dt>Submit</dt><dd><Kbd>Ctrl/⌘</Kbd> <Kbd>Alt</Kbd> <Kbd>Enter</Kbd></dd></div>}
              <div><dt>Save snippet</dt><dd><Kbd>Ctrl/⌘</Kbd> <Kbd>S</Kbd></dd></div>
              <div><dt>Word wrap</dt><dd><Kbd>Alt</Kbd> <Kbd>Z</Kbd></dd></div>
              <div><dt>All commands</dt><dd><Kbd>F1</Kbd></dd></div>
            </dl>
          </div>
        </Popover>
      </div>
      {locked && <p className="app-notice" role="status">{locked}</p>}
      {readOnlyReason && <p className="app-notice" role="status">{readOnlyReason}</p>}
      {prefs.breadcrumbs && (
        <nav className="studio-crumbs" aria-label="Breadcrumbs">
          <span>{title}</span><Icon name="chevronRight" /><span>{file}</span><Icon name="chevronRight" /><span data-symbol>{symbol ?? "top level"}</span>
        </nav>
      )}
      <div className="studio-editor">
        <Editor key={draft.buffer} height="100%" language={language} value={code} theme={theme === "dark" ? "obsidian-dark" : "obsidian-light"} path={draft.buffer}
          beforeMount={defineThemes} onMount={mount}
          onChange={(value) => draft.setCode(value ?? "", starter)}
          onValidate={(found) => setMarkers(found.map((m) => ({ owner: m.owner ?? "editor", severity: m.severity, message: m.message, startLineNumber: m.startLineNumber, startColumn: m.startColumn })))}
          options={{
            fontSize: mobile ? Math.max(16, prefs.fontSize) : prefs.fontSize, fontFamily: '"Geist Mono Variable", ui-monospace, "SF Mono", Menlo, monospace', fontLigatures: false,
            minimap: { enabled: prefs.minimap && !mobile }, lineNumbers: prefs.lineNumbers ? "on" : "off", wordWrap: prefs.wordWrap ? "on" : "off", tabSize: prefs.tabSize,
            stickyScroll: { enabled: prefs.stickyScroll }, glyphMargin: true, folding: true, bracketPairColorization: { enabled: true }, guides: { indentation: true },
            automaticLayout: true, readOnly: !draft.ready || readOnly, scrollBeyondLastLine: false, smoothScrolling: true, padding: { top: 8 }, renderWhitespace: "selection", accessibilitySupport: "auto",
          }} />
      </div>
      <Splitter orientation="horizontal" fromEnd label="Resize output panel" value={split.panel} min={0.12} max={0.7} containerRef={column} onChange={(panel) => updateLook({ studio: { panel } })} />
      <div className="studio-panel" style={{ flexBasis: `${split.panel * 100}%` }}>
        <div role="tablist" aria-label="Panels" className="studio-tabs" ref={tabStrip}>
          {tabs.map(([value, label]) => <button key={value} role="tab" type="button" aria-selected={tab === value} onClick={() => chooseTab(value)}>{label}</button>)}
        </div>
        <div className="studio-tabpanel" role="tabpanel">
          {tab === "input" && (
            <label className="studio-stdin">Program input, sent to Run program
              <textarea value={stdin} disabled={!draft.ready} onChange={(e) => draft.setStdin(e.target.value)} spellCheck={false} />
            </label>
          )}
          {tab === "problems" && (markers.length === 0
            ? <p className="app-muted">No problems reported. {language === "javascript" ? "" : "The editor has no live checker for this language; errors appear here after Run program."}</p>
            : <ul className="studio-problems">{markers.map((m, i) => (
              <li key={i}><button type="button" onClick={() => reveal(m)} data-severity={SEVERITY[m.severity]}><span>{SEVERITY[m.severity]}</span>{m.message}<small>Ln {m.startLineNumber}, Col {m.startColumn} · {m.owner === "runtime" ? "from program output" : m.owner}</small></button></li>
            ))}</ul>)}
          {tab === "history" && (
            past === null ? <p className="app-muted">Loading submissions…</p>
              : typeof past === "string" ? <p className="app-alert" role="alert">Could not load submissions: {past} <Button onClick={refreshHistory}>Try again</Button></p>
              : past.length === 0 ? <p className="app-muted">No runs or submissions yet.</p>
              : <ul className="studio-history">{past.map((row) => (
                <li key={row.id}>
                  <span data-verdict={row.verdict ?? row.status}>{(row.verdict ?? row.status).toLowerCase().replaceAll("_", " ")}</span>
                  <small>{row.kind === "SUBMIT" ? "submit" : "run"} · {row.language.toLowerCase()} · {row.passedTests !== null && row.totalTests !== null ? `${row.passedTests}/${row.totalTests} tests · ` : ""}{new Date(row.createdAt).toLocaleString()}{row.runtimeMs !== null ? ` · ${row.runtimeMs} ms` : ""}</small>
                  {!readOnly && <Button variant="quiet" onClick={() => restore(row)}>{replace === row.id ? "Replace editor text?" : "Load code"}</Button>}
                </li>
              ))}</ul>
          )}
          {extraTabs?.map((t) => tab === t.id && <div key={t.id} className="studio-extra">{t.render({ code, language, selection, result, ready: draft.ready, show: () => chooseTab(t.id) })}</div>)}
          {tab === "output" && (
            <div className="studio-output" role="status">
              {ran && <p className="studio-prompt">$ {ran}</p>}
              {note && <p>{note}</p>}
              {!user && <SignedIn what={signedInWhat}>{null}</SignedIn>}
              {result && <OutcomeView result={result} />}
              {review && <><strong>AI review (not a verdict)</strong><pre>{review}</pre></>}
              {!ran && !note && !result && user && <p className="app-muted">Run the program or the tests to see output here.</p>}
            </div>
          )}
        </div>
      </div>
      <div className="studio-status" role="status">
        <span>Ln {cursor.line}, Col {cursor.column}</span><span>Spaces: {prefs.tabSize}</span><span>{LANGUAGES.find((l) => l.value === language)?.label}</span>
        <span className="os-spacer" />
        <button type="button" onClick={() => setTab("problems")} data-state={errors ? "error" : warnings ? "warning" : "ok"}>{errors ? `${errors} error${errors > 1 ? "s" : ""}` : warnings ? `${warnings} warning${warnings > 1 ? "s" : ""}` : "No problems"}</button>
        <span>Autosaved</span>
      </div>
    </section>
  );
}

/** A verdict and exactly what the server chose to return. Graded submissions carry counts only, never test data. */
export function OutcomeView({ result }: { result: Outcome }) {
  const verdict = result.verdict ?? result.status ?? "";
  const counts = result.totalTests !== undefined && result.totalTests !== null ? ` · ${result.passedTests ?? 0} of ${result.totalTests} ${result.kind === "SUBMIT" ? "tests" : "visible tests"}` : "";
  const body = result.stdout || result.exception || result.stderr || result.compileOutput || "";
  return (
    <>
      <strong data-verdict={verdict}>{verdict.replaceAll("_", " ")}{counts}{result.runtimeMs ? ` · ${result.runtimeMs} ms` : ""}</strong>
      {result.tests && result.tests.length > 0 && (
        <ul className="studio-tests" aria-label="Test results">{result.tests.map((t) => <li key={t.position} data-verdict={t.verdict}>Test {t.position}: {t.verdict}</li>)}</ul>
      )}
      {body ? <pre>{body}</pre> : !result.tests?.length && <pre>No output</pre>}
      {result.compileOutput && result.stdout && <pre>{result.compileOutput}</pre>}
    </>
  );
}
