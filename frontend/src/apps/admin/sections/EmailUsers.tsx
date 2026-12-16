import { useState } from "react";
import { Button } from "../../../ui";
import { classify, emailStatus, postEmail, type Audience } from "../../../services/admin.ts";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { when } from "../ui/format.ts";
import { FailureView } from "../ui/States.tsx";
import { useLoad } from "../ui/useLoad.ts";
import { audienceOf, problem } from "./Announcements.tsx";
import { AudiencePicker } from "./AudiencePicker.tsx";

/** Write an email to the chosen users. Count first; any edit makes the count stale. */
export function EmailUsers() {
  const [subject, setSubject] = useState(""); const [message, setMessage] = useState("");
  const [kind, setKind] = useState<Audience["kind"]>("everyone"); const [target, setTarget] = useState("");
  // one id per message, so sending it twice cannot give anyone two copies
  const [id, setId] = useState(() => crypto.randomUUID());
  const [recipients, setRecipients] = useState<number | null>(null);
  const [note, setNote] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const status = useLoad(emailStatus, []);
  const edit = <T,>(set: (v: T) => void) => (v: T) => { set(v); setRecipients(null); setNote(""); setError(""); };
  // the same rules as an announcement; the subject stands in for the title
  const missing = problem(subject, message, kind, target);
  const ready = !missing;
  const input = () => ({ id, subject, message, audience: audienceOf(kind, target) });

  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError(""); setNote("");
    try { await work(); } catch (e) { setError(classify(e).message); }
    finally { setBusy(false); }
  };

  return (
    <section className="adm-card" aria-label="Email users">
      <h3>Email users</h3>
      {status.failure && !status.data && <FailureView failure={status.failure} label="email" onRetry={status.reload} />}
      {status.data && !status.data.configured && <p className="adm-note">Email is not set up on this server, so nothing can be sent.</p>}
      <form className="adm-form" onSubmit={(e) => { e.preventDefault(); void run(async () => setRecipients((await postEmail({ ...input(), dryRun: true })).recipients)); }}>
        <label>Subject<input value={subject} maxLength={150} onChange={(e) => edit(setSubject)(e.target.value)} /></label>
        <label>Message<textarea rows={6} value={message} maxLength={4000} onChange={(e) => edit(setMessage)(e.target.value)} /><small>A greeting, a link to the app and an unsubscribe link are added for you.</small></label>
        <AudiencePicker kind={kind} target={target} onChange={(nextKind, nextTarget) => { edit(setKind)(nextKind); setTarget(nextTarget); }} />
        {missing && <p className="app-muted" role="status">{subject || message ? missing.replace("title", "subject") : "Write a subject and a message."}</p>}
        <div className="adm-row">
          <Button disabled={!ready || busy || !status.data?.configured} onClick={() => void run(async () => { await postEmail({ ...input(), test: true }); setNote("Test sent to your own address. Check spam too."); })}>Send test to me</Button>
          <Button type="submit" disabled={!ready || busy}>Preview recipients</Button>
          {recipients !== null && <span role="status"><strong>{recipients}</strong> {recipients === 1 ? "person" : "people"} would receive this.</span>}
        </div>
        <div className="adm-row">
          <Button variant="primary" disabled={!recipients || !status.data?.configured} onClick={() => setConfirming(true)}>Send email…</Button>
          {status.data && <span className="app-muted">{status.data.remaining} of {status.data.dailyLimit} emails left today.</span>}
        </div>
        {error && <p className="app-alert" role="alert">{error}</p>}
        {note && <p className="app-notice" role="status">{note}</p>}
      </form>
      <ConfirmDialog open={confirming} onClose={() => setConfirming(false)} requireReason={false} confirmLabel={`Email ${recipients ?? 0}`} title="Send this email?"
        description={<>It goes to <strong>{recipients}</strong> {recipients === 1 ? "person" : "people"} and cannot be recalled.</>}
        onConfirm={async () => {
          const sent = await postEmail({ ...input(), expectedRecipients: recipients! });
          setNote(`Sending to ${sent.recipients}. Refresh the list to see how many were delivered.`);
          setRecipients(null); setSubject(""); setMessage(""); setId(crypto.randomUUID()); status.reload();
        }} />
      {Boolean(status.data?.history.length) && (
        <>
          <div className="adm-row"><h3>Sent emails</h3><Button variant="quiet" onClick={status.reload}>Refresh</Button></div>
          <ul className="app-rows">{status.data!.history.map((row) => <li key={row.id}><div><span>{row.subject}</span><small>{when(row.createdAt)} · {row.delivered} of {row.recipients} delivered</small></div></li>)}</ul>
        </>
      )}
    </section>
  );
}
