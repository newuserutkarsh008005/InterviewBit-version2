import { useState } from "react";
import { Button } from "../../../ui";
import { listFailures, retryFailure, type FailureRow } from "../../../services/admin.ts";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { DataTable, type Column } from "../ui/DataTable.tsx";
import { when } from "../ui/format.ts";
import { FailureView } from "../ui/States.tsx";
import { useLoad } from "../ui/useLoad.ts";

/** Only the AI evaluation has a retry route today, so only those rows offer one. Every other row says it has none. */
export const canRetry = (row: FailureRow) => row.kind === "ai_evaluation" && Boolean(row.ref);

export default function Failures() {
  const [page, setPage] = useState(1);
  const state = useLoad(() => listFailures(page), [page]);
  const [retrying, setRetrying] = useState<FailureRow | null>(null);
  const [notice, setNotice] = useState("");

  const columns: Column<FailureRow>[] = [
    { key: "at", label: "When", render: (r) => when(r.at) },
    { key: "kind", label: "Kind", render: (r) => <span className="adm-badge">{r.kind.replaceAll("_", " ")}</span> },
    { key: "summary", label: "What happened", render: (r) => r.summary },
    { key: "retry", label: "Retry", render: (r) => canRetry(r) ? <Button onClick={() => setRetrying(r)}>Retry…</Button> : <span className="app-muted">Not supported</span> },
  ];
  return (
    <section className="adm-section" aria-label="Failures">
      <p className="app-muted">Failed AI evaluations, submissions that ended in an internal error, voice sessions with provider failures and server errors, in one list. A retry button appears only where the server supports one.</p>
      {notice && <p className="app-notice" role="status">{notice}</p>}
      {state.failure && !state.data ? <FailureView failure={state.failure} label="failures" onRetry={state.reload} /> : (
        <DataTable caption="Failures" columns={columns} rows={state.data?.items ?? []} rowKey={(r) => r.id} page={page} limit={state.data?.limit ?? 25} total={state.data?.total ?? 0} onPage={setPage} loading={state.loading}
          empty={<p className="app-muted">No failures recorded. That is good news.</p>} />
      )}
      <ConfirmDialog open={retrying !== null} onClose={() => setRetrying(null)} requireReason={false} confirmLabel="Retry" title="Retry this evaluation" description={retrying?.summary ?? ""}
        onConfirm={async () => { await retryFailure(retrying!); setNotice("Retry started. Check this list again shortly."); state.reload(); }} />
    </section>
  );
}
