import { useEffect, useMemo, useState } from "react";
import { Button } from "../../../ui";
import { classify, exportAudit, listAudit, type AuditEntry, type AuditFilter } from "../../../services/admin.ts";
import { useAdmin } from "../AdminContext.tsx";
import { csvName, rangeToDates } from "../logic.ts";
import { DataTable, type Column } from "../ui/DataTable.tsx";
import { DiffView } from "../ui/DiffView.tsx";
import { saveText } from "../ui/download.ts";
import { FilterChips } from "../ui/Filters.tsx";
import { short, when } from "../ui/format.ts";
import { FailureView } from "../ui/States.tsx";
import { useLoad } from "../ui/useLoad.ts";

export default function AuditLog() {
  const { range, search, openDrawer, drawerKey } = useAdmin();
  const [page, setPage] = useState(1);
  const [targetType, setTargetType] = useState("");
  const [targetId, setTargetId] = useState("");
  const [actor, setActor] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const dates = useMemo(() => rangeToDates(range), [range]);
  const filter = useMemo((): Omit<AuditFilter, "page" | "limit"> => ({ ...dates, ...(search && { action: search }), ...(targetType && { targetType }), ...(targetId && { targetId }), ...(actor && { actor }) }), [dates, search, targetType, targetId, actor]);
  useEffect(() => setPage(1), [filter]);
  const state = useLoad(() => listAudit({ ...filter, page, limit: 25 }), [filter, page]);

  const columns: Column<AuditEntry>[] = [
    { key: "at", label: "When", render: (r) => when(r.createdAt) },
    { key: "actor", label: "Who", render: (r) => r.actorLabel },
    { key: "action", label: "Action", render: (r) => <code>{r.action}</code> },
    { key: "target", label: "Target", render: (r) => `${r.targetType}${r.targetId ? ` · ${short(r.targetId)}` : ""}` },
    { key: "summary", label: "Summary", render: (r) => r.summary },
  ];
  const open = (r: AuditEntry) => openDrawer({ key: r.id, title: r.action, content: (
    <>
      <dl className="adm-kv">
        <dt>When</dt><dd>{when(r.createdAt)}</dd><dt>Who</dt><dd>{r.actorLabel}</dd><dt>Target</dt><dd>{r.targetType} {r.targetId ?? ""}</dd>
        <dt>Summary</dt><dd>{r.summary}</dd><dt>Reason</dt><dd>{r.reason ?? "None given"}</dd>
      </dl>
      <h3>What changed</h3>
      <DiffView before={r.before} after={r.after} />
    </>
  ) });

  const download = async () => {
    setExporting(true); setExportError("");
    try { saveText(csvName("audit-log"), await exportAudit(filter)); }
    catch (e) { setExportError(classify(e).message); }
    finally { setExporting(false); }
  };

  const chips = [
    ...(targetType ? [{ label: `Target type: ${targetType}`, remove: () => setTargetType("") }] : []),
    ...(targetId ? [{ label: `Target: ${short(targetId, 12)}`, remove: () => setTargetId("") }] : []),
    ...(actor ? [{ label: `Actor: ${short(actor, 12)}`, remove: () => setActor("") }] : []),
  ];

  return (
    <section className="adm-section" aria-label="Audit log">
      <div className="adm-filters">
        <label className="app-select">Target type<input value={targetType} maxLength={60} placeholder="user, setting…" onChange={(e) => setTargetType(e.target.value.trim())} /></label>
        <label className="app-select">Target id<input value={targetId} maxLength={100} onChange={(e) => setTargetId(e.target.value.trim())} /></label>
        <label className="app-select">Actor id<input value={actor} maxLength={36} onChange={(e) => setActor(e.target.value.trim())} /></label>
        <Button onClick={() => void download()} disabled={exporting}>{exporting ? "Preparing…" : "Export CSV"}</Button>
      </div>
      <FilterChips chips={chips} onClear={() => { setTargetType(""); setTargetId(""); setActor(""); }} />
      {exportError && <p className="app-alert" role="alert">{exportError}</p>}
      <p className="app-muted">The log is append-only: entries cannot be edited or deleted. Export covers the filters above, up to the 5,000 newest entries.</p>
      {state.failure && !state.data ? <FailureView failure={state.failure} label="the audit log" onRetry={state.reload} /> : (
        <DataTable caption="Audit log" columns={columns} rows={state.data?.items ?? []} rowKey={(r) => r.id} page={page} limit={state.data?.limit ?? 25} total={state.data?.total ?? 0} onPage={setPage}
          onOpen={open} openLabel={(r) => `Show details of ${r.action}`} selectedKey={drawerKey} loading={state.loading} />
      )}
    </section>
  );
}
