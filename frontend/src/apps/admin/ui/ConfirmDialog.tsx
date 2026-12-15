import { useEffect, useId, useState, type ReactNode } from "react";
import { Button } from "../../../ui";
import { classify } from "../../../services/admin.ts";
import { Dialog } from "../../../os/desktop/Dialog.tsx";
import { REASON_MAX, validateReason } from "../logic.ts";

/**
 * Asks before doing something that matters. By default it also asks why: the confirm button stays off until a reason of at least
 * five characters is typed, and the reason goes to the server with the action so it lands in the audit log.
 */
export function ConfirmDialog({ open, title, description, confirmLabel, danger, requireReason = true, onConfirm, onClose, children }: {
  open: boolean; title: string; description: ReactNode; confirmLabel: string; danger?: boolean; requireReason?: boolean;
  onConfirm: (reason: string) => Promise<unknown>; onClose: () => void; children?: ReactNode;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [touched, setTouched] = useState(false);
  const id = useId();
  useEffect(() => { if (open) { setReason(""); setBusy(false); setError(""); setTouched(false); } }, [open]);
  const check = validateReason(reason);
  const ready = !requireReason || check.ok;

  const confirm = async () => {
    setTouched(true);
    if (!ready || busy) return;
    setBusy(true); setError("");
    try { await onConfirm(reason.trim()); onClose(); }
    catch (e) { setError(classify(e).message); }
    finally { setBusy(false); }
  };

  return (
    <Dialog title={title} open={open} onClose={onClose} actions={
      <div className="os-row" style={{ justifyContent: "flex-end" }}>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" data-danger={danger || undefined} disabled={!ready || busy} onClick={() => void confirm()}>{busy ? "Working…" : confirmLabel}</Button>
      </div>
    }>
      <div className="os-body">{description}</div>
      {children}
      {requireReason && (
        <label className="adm-reason" htmlFor={id}>Reason (recorded in the audit log)
          <textarea id={id} rows={3} maxLength={REASON_MAX + 200} value={reason} required aria-required="true" aria-invalid={touched && !check.ok ? true : undefined} aria-describedby={`${id}-help`}
            onChange={(e) => setReason(e.target.value)} onBlur={() => setTouched(true)} />
          <small id={`${id}-help`} data-invalid={touched && !check.ok ? "true" : undefined}>{touched && !check.ok ? check.message : "Say why, so someone reading the log later understands."}</small>
        </label>
      )}
      {error && <p className="app-alert" role="alert">{error}</p>}
    </Dialog>
  );
}
