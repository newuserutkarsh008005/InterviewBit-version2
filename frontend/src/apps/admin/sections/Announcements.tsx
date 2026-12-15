import { useState } from "react";
import { Button } from "../../../ui";
import { listCompanies } from "../../../services/learning.ts";
import { classify, listAnnouncements, previewAnnouncement, sendAnnouncement, type Announcement, type Audience } from "../../../services/admin.ts";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { DataTable, type Column } from "../ui/DataTable.tsx";
import { when } from "../ui/format.ts";
import { FailureView } from "../ui/States.tsx";
import { useLoad } from "../ui/useLoad.ts";

export const TITLE_MAX = 200, BODY_MAX = 4000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether the form can be previewed, and what is missing. Pure so it can be tested. */
export function problem(title: string, body: string, kind: Audience["kind"], target: string): string {
  if (!title.trim()) return "Add a title.";
  if (title.length > TITLE_MAX) return `Keep the title under ${TITLE_MAX} characters.`;
  if (!body.trim()) return "Write the message.";
  if (body.length > BODY_MAX) return `Keep the message under ${BODY_MAX} characters.`;
  if (kind === "company" && !target) return "Choose a company.";
  if (kind === "contest" && !UUID.test(target.trim())) return "Enter the contest's id.";
  return "";
}
export const audienceOf = (kind: Audience["kind"], target: string): Audience => kind === "everyone" ? { kind } : kind === "company" ? { kind, companySlug: target } : { kind, contestId: target.trim() };
export const audienceText = (a: Audience) => a.kind === "everyone" ? "Everyone" : a.kind === "company" ? `Company: ${a.companySlug}` : `Contest: ${a.contestId.slice(0, 8)}…`;

export default function Announcements() {
  const [title, setTitle] = useState(""); const [body, setBody] = useState("");
  const [kind, setKind] = useState<Audience["kind"]>("everyone"); const [target, setTarget] = useState("");
  const [recipients, setRecipients] = useState<number | null>(null);
  const [preview, setPreview] = useState<{ busy: boolean; error: string; unavailable: boolean }>({ busy: false, error: "", unavailable: false });
  const [confirming, setConfirming] = useState(false);
  const [sent, setSent] = useState("");
  const [page, setPage] = useState(1);
  const history = useLoad(() => listAnnouncements(page), [page]);
  const companies = useLoad(kind === "company" ? listCompanies : null, [kind]);
  const missing = problem(title, body, kind, target);
  // Any edit makes an earlier count stale, so it must be previewed again before sending.
  const edit = <T,>(set: (v: T) => void) => (v: T) => { set(v); setRecipients(null); setSent(""); };

  const runPreview = async () => {
    setPreview({ busy: true, error: "", unavailable: false });
    try { setRecipients((await previewAnnouncement({ title, body, audience: audienceOf(kind, target) })).recipients); setPreview({ busy: false, error: "", unavailable: false }); }
    catch (e) { const f = classify(e); setRecipients(null); setPreview({ busy: false, error: f.message, unavailable: f.kind === "unavailable" || /dryrun|unrecognized/i.test(f.message) }); }
  };

  const columns: Column<Announcement>[] = [
    { key: "at", label: "Sent", render: (a) => when(a.createdAt) }, { key: "title", label: "Title", render: (a) => a.title },
    { key: "aud", label: "Audience", render: (a) => audienceText(a.audience) }, { key: "n", label: "Recipients", align: "end", render: (a) => a.recipients },
  ];

  return (
    <div className="adm-work">
      <section className="adm-card" aria-label="Compose">
        <h3>Compose an announcement</h3>
        <form className="adm-form" onSubmit={(e) => { e.preventDefault(); void runPreview(); }}>
          <label>Title<input value={title} maxLength={TITLE_MAX} onChange={(e) => edit(setTitle)(e.target.value)} /></label>
          <label>Message<textarea rows={5} value={body} maxLength={BODY_MAX} onChange={(e) => edit(setBody)(e.target.value)} /><small>{body.length} of {BODY_MAX}. Sent in the app as a notification. No email.</small></label>
          <label>Audience
            <select value={kind} onChange={(e) => { edit(setKind)(e.target.value as Audience["kind"]); setTarget(""); }}>
              <option value="everyone">Everyone</option><option value="company">People targeting a company</option><option value="contest">A contest's registrants</option>
            </select>
          </label>
          {kind === "company" && (
            <label>Company
              <select value={target} onChange={(e) => edit(setTarget)(e.target.value)}><option value="">Choose…</option>{(companies.data ?? []).map((c) => <option key={c.slug} value={c.slug}>{c.name ?? c.slug}</option>)}</select>
            </label>
          )}
          {kind === "contest" && <label>Contest id<input value={target} placeholder="00000000-0000-0000-0000-000000000000" onChange={(e) => edit(setTarget)(e.target.value)} /></label>}
          {missing && <p className="app-muted" role="status">{missing}</p>}
          <div className="adm-row">
            <Button type="submit" disabled={Boolean(missing) || preview.busy}>{preview.busy ? "Counting…" : "Preview recipients"}</Button>
            {recipients !== null && <span role="status"><strong>{recipients}</strong> {recipients === 1 ? "person" : "people"} would receive this.</span>}
          </div>
          {preview.unavailable && <p className="adm-note">The server cannot count recipients yet, so sending is switched off here. Nothing is sent without that count.</p>}
          {preview.error && !preview.unavailable && <p className="app-alert" role="alert">{preview.error}</p>}
          <div className="adm-row"><Button variant="primary" disabled={recipients === null || recipients === 0} onClick={() => setConfirming(true)}>Send…</Button>{recipients === 0 && <span className="app-muted">Nobody matches this audience.</span>}</div>
          {sent && <p className="app-notice" role="status">{sent}</p>}
        </form>
        <ConfirmDialog open={confirming} onClose={() => setConfirming(false)} requireReason={false} confirmLabel={`Send to ${recipients ?? 0}`} title="Send this announcement?"
          description={<>It goes to <strong>{recipients}</strong> {recipients === 1 ? "person" : "people"} ({audienceText(audienceOf(kind, target))}) and cannot be recalled.</>}
          onConfirm={async () => { const a = await sendAnnouncement({ title, body, audience: audienceOf(kind, target), expectedRecipients: recipients! }); setSent(`Sent to ${a.recipients}.`); setRecipients(null); setTitle(""); setBody(""); history.reload(); }} />
      </section>
      <section className="adm-card" aria-label="History">
        <h3>History</h3>
        {history.failure && !history.data ? <FailureView failure={history.failure} label="announcements" onRetry={history.reload} /> : (
          <DataTable caption="Announcements sent" columns={columns} rows={history.data?.items ?? []} rowKey={(a) => a.id} page={page} limit={history.data?.limit ?? 20} total={history.data?.total ?? 0} onPage={setPage} loading={history.loading}
            empty={<p className="app-muted">Nothing has been sent yet.</p>} />
        )}
      </section>
    </div>
  );
}
