import { useEffect, useMemo, useState } from "react";
import { Button } from "../../../ui";
import {
  addTestCase, classify, getAdminQuestion, listAdminQuestions, listAudit, setQuestionStatus, updateQuestion, updateTestCase, validateQuestion,
  type AdminQuestion, type QuestionDetail, type QuestionFilter, type TestCaseRow, type ValidationResult,
} from "../../../services/admin.ts";
import { useAdmin } from "../AdminContext.tsx";
import { caseText, parseCaseValue } from "../logic.ts";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { DataTable, type Column } from "../ui/DataTable.tsx";
import { FilterChips, FilterSelect } from "../ui/Filters.tsx";
import { DiffView } from "../ui/DiffView.tsx";
import { when } from "../ui/format.ts";
import { SimpleTable } from "../ui/SimpleTable.tsx";
import { FailureView, Load } from "../ui/States.tsx";
import { useLoad } from "../ui/useLoad.ts";

const DIFFICULTIES = [{ value: "EASY", label: "Easy" }, { value: "MEDIUM", label: "Medium" }, { value: "HARD", label: "Hard" }];
const STATUSES = [{ value: "DRAFT", label: "Draft" }, { value: "ACTIVE", label: "Published" }, { value: "ARCHIVED", label: "Archived" }];
const statusTone = (s: string) => (s === "ACTIVE" ? "good" : s === "ARCHIVED" ? "bad" : "warn");

/** Publishing from this screen needs a validation that passed every test in every language it ran. */
export const validationPassed = (v: ValidationResult | undefined) => Boolean(v && v.passed && v.languages.length > 0 && v.languages.every((l) => l.results.length > 0 && l.results.every((r) => r.passed)));

export default function Questions() {
  const { search, openDrawer, drawerKey } = useAdmin();
  const [page, setPage] = useState(1);
  const [difficulty, setDifficulty] = useState(""); const [status, setStatus] = useState("");
  const [hasCompanies, setHasCompanies] = useState(false); const [neverSolved, setNeverSolved] = useState(false);
  const [version, setVersion] = useState(0);
  const filter = useMemo((): QuestionFilter => ({ ...(search && { search }), ...(difficulty && { difficulty }), ...(status && { status }), ...(hasCompanies && { hasCompanies: true }), ...(neverSolved && { neverSolved: true }) }), [search, difficulty, status, hasCompanies, neverSolved]);
  useEffect(() => setPage(1), [filter]);
  const state = useLoad(() => listAdminQuestions({ ...filter, page, limit: 20 }), [filter, page, version]);
  const columns: Column<AdminQuestion>[] = [
    { key: "title", label: "Question", render: (q) => q.title },
    { key: "d", label: "Difficulty", render: (q) => q.difficulty.toLowerCase() },
    { key: "s", label: "Status", render: (q) => <span className="adm-badge" data-tone={statusTone(q.status)}>{q.status === "ACTIVE" ? "published" : q.status.toLowerCase()}</span> },
    { key: "h", label: "Hidden tests", render: (q) => (q.hasHiddenTests === undefined ? "—" : q.hasHiddenTests ? "Yes" : "None") },
    { key: "n", label: "Submissions", align: "end", render: (q) => q.submissions ?? "—" },
    { key: "v", label: "Solves", align: "end", render: (q) => q.solves ?? "—" },
    { key: "c", label: "Companies", align: "end", render: (q) => q.companies ?? "—" },
  ];
  const chips = [
    ...(difficulty ? [{ label: `Difficulty: ${difficulty.toLowerCase()}`, remove: () => setDifficulty("") }] : []), ...(status ? [{ label: `Status: ${status.toLowerCase()}`, remove: () => setStatus("") }] : []),
    ...(hasCompanies ? [{ label: "Has companies", remove: () => setHasCompanies(false) }] : []), ...(neverSolved ? [{ label: "Never solved", remove: () => setNeverSolved(false) }] : []),
  ];
  return (
    <section className="adm-section" aria-label="Questions">
      <div className="adm-filters">
        <FilterSelect label="Difficulty" value={difficulty} onChange={setDifficulty} options={DIFFICULTIES} /><FilterSelect label="Status" value={status} onChange={setStatus} options={STATUSES} />
        <label className="app-select"><input type="checkbox" checked={hasCompanies} onChange={(e) => setHasCompanies(e.target.checked)} /> Has companies</label>
        <label className="app-select"><input type="checkbox" checked={neverSolved} onChange={(e) => setNeverSolved(e.target.checked)} /> Never solved</label>
      </div>
      <FilterChips chips={chips} onClear={() => { setDifficulty(""); setStatus(""); setHasCompanies(false); setNeverSolved(false); }} />
      {state.failure && !state.data ? <FailureView failure={state.failure} label="the question list" onRetry={state.reload} /> : (
        <DataTable caption="Questions" columns={columns} rows={state.data?.items ?? []} rowKey={(q) => q.slug} page={page} limit={state.data?.limit ?? 20} total={state.data?.total ?? 0} onPage={setPage} loading={state.loading}
          onOpen={(q) => openDrawer({ key: q.slug, title: q.title, content: <QuestionPanel slug={q.slug} onChanged={() => setVersion((v) => v + 1)} /> })} openLabel={(q) => `Edit ${q.title}`} selectedKey={drawerKey} />
      )}
    </section>
  );
}

function QuestionPanel({ slug, onChanged }: { slug: string; onChanged: () => void }) {
  const state = useLoad(() => getAdminQuestion(slug), [slug]);
  const history = useLoad(() => listAudit({ targetType: "question", targetId: slug, limit: 10 }), [slug]);
  const [validation, setValidation] = useState<ValidationResult | undefined>();
  const [validating, setValidating] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [status, setStatus] = useState<"publish" | "unpublish" | "archive" | null>(null);
  const [saving, setSaving] = useState(false);
  const refresh = () => { state.reload(); history.reload(); onChanged(); };
  const say = (kind: "ok" | "error", text: string) => setMessage({ kind, text });

  const validate = async () => {
    setValidating(true); setMessage(null);
    try { setValidation(await validateQuestion(slug)); } catch (e) { say("error", classify(e).message); } finally { setValidating(false); }
  };

  return (
    <Load state={state} label="this question">{(q: QuestionDetail) => (
      <>
        <dl className="adm-kv"><dt>Slug</dt><dd><code>{q.slug}</code></dd><dt>Status</dt><dd>{q.status === "ACTIVE" ? "published" : q.status.toLowerCase()}</dd><dt>Topic</dt><dd>{q.topic ?? "—"}</dd><dt>Companies</dt><dd>{q.companies?.join(", ") || "None"}</dd></dl>
        {message && <p className={message.kind === "error" ? "app-alert" : "app-notice"} role={message.kind === "error" ? "alert" : "status"}>{message.text}</p>}

        <EditForm key={`${q.slug}:${q.title}:${q.statement}`} q={q} saving={saving} onSave={async (patch) => { setSaving(true); try { await updateQuestion(slug, patch); say("ok", "Saved."); refresh(); } catch (e) { say("error", classify(e).message); } finally { setSaving(false); } }} />

        <section className="adm-card" aria-label="Publishing"><h3>Publishing</h3>
          <p className="app-muted">Publishing needs a validation that passes: the reference solution is run against every test through the real judge.</p>
          <div className="adm-row">
            <Button onClick={() => void validate()} disabled={validating}>{validating ? "Validating…" : "Validate reference solution"}</Button>
            {q.status !== "ACTIVE" && <Button variant="primary" disabled={!validationPassed(validation)} onClick={() => setStatus("publish")}>Publish…</Button>}
            {q.status === "ACTIVE" && <Button data-danger onClick={() => setStatus("unpublish")}>Unpublish…</Button>}
            {q.status !== "ARCHIVED" && <Button data-danger onClick={() => setStatus("archive")}>Archive…</Button>}
          </div>
          {q.status !== "ACTIVE" && !validationPassed(validation) && <p className="app-muted" role="status">{validation ? "The last validation did not pass, so publishing is off." : "Validate first to turn publishing on."}</p>}
          {validation && <ValidationView v={validation} />}
        </section>

        <TestCases q={q} onChanged={refresh} say={say} />

        <section className="adm-card" aria-label="Reference solution"><h3>Reference solution</h3>
          <p className="adm-note">Visible to administrators only. It is never part of any public response.</p>
          {q.referenceSolution ? <pre className="adm-pre">{q.referenceSolution}</pre> : <p className="app-muted">No reference solution is stored.</p>}
        </section>

        <section className="adm-card" aria-label="History"><h3>History</h3>
          {history.failure ? <p className="app-muted">{history.failure.kind === "unavailable" ? "History is not available yet." : history.failure.message}</p> : !history.data ? <p className="app-muted">Loading…</p> : history.data.items.length === 0 ? <p className="app-muted">No recorded changes.</p> : (
            <ul className="adm-section">{history.data.items.map((h) => <li key={h.id}><strong>{h.summary}</strong><br /><small>{h.actorLabel} · {when(h.createdAt)}</small><DiffView before={h.before} after={h.after} /></li>)}</ul>
          )}
        </section>

        <ConfirmDialog open={status !== null} onClose={() => setStatus(null)} requireReason={status !== "publish"} danger={status !== "publish"} confirmLabel={status === "publish" ? "Publish" : status === "archive" ? "Archive" : "Unpublish"}
          title={`${status === "publish" ? "Publish" : status === "archive" ? "Archive" : "Unpublish"} “${q.title}”?`}
          description={status === "publish" ? "People will be able to see and solve it." : "It disappears from the question bank. Submissions and history are kept."}
          onConfirm={async (reason) => { await setQuestionStatus(slug, status!, status === "publish" ? undefined : reason); say("ok", "Done."); refresh(); }} />
      </>
    )}</Load>
  );
}

function EditForm({ q, saving, onSave }: { q: QuestionDetail; saving: boolean; onSave: (patch: { title: string; statement: string; difficulty: string; rating: number | null }) => Promise<void> }) {
  const [title, setTitle] = useState(q.title); const [statement, setStatement] = useState(q.statement); const [difficulty, setDifficulty] = useState(q.difficulty); const [rating, setRating] = useState(q.rating === null || q.rating === undefined ? "" : String(q.rating));
  const dirty = title !== q.title || statement !== q.statement || difficulty !== q.difficulty || rating !== (q.rating === null || q.rating === undefined ? "" : String(q.rating));
  const bad = !title.trim() ? "A title is required." : !statement.trim() ? "A statement is required." : rating !== "" && !Number.isFinite(Number(rating)) ? "Rating must be a number." : "";
  return (
    <section className="adm-card" aria-label="Edit"><h3>Details</h3>
      <form className="adm-form" onSubmit={(e) => { e.preventDefault(); if (!bad && dirty) void onSave({ title: title.trim(), statement, difficulty, rating: rating === "" ? null : Number(rating) }); }}>
        <label>Title<input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <div className="adm-row"><label>Difficulty<select value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>{DIFFICULTIES.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}</select></label><label>Rating<input inputMode="numeric" value={rating} onChange={(e) => setRating(e.target.value)} style={{ width: "6rem" }} /></label></div>
        <label>Statement<textarea rows={8} value={statement} onChange={(e) => setStatement(e.target.value)} /></label>
        {bad && <p className="app-muted" role="status">{bad}</p>}
        <div className="adm-row"><Button type="submit" variant="primary" disabled={!dirty || Boolean(bad) || saving}>{saving ? "Saving…" : "Save changes"}</Button>{dirty && <Button onClick={() => { setTitle(q.title); setStatement(q.statement); setDifficulty(q.difficulty); setRating(q.rating === null || q.rating === undefined ? "" : String(q.rating)); }}>Discard</Button>}</div>
      </form>
    </section>
  );
}

function ValidationView({ v }: { v: ValidationResult }) {
  return (
    <div role="status">
      <p><span className="adm-badge" data-tone={validationPassed(v) ? "good" : "bad"}>{validationPassed(v) ? "All tests passed" : "Some tests failed"}</span></p>
      {v.languages.map((l) => (
        <details key={l.language} open={!l.results.every((r) => r.passed)}><summary>{l.language}: {l.results.filter((r) => r.passed).length} of {l.results.length} passed</summary>
          <SimpleTable caption={`${l.language} results`} rows={l.results} rowKey={(r) => r.testId} columns={[{ key: "p", label: "Test", render: (r) => r.position }, { key: "r", label: "Result", render: (r) => (r.passed ? "Passed" : "Failed") }, { key: "m", label: "Message", render: (r) => r.message ?? "—" }]} /></details>
      ))}
    </div>
  );
}

function TestCases({ q, onChanged, say }: { q: QuestionDetail; onChanged: () => void; say: (kind: "ok" | "error", text: string) => void }) {
  const [adding, setAdding] = useState(false);
  const [input, setInput] = useState(""); const [expected, setExpected] = useState(""); const [hidden, setHidden] = useState(true);
  const [busy, setBusy] = useState("");
  const hiddenCount = q.testCases.filter((t) => t.hidden).length;
  const toggle = async (t: TestCaseRow) => { setBusy(t.id); try { await updateTestCase(q.slug, t.id, { hidden: !t.hidden }); onChanged(); } catch (e) { say("error", classify(e).message); } finally { setBusy(""); } };
  const add = async () => {
    setBusy("new");
    try { await addTestCase(q.slug, { hidden, input: parseCaseValue(input).value, expected: parseCaseValue(expected).value }); setAdding(false); setInput(""); setExpected(""); say("ok", "Test case added."); onChanged(); }
    catch (e) { say("error", classify(e).message); } finally { setBusy(""); }
  };
  return (
    <section className="adm-card" aria-label="Test cases"><h3>Test cases ({q.testCases.length}, {hiddenCount} hidden)</h3>
      <p className="app-muted">Hidden cases are never shown to candidates. Tests cannot be changed while the question is in a live or upcoming contest; the server says so if you try.</p>
      <SimpleTable caption="Test cases" rows={q.testCases} rowKey={(t) => t.id} empty="No test cases." columns={[
        { key: "n", label: "#", render: (t) => t.position },
        { key: "h", label: "Visibility", render: (t) => <span className="adm-badge" data-tone={t.hidden ? "warn" : "good"}>{t.hidden ? "Hidden" : "Visible"}</span> },
        { key: "i", label: "Input", render: (t) => <code>{caseText(t.input).slice(0, 80)}</code> }, { key: "e", label: "Expected", render: (t) => <code>{caseText(t.expected).slice(0, 80)}</code> },
        { key: "a", label: "", render: (t) => <Button disabled={busy === t.id} onClick={() => void toggle(t)} aria-label={`${t.hidden ? "Show" : "Hide"} test ${t.position}`}>{t.hidden ? "Show" : "Hide"}</Button> }]} />
      {adding ? (
        <form className="adm-form" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <label>Input (JSON, or plain text)<textarea rows={3} value={input} onChange={(e) => setInput(e.target.value)} /></label>
          <label>Expected output (JSON, or plain text)<textarea rows={3} value={expected} onChange={(e) => setExpected(e.target.value)} /></label>
          <label className="app-select"><input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> Hidden from candidates</label>
          <div className="adm-row"><Button type="submit" variant="primary" disabled={!input.trim() || !expected.trim() || busy === "new"}>Add test case</Button><Button onClick={() => setAdding(false)}>Cancel</Button></div>
        </form>
      ) : <Button onClick={() => setAdding(true)}>Add a test case</Button>}
    </section>
  );
}
