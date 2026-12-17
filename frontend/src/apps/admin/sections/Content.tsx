import { useState } from "react";
import { Button } from "../../../ui";
import { classify } from "../../../services/admin.ts";
import { importContent, listContent, listContentItems, publishDrafts, setItemStatus, setModeOpen, type ContentFiles, type ContentTrack, type ImportReport, type Status } from "../../../services/modes.ts";
import { forget } from "../../data.ts";
import { answerText, letter } from "../../modes/logic.ts";
import { useAdmin } from "../AdminContext.tsx";
import { pageCount } from "../logic.ts";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { FailureView } from "../ui/States.tsx";
import { useLoad } from "../ui/useLoad.ts";

const FILES = [["questions", "Questions"], ["passages", "Passages"], ["resources", "Videos and notes"], ["papers", "Mock tests"]] as const;

/** Upload, check, publish and open each learning mode. */
export default function Content() {
  const tracks = useLoad(listContent, []);
  if (tracks.failure && !tracks.data) return <FailureView failure={tracks.failure} label="content" onRetry={tracks.reload} />;
  return <>{tracks.data?.map((t) => <ModeContent key={t.slug} track={t} reload={tracks.reload} />)}</>;
}

function ModeContent({ track, reload }: { track: ContentTrack; reload: () => void }) {
  const { search } = useAdmin();
  const [files, setFiles] = useState<ContentFiles>({});
  const [report, setReport] = useState<ImportReport | null>(null);
  const [note, setNote] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"publish" | "open" | null>(null);
  const [status, setStatus] = useState(""), [page, setPage] = useState(1);
  const items = useLoad(() => listContentItems(track.slug, page, status, search), [page, status, search]);
  const changed = () => { forget("modes:"); reload(); items.reload(); };
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError(""); setNote("");
    try { await work(); } catch (e) { setError(classify(e).message); }
    finally { setBusy(false); }
  };
  const send = (apply: boolean) => run(async () => { const next = await importContent(track.slug, files, apply); setReport(next); if (next.applied) changed(); });

  return (
    <>
      <section className="adm-card" aria-label={`${track.name} mode`}>
        <h3>{track.name} <span className="adm-badge" data-tone={track.enabled ? "good" : "warn"}>{track.enabled ? "Open to users" : "Closed"}</span></h3>
        <p>Questions: {track.questions.PUBLISHED} published, {track.questions.DRAFT} draft, {track.questions.ARCHIVED} archived. Tests: {track.papers.PUBLISHED} published, {track.papers.DRAFT} draft.</p>
        <div className="adm-row">
          <Button variant="primary" disabled={busy || !(track.questions.DRAFT + track.papers.DRAFT)} onClick={() => setConfirm("publish")}>Publish all drafts</Button>
          <Button disabled={busy} onClick={() => setConfirm("open")}>{track.enabled ? "Close mode" : "Open mode to users"}</Button>
        </div>
      </section>

      <section className="adm-card" aria-label="Upload content">
        <h3>Upload CSV files</h3>
        <div className="adm-form">
          {FILES.map(([key, label]) => (
            <label key={key}>{label}
              <input type="file" accept=".csv,text/csv" onChange={async (e) => { const file = e.target.files?.[0]; const text = await file?.text(); setFiles((old) => ({ ...old, [key]: text })); setReport(null); }} />
            </label>
          ))}
        </div>
        <div className="adm-row">
          <Button disabled={busy || !Object.values(files).some(Boolean)} onClick={() => void send(false)}>Check files</Button>
          <Button variant="primary" disabled={busy || !report || report.applied || report.errors.length > 0} onClick={() => void send(true)}>Import</Button>
        </div>
        {error && <p className="app-alert" role="alert">{error}</p>}
        {note && <p role="status">{note}</p>}
        {report && (
          <div role="status">
            <p>{report.applied ? "Imported. New questions are drafts until you publish them." : report.errors.length ? "Fix these rows; nothing has been written." : "The files are fine."}</p>
            <p>{report.summary.newQuestions} new and {report.summary.updatedQuestions} updated questions, {report.summary.skills} new topics, {report.summary.passages} passages, {report.summary.resources} resources, {report.summary.papers} tests.</p>
            {report.errors.length > 0 && <ul>{report.errors.map((e, i) => <li key={i}>{e.file}.csv{e.row ? ` row ${e.row}` : ""}: {e.message}</li>)}</ul>}
          </div>
        )}
      </section>

      <section className="adm-card" aria-label="Questions">
        <div className="adm-row">
          <h3>Check the questions</h3>
          <select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All</option><option value="DRAFT">Draft</option><option value="PUBLISHED">Published</option><option value="ARCHIVED">Archived</option></select>
        </div>
        {items.failure && !items.data && <FailureView failure={items.failure} label="questions" onRetry={items.reload} />}
        {items.data?.items.length === 0 && <p className="app-muted">Nothing to show</p>}
        {items.data?.items.map((q) => (
          <details key={q.id}>
            <summary>{q.externalId} · {q.skill} · {q.status.toLowerCase()} · {q.prompt.slice(0, 80)}</summary>
            <p className="app-prose">{q.prompt}</p>
            {q.options.length > 0 && <ol type="A">{q.options.map((o, i) => <li key={letter(i)}>{o}</li>)}</ol>}
            <p><strong>Answer:</strong> {answerText(q.type, q.options, q.answer)}</p>
            {q.explanation && <p className="app-prose">{q.explanation}</p>}
            <div className="adm-row">
              {(["PUBLISHED", "DRAFT", "ARCHIVED"] as Status[]).filter((s) => s !== q.status).map((s) => (
                <Button key={s} disabled={busy} onClick={() => void run(async () => { await setItemStatus(q.id, s); changed(); })}>{s === "PUBLISHED" ? "Publish" : s === "DRAFT" ? "Back to draft" : "Archive"}</Button>
              ))}
            </div>
          </details>
        ))}
        {items.data && items.data.total > items.data.limit && (
          <div className="adm-row">
            <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
            <span>Page {page} of {pageCount(items.data.total, items.data.limit)}</span>
            <Button disabled={page >= pageCount(items.data.total, items.data.limit)} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        )}
      </section>

      <ConfirmDialog open={confirm !== null} requireReason={false} onClose={() => setConfirm(null)}
        title={confirm === "publish" ? "Publish all drafts?" : track.enabled ? `Close ${track.name}?` : `Open ${track.name} to users?`}
        description={confirm === "publish" ? "Users will see every draft question and test in this mode. Check the answers first." : track.enabled ? "Users will no longer see this mode." : "Everyone signed in will see this mode and its published questions."}
        confirmLabel={confirm === "publish" ? "Publish" : track.enabled ? "Close" : "Open"}
        onConfirm={async () => {
          if (confirm === "publish") { const done = await publishDrafts(track.slug); setNote(`Published ${done.questions} questions and ${done.papers} tests.`); }
          else await setModeOpen(track.slug, !track.enabled);
          setConfirm(null); changed();
        }} />
    </>
  );
}
