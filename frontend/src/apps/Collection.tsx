import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { setCode, setLanguage, readDraft, draftKey } from "../os/drafts/store.ts";
import { adoptGuestItems, newItem, removeItem, saveItem, useItems, type Kind } from "../os/local/collection.ts";
import { Button, EmptyState, TextField } from "../ui";
import { useShell } from "./context.ts";
import { day, useViewState } from "./data.ts";
import { App } from "./parts.tsx";
import { LANGUAGES } from "./languages.ts";

/* Notebook and Snippet Library share storage and editing; they differ in what an item is and can do. */
function Collection({ kind }: { kind: Kind }) {
  const code = kind === "snippets";
  const { owner } = useShell();
  const { id } = useParams();
  const navigate = useNavigate();
  const { items, unsaved } = useItems(kind, owner);
  const [view, setView] = useViewState(kind, { search: "", id: "" });
  const [confirming, setConfirming] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => adoptGuestItems(kind, owner), [kind, owner]);
  if (id && id !== view.id) setView({ ...view, id });

  const needle = view.search.trim().toLowerCase();
  const shown = items.filter((item) => `${item.title} ${item.body} ${item.tag}`.toLowerCase().includes(needle));
  const current = items.find((item) => item.id === (id ?? view.id));
  const open = (next: string) => { setView({ ...view, id: next }); setMessage(""); navigate(`/${code ? "snippets" : "notebook"}/${next}`); };
  const create = () => { const item = newItem(code ? { tag: "python" } : {}); saveItem(kind, owner, item); setView({ search: "", id: item.id }); navigate(`/${code ? "snippets" : "notebook"}/${item.id}`); };
  const edit = (patch: Partial<NonNullable<typeof current>>) => saveItem(kind, owner, { ...current!, ...patch, updatedAt: Date.now() });
  const remove = () => { removeItem(kind, owner, current!.id); setConfirming(""); setView({ ...view, id: "" }); navigate(`/${code ? "snippets" : "notebook"}`); };

  /* appends, so whatever is already in the scratchpad survives */
  function toScratchpad() {
    const key = draftKey(owner, "scratch");
    const language = current!.tag;
    const before = readDraft(key).codes[language] ?? "";
    setCode(key, "Scratchpad", language, before ? `${before}\n\n${current!.body}` : current!.body, "");
    setLanguage(key, "Scratchpad", language);
    navigate("/studio");
  }

  return (
    <App name={kind} title={code ? "Snippet Library" : "Notebook"} meta="Stored only in this browser." actions={<Button variant="primary" onClick={create}>{code ? "New snippet" : "New note"}</Button>}>
      {unsaved && <p className="app-alert" role="alert">This browser can't store these. Copy anything important before closing the tab.</p>}
      {items.length === 0 ? <EmptyState icon={code ? "snippet" : "notebook"} title={code ? "No snippets yet" : "No notes yet"} description={code ? "Save code from Code Studio, or add one here." : "Keep patterns, mistakes and reminders here."} /> : (
        <div className="app-split" data-open={current ? "true" : undefined}>
          <div className="collection-index">
            <TextField label="Search" icon="search" type="search" value={view.search} onChange={(e) => setView({ ...view, search: e.target.value })} />
            <ul className="app-list" aria-label={code ? "Snippets" : "Notes"}>{shown.map((item) => (
              <li key={item.id}><button type="button" aria-pressed={item.id === current?.id} onClick={() => open(item.id)}>
                <span>{item.title || "Untitled"}</span><small>{code ? item.tag : item.updatedAt ? day(new Date(item.updatedAt).toISOString()) : ""}</small>
              </button></li>
            ))}</ul>
            {shown.length === 0 && <p className="app-muted">Nothing matches.</p>}
          </div>
          {current ? (
            <div className="collection-editor" key={current.id}>
              <input className="collection-title" aria-label="Title" value={current.title} placeholder="Title" onChange={(e) => edit({ title: e.target.value })} />
              {code
                ? <label className="app-select">Language<select value={current.tag} onChange={(e) => edit({ tag: e.target.value })}>{LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}</select></label>
                : <input aria-label="Tag" className="collection-tag" value={current.tag} placeholder="Tag, for example: two pointers" onChange={(e) => edit({ tag: e.target.value })} />}
              <textarea aria-label={code ? "Code" : "Note"} value={current.body} onChange={(e) => edit({ body: e.target.value })} spellCheck={!code} placeholder={code ? "Paste or type code" : "Write here"} />
              <div className="os-row">
                {code && <Button onClick={() => void navigator.clipboard.writeText(current.body).then(() => setMessage("Copied."), () => setMessage("The browser blocked copying."))}>Copy</Button>}
                {code && <Button onClick={toScratchpad} disabled={!current.body}>Add to scratchpad</Button>}
                {confirming === current.id
                  ? <><Button variant="danger" onClick={remove}>Confirm delete</Button><Button variant="quiet" onClick={() => setConfirming("")}>Keep</Button></>
                  : <Button variant="quiet" onClick={() => setConfirming(current.id)}>Delete</Button>}
                <span className="app-muted" role="status">{message || (unsaved ? "Not stored" : "Saved")}</span>
              </div>
            </div>
          ) : <p className="app-muted collection-hint">Choose {code ? "a snippet" : "a note"} to edit it.</p>}
        </div>
      )}
    </App>
  );
}

export const Notebook = () => <Collection kind="notes" />;
export const Snippets = () => <Collection kind="snippets" />;
