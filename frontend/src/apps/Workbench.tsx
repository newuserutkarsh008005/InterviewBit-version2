import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Editor, { type Monaco, type OnMount } from "@monaco-editor/react";
import { editorChanged, editorClosed, editorOpened, tracked } from "../os/activity/bus.ts";
import { useDraft } from "../os/drafts/useDraft.ts";
import { newItem, saveItem } from "../os/local/collection.ts";
import { newKey, type Outcome, type Submission } from "../services/learning.ts";
import { Button, Icon, Kbd, Popover, SegmentedControl, Splitter, Switch } from "../ui";
import { useShell } from "./context.ts";
import { LANGUAGES } from "./languages.ts";
import { SignedIn } from "./parts.tsx";
import { EXTENSION, enclosingSymbol, parseRuntimeErrors } from "./studioTools.ts";

const stamp = () => new Date().toLocaleTimeString([], { hour12: false });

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
export function Workbench({ draftId, draftLabel, title, starterCode, runner, locked, signedInWhat = "run results", history, extraActions, extraTabs, onDone, readOnlyReason, judgedOnly, inputHint, languages }: {
  draftId: string | undefined; draftLabel: string; title: string; starterCode: Record<string, string> | undefined; runner: Runner;
  /** Why running is paused (for example an interview that has not started). Editing stays possible unless `readOnlyReason` is set. */
  locked?: string; signedInWhat?: string; history?: { load: () => Promise<Submission[]>; key: string };
  extraActions?: (ctx: { code: string; language: string; busy: string; work: (label: string, task: () => Promise<void>) => Promise<void>; setReview: (text: string) => void }) => ReactNode;
  /** Extra panels beside Output and Problems, for example the AI assistant. */
  extraTabs?: ExtraTab[];
  onDone?: (kind: "tests" | "submit" | "run", outcome: Outcome) => void; readOnlyReason?: string;
  /** Interview and practice grading accepts only these languages. */
  judgedOnly?: boolean;
  /** What the problem's signature says about its input, shown in the Input tab. */
  inputHint?: string;
  /** Limits the language menu, for example to Python in an OPPE mock. Every language when left out. */
  languages?: string[];
}) {
  const { owner, user, mobile, look, updateLook, theme } = useShell();
  const prefs = look.editor;
  const split = look.studio;
  const reduceMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  // The preferred language only applies if this problem has a starter for it; otherwise the first language it does have one for.
  const provided = starterCode ? Object.keys(starterCode) : [];
  const fallback = !starterCode || starterCode[prefs.language] !== undefined || !provided.length ? prefs.language : (["python", "javascript"].find((l) => provided.includes(l)) ?? provided[0]!);
  const draft = useDraft(draftId, draftLabel, fallback);
  const { stdin } = draft;
  const language = languages && !languages.includes(draft.language) ? languages[0]! : draft.language;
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
  const [ranAt, setRanAt] = useState("");
  const [cw, setCw] = useState(0);
  const [copied, setCopied] = useState("");
  const consoleBox = useRef<HTMLDivElement>(null);
  const mainBox = useRef<HTMLDivElement>(null);
  const roomy = useRef(0.3);
  const [past, setPast] = useState<Submission[] | string | null>(null);
  const [replace, setReplace] = useState("");
  const [selection, setSelection] = useState<EditorSelection | null>(null);
  // Python and JavaScript always; C++, Java and C wherever the problem provides a typed version of the function.
  const testable = language === "python" || language === "javascript" || (starterCode?.[language] !== undefined);
  const readOnly = !!readOnlyReason;
  const column = useRef<HTMLDivElement>(null);
  // side-by-side input and output need room; below this width they stay separate tabs
  useEffect(() => {
    const box = column.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => setCw(box.clientWidth));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);
  const tabStrip = useRef<HTMLDivElement>(null);
  // on a narrow screen the strip scrolls, so the chosen tab is brought into view
  useEffect(() => { tabStrip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ inline: "nearest", block: "nearest" }); }, [tab]);
  const editor = useRef<Parameters<OnMount>[0] | null>(null);
  const monaco = useRef<Monaco | null>(null);
  const glyphs = useRef<{ clear: () => void } | null>(null);
  const handlers = useRef({ run: () => {}, tests: () => {}, submit: () => {}, keep: () => {}, ask: () => {}, panel: () => {}, prefs, open: true });
  const updateLookRef = useRef(updateLook);
  updateLookRef.current = updateLook;
  const file = `solution.${EXTENSION[language] ?? "txt"}`;
  const stop = !user || !!busy || !!locked || readOnly || !code.trim();
  const choices = languages ? LANGUAGES.filter((l) => languages.includes(l.value)) : LANGUAGES;

  async function work(label: string, task: () => Promise<void>) {
    setBusy(label); setNote(""); setResult(null); setReview(""); setTab("output"); if (!look.studio.open) updateLook({ studio: { open: true } });
    try { await task(); } catch (error) { setNote((error as Error).message); } finally { setBusy(""); }
  }
  const refreshHistory = () => { if (history) history.load().then(setPast, (error: Error) => setPast(error.message)); };
  useEffect(() => { setPast(null); if (history && user) refreshHistory(); }, [history?.key, user?.id]);

  const finish = (kind: "tests" | "submit" | "run", outcome: Outcome) => { setResult(outcome); onDone?.(kind, outcome); refreshHistory(); };
  const runProgram = () => work("run", async () => {
    setRan(`run ${file}`); setRanAt(stamp());
    const outcome = await tracked("run", draftLabel || null, () => runner.program!({ language, sourceCode: code, stdin }));
    finish("run", outcome);
    const model = editor.current?.getModel();
    if (model && monaco.current) {
      const found = parseRuntimeErrors([outcome.exception, outcome.stderr, outcome.stdout].filter(Boolean).join("\n"), language, model.getLineCount());
      monaco.current.editor.setModelMarkers(model, "runtime", found.map((m) => ({ severity: monaco.current!.MarkerSeverity.Error, message: m.message, startLineNumber: m.line, endLineNumber: m.line, startColumn: 1, endColumn: model.getLineMaxColumn(m.line) })));
    }
  });
  const runTests = () => work("tests", async () => {
    setRan(`test ${file}`); setRanAt(stamp());
    const outcome = await tracked("tests", draftLabel || null, () => runner.tests!({ language, sourceCode: code, key: newKey() }));
    finish("tests", outcome);
    // an older server ignores the question and just runs the program
    if (outcome.totalTests === undefined && outcome.totalTests !== null && !outcome.tests) setNote("This server ran your program but not the tests.");
  });
  const submit = () => work("submit", async () => {
    setRan(`submit ${file}`); setRanAt(stamp());
    const sent = code;
    const outcome = await tracked("submit", draftLabel || null, () => runner.submit!({ language, sourceCode: sent, key: newKey() }));
    draft.markSubmitted(language, sent);
    finish("submit", outcome);
  });
  /** Extra panels (the AI assistant) need room to read, so opening one gives the panel at least half the column. */
  const chooseTab = (id: string) => {
    setTab(id);
    if (!look.studio.open) updateLook({ studio: { open: true } });
    // the assistant needs room to read
    if (extraTabs?.some((t) => t.id === id)) { if (side && look.studio.side < 0.45) updateLook({ studio: { side: 0.5 } }); else if (!side && look.studio.panel < 0.5) updateLook({ studio: { panel: 0.55 } }); }
  };
  const keep = () => { saveItem("snippets", owner, newItem({ title, body: code, tag: language })); setNote("Saved to the Snippet Library."); };
  handlers.current = {
    run: () => { if (runner.program && !stop) void runProgram(); },
    tests: () => { if (runner.tests && !stop && testable) void runTests(); },
    submit: () => { if (runner.submit && !stop && testable) void submit(); },
    keep, prefs, open: split.open,
    ask: () => { const assistant = extraTabs?.find((t) => t.id === "assistant"); if (assistant) chooseTab(assistant.id); },
    panel: () => updateLookRef.current({ studio: { open: !handlers.current.open } }),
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
    editorOpened();
    instance.onDidDispose(editorClosed);
    instance.onDidChangeModelContent((event) => { if (!event.isFlush) editorChanged(); const model = instance.getModel(); if (model) api2.editor.setModelMarkers(model, "runtime", []); });
    const action = (id: string, label: string, keybindings: number[], run: () => void) => instance.addAction({ id, label, keybindings, contextMenuGroupId: "navigation", run });
    action("ibos.run", "Run program", [api2.KeyMod.CtrlCmd | api2.KeyCode.Enter], () => (runner.program ? handlers.current.run() : handlers.current.tests()));
    action("ibos.tests", "Run tests", [api2.KeyMod.CtrlCmd | api2.KeyMod.Shift | api2.KeyCode.Enter], () => handlers.current.tests());
    action("ibos.submit", "Submit solution", [api2.KeyMod.CtrlCmd | api2.KeyMod.Alt | api2.KeyCode.Enter], () => handlers.current.submit());
    action("ibos.panel", "Show or hide the output panel", [api2.KeyMod.CtrlCmd | api2.KeyCode.KeyJ], () => handlers.current.panel());
    action("ibos.save", "Save as snippet", [api2.KeyMod.CtrlCmd | api2.KeyCode.KeyS], () => handlers.current.keep());
    if (extraTabs?.some((t) => t.id === "assistant")) action("ibos.ask", "Ask the AI assistant about this", [api2.KeyMod.CtrlCmd | api2.KeyMod.Alt | api2.KeyCode.KeyA], () => handlers.current.ask());
    action("ibos.minimap", "Toggle minimap", [], () => updateLookRef.current({ editor: { minimap: !handlers.current.prefs.minimap } }));
    action("ibos.wrap", "Toggle word wrap", [api2.KeyMod.Alt | api2.KeyCode.KeyZ], () => updateLookRef.current({ editor: { wordWrap: !handlers.current.prefs.wordWrap } }));
  };

  const defineThemes = (api2: Monaco) => {
    // one restrained palette: icy keywords, soft green strings, amber numbers, quiet comments. No purple.
    const rules = (c: Record<"keyword" | "string" | "number" | "comment" | "type" | "fn" | "op", string>) => [
      { token: "comment", foreground: c.comment, fontStyle: "italic" }, { token: "keyword", foreground: c.keyword }, { token: "keyword.control", foreground: c.keyword },
      { token: "string", foreground: c.string }, { token: "string.escape", foreground: c.number }, { token: "number", foreground: c.number }, { token: "number.float", foreground: c.number },
      { token: "type", foreground: c.type }, { token: "type.identifier", foreground: c.type }, { token: "predefined", foreground: c.fn }, { token: "delimiter", foreground: c.op }, { token: "operator", foreground: c.op },
    ];
    api2.editor.defineTheme("obsidian-dark", { base: "vs-dark", inherit: true, rules: rules({ keyword: "8FDCEB", string: "A6D8A0", number: "E6C07B", comment: "7D8A98", type: "9CC4E4", fn: "DCE3EA", op: "9AA7B4" }), colors: {
      "editor.background": "#0b0e11", "editor.foreground": "#d6dde4", "editorCursor.foreground": "#8fdceb", "editor.selectionBackground": "#8fdceb33", "editor.inactiveSelectionBackground": "#8fdceb1a",
      "editor.lineHighlightBackground": "#ffffff08", "editor.lineHighlightBorder": "#00000000", "editorLineNumber.foreground": "#6f7c8a", "editorLineNumber.activeForeground": "#8fdceb", "editorGutter.background": "#0b0e11",
      "editorIndentGuide.background1": "#ffffff14", "editorIndentGuide.activeBackground1": "#8fdceb55", "editorBracketMatch.background": "#8fdceb22", "editorBracketMatch.border": "#8fdceb66",
      "editorWhitespace.foreground": "#ffffff1f", "scrollbarSlider.background": "#8fdceb1f", "scrollbarSlider.hoverBackground": "#8fdceb40", "minimap.background": "#0b0e11" } });
    api2.editor.defineTheme("obsidian-light", { base: "vs", inherit: true, rules: rules({ keyword: "0A6F82", string: "2F7A3D", number: "9A5B00", comment: "66727F", type: "1D5C8C", fn: "1F2A33", op: "55606B" }), colors: {
      "editor.background": "#fbfcfd", "editor.foreground": "#1f2a33", "editorCursor.foreground": "#0a6f82", "editor.selectionBackground": "#0a6f8233", "editor.inactiveSelectionBackground": "#0a6f821a",
      "editor.lineHighlightBackground": "#0a1a2208", "editor.lineHighlightBorder": "#00000000", "editorLineNumber.foreground": "#66727f", "editorLineNumber.activeForeground": "#0a6f82", "editorGutter.background": "#fbfcfd",
      "editorIndentGuide.background1": "#0a1a2214", "editorIndentGuide.activeBackground1": "#0a6f8255", "editorBracketMatch.background": "#0a6f8222", "editorBracketMatch.border": "#0a6f8266",
      "editorWhitespace.foreground": "#0a1a2224", "scrollbarSlider.background": "#0a6f821f", "scrollbarSlider.hoverBackground": "#0a6f8240", "minimap.background": "#fbfcfd" } });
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
  const fileList = [...new Set([language, ...draft.files])].filter((l) => LANGUAGES.some((x) => x.value === l)).sort((a, b) => LANGUAGES.findIndex((x) => x.value === a) - LANGUAGES.findIndex((x) => x.value === b));
  const showInput = !!runner.program;
  // beside the editor when the column is wide enough, otherwise underneath
  const side = cw >= 720 && !mobile;
  const wide = cw >= 640;
  const inline = wide && showInput && !side;
  const open = split.open;
  const setOpen = (next: boolean) => updateLook({ studio: { open: next } });
  const shown = tab === "input" && inline ? "output" : tab;
  const runtimeErrors = useMemo(() => (result ? parseRuntimeErrors([result.exception, result.stderr, result.stdout].filter(Boolean).join("\n"), language, Math.max(1, code.split("\n").length)) : []), [result, language, code]);
  const outputText = [ran && `$ ${ran}`, note, result && [result.verdict ?? result.status, result.compileOutput, result.exception, result.stderr, result.stdout].filter(Boolean).join("\n"), review].filter(Boolean).join("\n");
  const clearOutput = () => { setResult(null); setNote(""); setRan(""); setReview(""); const model = editor.current?.getModel(); if (model && monaco.current) monaco.current.editor.setModelMarkers(model, "runtime", []); };
  const copyOutput = async () => { try { await navigator.clipboard.writeText(outputText); setCopied("Copied"); } catch { setCopied("Copy is not allowed here"); } setTimeout(() => setCopied(""), 2000); };
  const key = side ? "side" : "panel";
  const current = side ? split.side : split.panel;
  const expanded = current >= (side ? 0.5 : 0.6);
  const toggleExpand = () => { if (expanded) updateLook({ studio: { [key]: roomy.current } }); else { roomy.current = current; updateLook({ studio: { [key]: side ? 0.55 : 0.65 } }); } };
  const tabs: Array<[Tab, string]> = [["output", "Output"], ...(showInput && !inline ? [["input", "Input"] as [Tab, string]] : []), ["problems", `Problems${markers.length ? ` (${markers.length})` : ""}`], ...(history ? [["history", "Submissions"] as [Tab, string]] : [])];

  return (
    <section ref={column} className="studio-code" aria-label="Editor" data-wide={wide}>
      <div className="studio-bar">
        <label className="studio-language"><span className="os-sr-only">Language</span>
          <select value={language} disabled={!draft.ready || readOnly} onChange={(e) => { draft.setLanguage(e.target.value); setResult(null); }}>
            {choices.map((l) => <option key={l.value} value={l.value}>{l.label} (.{EXTENSION[l.value]}){l.value === "python" || l.value === "javascript" || starterCode?.[l.value] !== undefined ? " · graded" : ""}{starterCode && starterCode[l.value] === undefined ? " · no starter" : ""}</option>)}
          </select>
        </label>
        <span className="os-spacer" />
        <Button variant="quiet" onClick={keep} disabled={!code.trim()} title="Save as snippet (Ctrl/⌘ S)">Save snippet</Button>
        {user && extraActions?.({ code, language, busy, work, setReview })}
        <span className="studio-run" role="group" aria-label="Run">
          {runner.program && <Button onClick={() => void runProgram()} disabled={stop} title="Run program (Ctrl/⌘ Enter)"><Icon name="play" />{busy === "run" ? "Running…" : "Run program"}</Button>}
          {runner.tests && <Button onClick={() => void runTests()} disabled={stop || !testable} title={testable ? "Run the visible tests (Ctrl/⌘ Shift Enter)" : "This problem has no version of the function in this language"}><Icon name="flask" />{busy === "tests" ? "Testing…" : "Run tests"}</Button>}
          {runner.submit && <Button variant="primary" onClick={() => void submit()} disabled={stop || !testable} title={testable ? "Submit for grading (Ctrl/⌘ Alt Enter)" : "This problem has no version of the function in this language"}><Icon name="send" />{busy === "submit" ? "Submitting…" : "Submit"}</Button>}
        </span>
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
              <div><dt>Show or hide output</dt><dd><Kbd>Ctrl/⌘</Kbd> <Kbd>J</Kbd></dd></div>
              <div><dt>Save snippet</dt><dd><Kbd>Ctrl/⌘</Kbd> <Kbd>S</Kbd></dd></div>
              <div><dt>Word wrap</dt><dd><Kbd>Alt</Kbd> <Kbd>Z</Kbd></dd></div>
              <div><dt>All commands</dt><dd><Kbd>F1</Kbd></dd></div>
            </dl>
          </div>
        </Popover>
      </div>
      {locked && <p className="app-notice" role="status">{locked}</p>}
      {readOnlyReason && <p className="app-notice" role="status">{readOnlyReason}</p>}
      <div className="studio-main" ref={mainBox} data-layout={side ? "side" : "stack"} data-open={open}>
      <div className="studio-ide">
        {!testable && starterCode && <p className="app-muted studio-note">This problem has no {LANGUAGES.find((l) => l.value === language)?.label} version of its function, so Run tests and Submit are available in Python and JavaScript.</p>}
        <div role="tablist" aria-label="Files" className="studio-files">
          {fileList.map((l) => {
            const changed = !!runner.submit && draft.changedSince(l);
            return (
              <button key={l} type="button" role="tab" className="studio-file" aria-selected={l === language} disabled={!draft.ready || readOnly}
                title={changed ? "Changed since your last submission. Saved in this browser." : `solution.${EXTENSION[l] ?? "txt"}`}
                onClick={() => { if (l !== language) { draft.setLanguage(l); setResult(null); } }}>
                <Icon name="file" />solution.{EXTENSION[l] ?? "txt"}
                {changed && <span className="studio-dot" role="img" aria-label="Changed since your last submission" />}
              </button>
            );
          })}
        </div>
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
              fontSize: mobile ? Math.max(16, prefs.fontSize) : prefs.fontSize, lineHeight: Math.round((mobile ? Math.max(16, prefs.fontSize) : prefs.fontSize) * 1.6),
              fontFamily: '"Geist Mono Variable", ui-monospace, "SF Mono", Menlo, monospace', fontLigatures: false,
              minimap: { enabled: prefs.minimap && !mobile }, lineNumbers: prefs.lineNumbers ? "on" : "off", lineNumbersMinChars: 3, lineDecorationsWidth: 8, wordWrap: prefs.wordWrap ? "on" : "off",
              tabSize: prefs.tabSize, insertSpaces: true, detectIndentation: false,
              stickyScroll: { enabled: prefs.stickyScroll }, glyphMargin: true, folding: true, showFoldingControls: "mouseover", bracketPairColorization: { enabled: true }, matchBrackets: "always",
              guides: { indentation: true, highlightActiveIndentation: true, bracketPairs: false },
              automaticLayout: true, readOnly: !draft.ready || readOnly, scrollBeyondLastLine: false, smoothScrolling: !reduceMotion, cursorSmoothCaretAnimation: reduceMotion ? "off" : "on", cursorBlinking: reduceMotion ? "solid" : "smooth",
              padding: { top: 10, bottom: 10 }, renderWhitespace: "selection", renderLineHighlight: "line", accessibilitySupport: "auto", fixedOverflowWidgets: true,
              overviewRulerBorder: false, hideCursorInOverviewRuler: true, scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false }, suggest: { preview: true },
            }} />
        </div>
      </div>
      {open && (side
        ? <Splitter orientation="vertical" fromEnd label="Resize output panel" value={split.side} min={0.2} max={0.6} containerRef={mainBox} onChange={(next) => updateLook({ studio: { side: next } })} />
        : <Splitter orientation="horizontal" fromEnd label="Resize output panel" value={split.panel} min={0.12} max={0.7} containerRef={mainBox} onChange={(panel) => updateLook({ studio: { panel } })} />)}
      {!open && side && (
        <button type="button" className="studio-rail" aria-expanded="false" onClick={() => setOpen(true)} title="Show the output panel (Ctrl/⌘ J)">
          <Icon name="chevronDown" /><span>Output</span>{result && <i data-verdict={result.verdict ?? result.status ?? ""} aria-hidden="true" />}
        </button>
      )}
      <div className="studio-panel" hidden={!open && side} data-open={open} style={open ? { flexBasis: `${(side ? split.side : split.panel) * 100}%` } : undefined}>
        <div className="studio-panel-head">
          <div role="tablist" aria-label="Panels" className="studio-tabs" ref={tabStrip}>
            {tabs.map(([value, label]) => <button key={value} role="tab" type="button" aria-selected={shown === value} onClick={() => chooseTab(value)}>{label}</button>)}
          </div>
          <span className="os-spacer" />
          {result && shown === "output" && <span className="studio-chip" data-verdict={result.verdict ?? result.status ?? ""}>{(result.verdict ?? result.status ?? "").toLowerCase().replaceAll("_", " ")}{result.runtimeMs ? ` · ${result.runtimeMs} ms` : ""}</span>}
          {shown === "output" && (result || note || ran) && (
            <>
              <button type="button" className="studio-tool" onClick={() => void copyOutput()} title="Copy the output" aria-label="Copy output"><Icon name="copy" /><span>{copied || "Copy"}</span></button>
              <button type="button" className="studio-tool" onClick={clearOutput} title="Clear the output" aria-label="Clear output"><Icon name="trash" /><span>Clear</span></button>
            </>
          )}
          <button type="button" className="studio-tool" onClick={toggleExpand} aria-pressed={expanded} aria-label={expanded ? "Restore panel size" : "Expand panel"} title={expanded ? "Restore the panel size" : "Give the panel more room"}><Icon name={expanded ? "restore" : "maximize"} /><span>{expanded ? "Restore" : "Expand"}</span></button>
          <button type="button" className="studio-tool" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? "Collapse panel" : "Show panel"} title={open ? "Hide the panel (Ctrl/⌘ J)" : "Show the panel (Ctrl/⌘ J)"}><Icon name="chevronDown" data-flip={open ? "down" : "up"} /><span>{open ? "Collapse" : "Show"}</span></button>
          {!!extraTabs?.length && (
            <div role="tablist" aria-label="Help panels" className="studio-tabs studio-tabs-extra">
              {extraTabs.map((t) => <button key={t.id} role="tab" type="button" aria-selected={shown === t.id} onClick={() => chooseTab(t.id)}>{t.label}</button>)}
            </div>
          )}
        </div>
        <div className="studio-tabpanel" role="tabpanel" data-console={shown === "output" && inline ? "" : undefined}>
          {shown === "input" && (
            <label className="studio-stdin">{inputHint && <p className="app-muted">{inputHint}</p>}Program input, sent to Run program
              <textarea value={stdin} disabled={!draft.ready} onChange={(e) => draft.setStdin(e.target.value)} spellCheck={false} />
            </label>
          )}
          {shown === "problems" && (markers.length === 0
            ? <p className="app-muted">No problems reported. {language === "javascript" ? "" : "The editor has no live checker for this language; errors appear here after you run the code."}</p>
            : <ul className="studio-problems">{markers.map((m, i) => (
              <li key={i}><button type="button" onClick={() => reveal(m)} data-severity={SEVERITY[m.severity]}><span>{SEVERITY[m.severity]}</span>{m.message}<small>Ln {m.startLineNumber}, Col {m.startColumn} · {m.owner === "runtime" ? "from program output" : m.owner}</small></button></li>
            ))}</ul>)}
          {shown === "history" && (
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
          {extraTabs?.map((t) => shown === t.id && <div key={t.id} className="studio-extra">{t.render({ code, language, selection, result, ready: draft.ready, show: () => chooseTab(t.id) })}</div>)}
          {shown === "output" && (
            <div className="studio-console" ref={consoleBox}>
              {inline && (
                <>
                  <label className="studio-stdin" style={{ flexBasis: `${split.input * 100}%` }}><span className="studio-pane-title">Input · sent to Run program</span>
                    <textarea value={stdin} disabled={!draft.ready} onChange={(e) => draft.setStdin(e.target.value)} spellCheck={false} placeholder="Text the program reads from standard input" />
                  </label>
                  <Splitter orientation="vertical" label="Resize input pane" value={split.input} min={0.15} max={0.6} containerRef={consoleBox} onChange={(input) => updateLook({ studio: { input } })} />
                </>
              )}
              <div className="studio-output" role="status">
                {inline && <span className="studio-pane-title">Output</span>}
                {ran && <p className="studio-prompt">$ {ran}{ranAt && <small> · {ranAt}</small>}</p>}
                {busy && <p className="studio-busy">{busy === "run" ? "Running your program…" : busy === "tests" ? "Running the tests…" : "Submitting for grading…"}</p>}
                {note && <p>{note}</p>}
                {!user && <SignedIn what={signedInWhat}>{null}</SignedIn>}
                {result && <OutcomeView result={result} jumps={runtimeErrors} onJump={(line) => reveal({ owner: "runtime", severity: 8, message: "", startLineNumber: line, startColumn: 1 })} />}
                {review && <><strong>AI review (not a verdict)</strong><pre>{review}</pre></>}
                {!ran && !note && !result && !busy && user && <p className="app-muted">Run the program or the tests to see output here.</p>}
              </div>
            </div>
          )}
        </div>
      </div>
      </div>
      <div className="studio-status" role="status">
        <span>Ln {cursor.line}, Col {cursor.column}</span>{selection && <span>{selection.endLine - selection.startLine + 1} line{selection.endLine > selection.startLine ? "s" : ""} selected</span>}<span>Spaces: {prefs.tabSize}</span><span>{LANGUAGES.find((l) => l.value === language)?.label}</span>
        <span className="os-spacer" />
        <button type="button" onClick={() => setTab("problems")} data-state={errors ? "error" : warnings ? "warning" : "ok"}>{errors ? `${errors} error${errors > 1 ? "s" : ""}` : warnings ? `${warnings} warning${warnings > 1 ? "s" : ""}` : "No problems"}</button>
        <span title="Your code is saved in this browser as you type">Autosaved</span>
      </div>
    </section>
  );
}

const TONE: Record<string, "ok" | "bad"> = { ACCEPTED: "ok", PASSED: "ok", COMPLETED: "ok", WRONG_ANSWER: "bad", RUNTIME_ERROR: "bad", COMPILATION_ERROR: "bad", TIME_LIMIT_EXCEEDED: "bad", MEMORY_LIMIT_EXCEEDED: "bad", FAILED: "bad", ERROR: "bad" };
const toneOf = (verdict: string): "ok" | "bad" | "plain" => TONE[verdict.toUpperCase().replaceAll(" ", "_")] ?? "plain";

/** A verdict and exactly what the server chose to return, in labelled blocks. Graded submissions carry counts and, in practice, the first failed test. */
function failedBlocks(failed: Outcome["failedTest"]) {
  if (!failed) return [];
  const input = failed.input && typeof failed.input === "object" && !Array.isArray(failed.input)
    ? Object.entries(failed.input).map(([name, value]) => `${name} = ${JSON.stringify(value)}`).join("\n")
    : JSON.stringify(failed.input);
  return [
    { label: `Failed test ${failed.position}: input`, text: input, bad: false },
    ...(failed.error ? [{ label: "Error on this test", text: failed.error, bad: true }] : []),
    ...(failed.actual !== undefined ? [{ label: "Your output", text: JSON.stringify(failed.actual), bad: true }] : []),
    { label: "Expected output", text: JSON.stringify(failed.expected), bad: false }
  ];
}

export function OutcomeView({ result, jumps, onJump }: { result: Outcome; jumps?: Array<{ line: number; message: string }>; onJump?: (line: number) => void }) {
  const verdict = result.verdict ?? result.status ?? "";
  const tone = toneOf(verdict);
  const counts = result.totalTests !== undefined && result.totalTests !== null ? ` · ${result.passedTests ?? 0} of ${result.totalTests} ${result.kind === "SUBMIT" ? "tests" : "visible tests"}` : "";
  const failureText = [...new Set([result.exception, result.stderr].filter((t): t is string => !!t))].join("\n");
  const blocks: Array<{ label: string; text: string; bad: boolean }> = [
    ...(result.compileOutput ? [{ label: "Compiler output", text: result.compileOutput, bad: tone === "bad" && !result.stdout }] : []),
    ...(failureText ? [{ label: "Error", text: failureText, bad: true }] : []),
    ...(result.stdout ? [{ label: "Standard output", text: result.stdout, bad: false }] : []),
    ...failedBlocks(result.failedTest),
  ];
  return (
    <>
      <div className="studio-verdict" data-tone={tone}>
        <Icon name={tone === "ok" ? "check" : tone === "bad" ? "alert" : "more"} />
        <strong data-verdict={verdict}>{verdict.replaceAll("_", " ")}{counts}{result.runtimeMs ? ` · ${result.runtimeMs} ms` : ""}</strong>
      </div>
      {result.tests && result.tests.length > 0 && (
        <ul className="studio-tests" aria-label="Test results">{result.tests.map((t) => <li key={t.position} data-verdict={t.verdict}><Icon name={toneOf(t.verdict) === "ok" ? "check" : toneOf(t.verdict) === "bad" ? "close" : "more"} />Test {t.position}: {t.verdict}</li>)}</ul>
      )}
      {jumps && jumps.length > 0 && onJump && (
        <p className="studio-jumps">{jumps.map((j) => <button key={j.line} type="button" onClick={() => onJump(j.line)}>Go to line {j.line}</button>)}</p>
      )}
      {blocks.map((b) => (
        <section key={b.label} className="studio-block" data-bad={b.bad}>
          <h3>{b.label}</h3>
          <pre>{b.text}</pre>
        </section>
      ))}
      {!blocks.length && !result.tests?.length && <pre>No output</pre>}
    </>
  );
}
