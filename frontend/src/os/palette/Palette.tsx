import { useEffect, useMemo, useRef, useState } from "react";
import { useShell } from "../../apps/context.ts";
import { Icon, Kbd, type IconName } from "../../ui";
import { useSearchable } from "../commands/useSearchable.ts";
import { visibleApps } from "../desktop/apps.ts";
import { readAllNotes, setNotifyPrefs, useNotifications } from "../notify/store.ts";
import { buildActions } from "./actions.ts";
import { loadRecents, pushRecent, saveRecents } from "./recents.ts";
import { rank, type Result } from "./search.ts";
import "./palette.css";

type Entry = Result & { icon: IconName; run: () => void; group: string; shortcut?: string[] };
type Props = { open: boolean; onClose: () => void };

export function Palette(props: Props) {
  // mounted only while open, so problems are fetched when someone actually searches
  return props.open ? <Search {...props} /> : null;
}

function Search({ onClose }: Props) {
  const shell = useShell();
  const { owner, host, look, prefs, dock } = shell;
  const { data, questionsError } = useSearchable();
  const notes = useNotifications(owner);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [recents, setRecents] = useState(() => loadRecents(owner));
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);

  const actionsOnly = query.startsWith(">");
  const text = actionsOnly ? query.slice(1) : query;

  const entries: Entry[] = useMemo(() => {
    const actions = buildActions({
      host, theme: look.theme, focusMode: prefs.focusMode, diagnostics: look.diagnostics, dockHidden: dock.autoHide, glass: prefs.glass === "glass", quiet: notes.prefs.quiet,
      unread: notes.notes.filter((n) => !n.read).length, mobile: shell.mobile,
      set: {
        theme: (theme) => shell.updateLook({ theme }), focusMode: (focusMode) => shell.updatePrefs({ focusMode }), diagnostics: (diagnostics) => shell.updateLook({ diagnostics }),
        dockHidden: (autoHide) => shell.updateDock({ autoHide }), glass: (on) => shell.updatePrefs({ glass: on ? "glass" : "solid" }),
        quiet: (quiet) => setNotifyPrefs(owner, { quiet }), markAllRead: () => readAllNotes(owner),
      },
    }).map((a): Entry => ({ id: a.id, label: a.label, hint: "Action", keywords: a.keywords, icon: a.icon, run: a.run, group: "Actions", shortcut: a.shortcut }));
    if (actionsOnly) return actions;
    const topics = new Map<string, string>();
    for (const q of data.questions) if (q.topic) topics.set(q.topic.slug, q.topic.name);
    return [
      ...visibleApps(shell.user).map((app): Entry => ({ id: `app:${app.id}`, label: app.label, hint: "App", keywords: app.about, icon: app.icon, run: () => host.openApp(app.id), group: "Apps", shortcut: app.key ? ["Ctrl", "Alt", "Shift", String(app.key)] : undefined })),
      ...actions,
      ...[...topics].flatMap(([slug, name]): Entry[] => [
        { id: `topic:${slug}`, label: name, hint: "Topic", keywords: `browse problems ${slug}`, icon: "problems", run: () => host.go(`/questions/by/topic/${slug}`), group: "Topics" },
        { id: `practise:${slug}`, label: `Practise ${name}`, hint: "Practice", keywords: `adaptive session ${slug}`, icon: "practice", run: () => host.go(`/adaptive/new/${slug}`), group: "Topics" },
      ]),
      ...data.questions.map((q): Entry => ({ id: `q:${q.slug}`, label: q.title, hint: "Problem", keywords: `${q.topic?.name ?? ""} ${q.difficulty ?? ""}`, icon: "problems", run: () => host.go(`/studio/${q.slug}`), group: "Problems" })),
      ...data.notes.map((n): Entry => ({ id: `n:${n.id}`, label: n.title || "Untitled", hint: "Note", keywords: `${n.tag} ${n.body.slice(0, 500)}`, icon: "notebook", run: () => host.go(`/notebook/${n.id}`), group: "Notes" })),
      ...data.snippets.map((s): Entry => ({ id: `s:${s.id}`, label: s.title || "Untitled", hint: "Snippet", keywords: `${s.tag} ${s.body.slice(0, 500)}`, icon: "snippet", run: () => host.go(`/snippets/${s.id}`), group: "Snippets" })),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host, data, look, prefs, dock, notes, actionsOnly]);

  const results: Entry[] = useMemo(() => {
    if (text.trim()) return rank(entries, text, 40);
    const byId = new Map(entries.map((e) => [e.id, e]));
    const recent = actionsOnly ? [] : recents.flatMap((id) => (byId.has(id) ? [{ ...byId.get(id)!, group: "Recent" }] : []));
    const rest = entries.filter((e) => (actionsOnly || e.group === "Apps" || e.group === "Actions") && !recent.some((r) => r.id === e.id));
    return [...recent, ...rest].slice(0, 60);
  }, [entries, text, recents, actionsOnly]);

  const active = Math.min(index, results.length - 1);
  const choose = (entry: Entry) => {
    saveRecents(owner, pushRecent(recents, entry.id));
    setRecents((r) => pushRecent(r, entry.id));
    // close first, so the dialog's focus restore cannot steal focus from what opens
    dialog.current?.close();
    onClose();
    entry.run();
  };
  useEffect(() => { document.getElementById(`palette-${active}`)?.scrollIntoView({ block: "nearest" }); }, [active]);

  return (
    <dialog ref={dialog} className="os-surface os-palette" data-level="3" aria-label="Command palette" onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="os-palette-field">
        <Icon name="search" />
        <input autoFocus role="combobox" aria-expanded="true" aria-controls="palette-results" aria-activedescendant={results.length ? `palette-${active}` : undefined}
          aria-label="Search apps, problems, topics, notes and actions" placeholder="Search apps, problems, notes… or type > for actions" value={query}
          onChange={(e) => { setQuery(e.target.value); setIndex(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (results.length) setIndex((active + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
            } else if (e.key === "Enter" && results[active]) { e.preventDefault(); choose(results[active]!); }
          }} />
      </div>
      <ul id="palette-results" role="listbox" aria-label="Results">
        {results.map((entry, i) => (
          <li key={entry.id} id={`palette-${i}`} role="option" aria-selected={i === active} data-group={entry.group} onPointerMove={() => setIndex(i)} onClick={() => choose(entry)}>
            <Icon name={entry.icon} /><span>{entry.label}</span>
            {entry.shortcut && <span className="os-palette-keys" aria-label={`Shortcut: ${entry.shortcut.join(" ")}`}>{entry.shortcut.map((k) => <Kbd key={k}>{k}</Kbd>)}</span>}
            <small>{!text.trim() && entry.group === "Recent" ? `Recent · ${entry.hint}` : entry.hint}</small>
          </li>
        ))}
      </ul>
      {!results.length && <p className="os-caption os-pad">Nothing matches.</p>}
      {questionsError && <p className="os-caption os-pad">Problems could not be loaded, so they are not listed.</p>}
    </dialog>
  );
}
