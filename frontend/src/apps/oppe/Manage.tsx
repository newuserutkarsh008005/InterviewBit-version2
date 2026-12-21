import { useEffect, useState } from "react";
import { api, csrfToken } from "../../api.ts";
import { Button } from "../../ui";
import { useResource } from "../data.ts";
import { Resource } from "../parts.tsx";
import { EXAMS } from "./attempt.ts";

type Listed = { slug: string; title: string; exam: string; kind: string };
type Data = { questions: Listed[]; test: { name: string; startsAt: string; minutes: number; slugs: string[] } | null };

/** A stored time as the value of a date and time input, which is in the admin's own time zone. */
const local = (iso: string) => new Date(Date.parse(iso) - new Date(iso).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

const send = async <T,>(path: string, method: string, body: unknown) =>
  api<T>(path, { method, headers: { "x-csrf-token": await csrfToken() }, body: JSON.stringify(body) });

/** Admin only; the server checks the role on every request here. */
export function Manage({ close }: { close: () => void }) {
  const data = useResource("oppe:admin", () => api<Data>("/oppe/admin"), 0);
  return (
    <section className="oppe-manage">
      <div className="os-row"><Button variant="quiet" onClick={close}>Back to the test</Button></div>
      <Resource state={data} label="the question list">{(loaded) => <Test data={loaded} deleted={data.reload} />}</Resource>
      <NavFeature />
      <AddQuestion added={data.reload} />
    </section>
  );
}

function NavFeature() {
  const [visible, setVisible] = useState<boolean | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => { void api<boolean>("/oppe/nav-feature").then(setVisible).catch((error) => setNote(`Could not load navbar setting: ${(error as Error).message}`)); }, []);
  const change = async (next: boolean) => {
    setNote("Saving…");
    try { const result = await send<{ visible: boolean }>("/oppe/admin/nav-feature", "PUT", { visible: next }); setVisible(result.visible); setNote(result.visible ? "Python OPPE is featured in the navbar." : "Navbar feature hidden."); }
    catch (error) { setNote((error as Error).message); }
  };
  return <section className="oppe-feature-control"><h2>Navbar promotion</h2><p>Show a highlighted Python OPPE link in the navigation bar for everyone.</p><Button variant={visible ? "primary" : "default"} disabled={visible === null} onClick={() => void change(!visible)}>{visible ? "Hide from navbar" : "Show in navbar"}</Button> <span role="status">{note}</span></section>;
}

function Test({ data, deleted }: { data: Data; deleted: () => void }) {
  const [chosen, setChosen] = useState<string[]>(data.test?.slugs ?? []);
  const [minutes, setMinutes] = useState(data.test?.minutes ?? 90);
  const [startsAt, setStartsAt] = useState(data.test ? local(data.test.startsAt) : "");
  const [name, setName] = useState(data.test?.name ?? "");
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState("");
  const remove = async () => {
    try {
      await send("/oppe/admin/test", "DELETE", undefined);
      setName(""); setStartsAt(""); setChosen([]); setConfirm(false); setNote("Test deleted. Its questions are still here."); deleted();
    } catch (error) { setNote((error as Error).message); }
  };
  const toggle = (slug: string) => { setNote(""); setChosen((old) => (old.includes(slug) ? old.filter((s) => s !== slug) : [...old, slug])); };
  const publish = async () => {
    setNote("Saving…");
    try { await send("/oppe/admin/test", "PUT", { name, startsAt: new Date(startsAt).toISOString(), minutes, slugs: chosen }); setNote("Saved. Students can enter from the start time."); deleted(); }
    catch (error) { setNote((error as Error).message); }
  };
  return (
    <>
      <label className="app-select">Test name<input type="text" maxLength={120} value={name} onChange={(e) => { setNote(""); setName(e.target.value); }} /></label>
      <h2>Questions in the test</h2>
      <p className="app-muted">Tick the questions to include. They appear in the order you tick them.</p>
      <ul className="app-rows">
        {data.questions.map((q) => (
          <li key={q.slug}><label className="os-row">
            <input type="checkbox" checked={chosen.includes(q.slug)} onChange={() => toggle(q.slug)} />
            <span>{chosen.includes(q.slug) ? `${chosen.indexOf(q.slug) + 1}. ` : ""}{q.title}</span>
            <small className="app-muted">{EXAMS[q.exam] ?? q.exam}</small>
          </label></li>
        ))}
      </ul>
      <div className="os-row">
        <label className="app-select">Starts at<input type="datetime-local" required value={startsAt} onChange={(e) => { setNote(""); setStartsAt(e.target.value); }} /></label>
        <label className="app-select">Minutes<input type="number" min={5} max={480} value={minutes} onChange={(e) => { setNote(""); setMinutes(Number(e.target.value)); }} /></label>
        <Button variant="primary" disabled={!name.trim() || !chosen.length || !startsAt || minutes < 5 || minutes > 480} onClick={() => void publish()}>Save test</Button>
        {data.test && (confirm
          ? <span className="os-row">Delete this test?<Button onClick={() => void remove()}>Yes, delete</Button><Button onClick={() => setConfirm(false)}>Keep it</Button></span>
          : <Button onClick={() => setConfirm(true)}>Delete test</Button>)}
        <span role="status">{note}</span>
      </div>
    </>
  );
}

const EMPTY = { title: "", kind: "FUNCTION", functionName: "", statement: "", solution: "", cases: [{ input: "", hidden: false }, { input: "", hidden: true }] };

function AddQuestion({ added }: { added: () => void }) {
  const [form, setForm] = useState(EMPTY);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof EMPTY>) => setForm((old) => ({ ...old, ...patch }));
  const setCase = (at: number, patch: Partial<{ input: string; hidden: boolean }>) => set({ cases: form.cases.map((c, i) => (i === at ? { ...c, ...patch } : c)) });
  const isFunction = form.kind === "FUNCTION";

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true); setNote("Running your solution…");
    try {
      // Empty rows are left out. A program may take empty input, so its first row is always kept.
      await send("/oppe/admin/questions", "POST", { ...form, cases: form.cases.filter((c, i) => c.input.trim() || (!isFunction && i === 0)) });
      setForm(EMPTY); setNote("Question added. Tick it above and save the test to include it."); added();
    } catch (error) { setNote((error as Error).message); } finally { setBusy(false); }
  };

  return (
    <form className="oppe-form" onSubmit={(e) => void submit(e)}>
      <h2>Add a question</h2>
      <label>Title<input required minLength={3} value={form.title} onChange={(e) => set({ title: e.target.value })} /></label>
      <label>Type
        <select value={form.kind} onChange={(e) => set({ kind: e.target.value })}>
          <option value="FUNCTION">Write a function</option>
          <option value="PROGRAM">Read input and print output</option>
        </select>
      </label>
      {isFunction && <label>Function name<input required pattern="[A-Za-z_]\w*" value={form.functionName} onChange={(e) => set({ functionName: e.target.value })} /></label>}
      <label>Question (Markdown)<textarea required minLength={10} rows={6} value={form.statement} onChange={(e) => set({ statement: e.target.value })} /></label>
      <label>Your Python solution<textarea required rows={6} spellCheck={false} value={form.solution} onChange={(e) => set({ solution: e.target.value })} /></label>
      <p className="app-muted">{isFunction ? "Each test case is a call, for example is_even(4)." : "Each test case is the input the program reads."} Your solution produces the expected answers. Students see the cases not marked hidden.</p>
      {form.cases.map((c, i) => (
        <div key={i} className="os-row">
          <textarea aria-label={`Test case ${i + 1}`} rows={isFunction ? 1 : 3} spellCheck={false} value={c.input} onChange={(e) => setCase(i, { input: e.target.value })} />
          <label className="os-row"><input type="checkbox" checked={c.hidden} onChange={(e) => setCase(i, { hidden: e.target.checked })} />Hidden</label>
        </div>
      ))}
      <div className="os-row">
        <Button type="button" onClick={() => set({ cases: [...form.cases, { input: "", hidden: true }] })}>Add test case</Button>
        <Button type="submit" variant="primary" disabled={busy}>Add question</Button>
      </div>
      <p role="status">{note}</p>
    </form>
  );
}
