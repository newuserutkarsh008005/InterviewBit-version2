import { useEffect, useRef, useState } from "react";
import { useQuestions } from "../../apps/data.ts";
import { useShell } from "../../apps/context.ts";
import { Icon, type IconName } from "../../ui";
import { APPS } from "../desktop/apps.ts";
import { useItems } from "../local/collection.ts";
import { rank, type Result } from "./search.ts";
import "./palette.css";

type Entry = Result & { icon: IconName; run: () => void };
type Props = { open: boolean; onClose: () => void; openApp: (id: string) => void; go: (path: string) => void; actions: Array<{ label: string; run: () => void }> };

export function Palette(props: Props) {
  // mounted only while open, so problems are fetched when someone actually searches
  return props.open ? <Search {...props} /> : null;
}

function Search({ onClose, openApp, go, actions }: Props) {
  const { owner } = useShell();
  const questions = useQuestions();
  const notes = useItems("notes", owner).items;
  const snippets = useItems("snippets", owner).items;
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);

  const entries: Entry[] = [
    ...APPS.map((app): Entry => ({ id: `app:${app.id}`, label: app.label, hint: "App", keywords: app.about, icon: app.icon, run: () => openApp(app.id) })),
    ...actions.map((action): Entry => ({ id: `do:${action.label}`, label: action.label, hint: "Action", icon: "chevronRight", run: action.run })),
    ...(questions.data ?? []).map((q): Entry => ({ id: `q:${q.slug}`, label: q.title, hint: "Problem", keywords: `${q.topic?.name} ${q.difficulty}`, icon: "problems", run: () => go(`/studio/${q.slug}`) })),
    ...notes.map((n): Entry => ({ id: `n:${n.id}`, label: n.title || "Untitled", hint: "Note", keywords: `${n.tag} ${n.body.slice(0, 500)}`, icon: "notebook", run: () => go(`/notebook/${n.id}`) })),
    ...snippets.map((s): Entry => ({ id: `s:${s.id}`, label: s.title || "Untitled", hint: "Snippet", keywords: `${s.tag} ${s.body.slice(0, 500)}`, icon: "snippet", run: () => go(`/snippets/${s.id}`) })),
  ];
  const results = rank(entries, query, query ? 40 : APPS.length + actions.length);
  const active = Math.min(index, results.length - 1);
  const choose = (entry: Entry) => {
    // close first, so the dialog's focus restore cannot steal focus from what opens
    dialog.current?.close();
    onClose();
    entry.run();
  };
  useEffect(() => { document.getElementById(`palette-${active}`)?.scrollIntoView({ block: "nearest" }); }, [active]);

  return (
    <dialog ref={dialog} className="os-surface os-palette" data-level="3" aria-label="Search" onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="os-palette-field">
        <Icon name="search" />
        <input autoFocus role="combobox" aria-expanded="true" aria-controls="palette-results" aria-activedescendant={results.length ? `palette-${active}` : undefined}
          aria-label="Search apps, problems, notes and snippets" placeholder="Search apps, problems, notes and snippets" value={query}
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
          <li key={entry.id} id={`palette-${i}`} role="option" aria-selected={i === active} onPointerMove={() => setIndex(i)} onClick={() => choose(entry)}>
            <Icon name={entry.icon} /><span>{entry.label}</span><small>{entry.hint}</small>
          </li>
        ))}
      </ul>
      {!results.length && <p className="os-caption os-pad">Nothing matches.</p>}
      {questions.error && <p className="os-caption os-pad">Problems could not be loaded, so they are not listed.</p>}
    </dialog>
  );
}
