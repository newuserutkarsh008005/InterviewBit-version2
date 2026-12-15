import { useMemo, useState } from "react";
import { Button } from "../../../ui";
import { adminCompanyQuestions, listAdminCompanies, renameCompany, type AdminCompany } from "../../../services/admin.ts";
import { displayName } from "../../company/model.ts";
import { useAdmin } from "../AdminContext.tsx";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { DataTable, type Column } from "../ui/DataTable.tsx";
import { when } from "../ui/format.ts";
import { FailureView, Load } from "../ui/States.tsx";
import { useLoad } from "../ui/useLoad.ts";

/** Search over the whole list, on the page. The company list is one request, so paging here is only for display. */
export const filterCompanies = (rows: AdminCompany[], needle: string) => {
  const q = needle.trim().toLowerCase();
  return q ? rows.filter((c) => `${c.name} ${c.slug}`.toLowerCase().includes(q)) : rows;
};
const PER_PAGE = 25;

export default function Companies() {
  const { search, openDrawer, drawerKey } = useAdmin();
  const [version, setVersion] = useState(0);
  const [page, setPage] = useState(1);
  const state = useLoad(listAdminCompanies, [version]);
  const rows = useMemo(() => filterCompanies(state.data ?? [], search), [state.data, search]);
  const columns: Column<AdminCompany>[] = [
    { key: "name", label: "Display name", render: (c) => c.name },
    { key: "slug", label: "Source tag", render: (c) => <code>{c.slug}</code> },
    { key: "count", label: "Questions", align: "end", render: (c) => c.questionCount },
    { key: "import", label: "Last import", render: (c) => c.lastImport ? when(c.lastImport.finishedAt ?? c.lastImport.startedAt) : "No import recorded" },
  ];
  return (
    <section className="adm-section" aria-label="Companies">
      <p className="app-muted">Display names are what people see in Company Lab. The source tag comes from the import and does not change. Companies are imported from the command line, not here.</p>
      {state.failure && !state.data ? <FailureView failure={state.failure} label="companies" onRetry={state.reload} /> : (
        <DataTable caption="Companies" columns={columns} rows={rows.slice((page - 1) * PER_PAGE, page * PER_PAGE)} rowKey={(c) => c.slug} page={page} limit={PER_PAGE} total={rows.length} onPage={setPage} loading={state.loading}
          onOpen={(c) => openDrawer({ key: c.slug, title: c.name, content: <CompanyPanel company={c} onChanged={() => setVersion((v) => v + 1)} /> })} openLabel={(c) => `Show ${c.name}`} selectedKey={drawerKey} />
      )}
    </section>
  );
}

function CompanyPanel({ company, onChanged }: { company: AdminCompany; onChanged: () => void }) {
  const questions = useLoad(() => adminCompanyQuestions(company.slug), [company.slug]);
  const [name, setName] = useState(company.name);
  const [confirming, setConfirming] = useState(false);
  const [saved, setSaved] = useState("");
  const clean = displayName(company.name, company.slug);
  const trimmed = name.trim();
  const valid = trimmed.length >= 1 && trimmed.length <= 100 && trimmed !== company.name;
  return (
    <>
      <section className="adm-card" aria-label="Display name"><h3>Display name</h3>
        <div className="adm-form"><label>Name shown to people<input value={name} maxLength={100} onChange={(e) => { setName(e.target.value); setSaved(""); }} /></label>
          {clean !== company.name && <p className="app-muted">Company Lab currently shows this as “{clean}”.</p>}
          <div className="adm-row"><Button variant="primary" disabled={!valid} onClick={() => setConfirming(true)}>Save name…</Button>{saved && <span role="status">{saved}</span>}</div></div>
        <ConfirmDialog open={confirming} onClose={() => setConfirming(false)} requireReason={false} confirmLabel="Rename" title={`Rename ${company.name}`} description={<>People will see “{trimmed}” instead of “{company.name}”.</>}
          onConfirm={async () => { await renameCompany(company.slug, trimmed); setSaved("Saved."); onChanged(); }} />
      </section>
      <section className="adm-card" aria-label="Import"><h3>Last import</h3>
        {company.lastImport ? <dl className="adm-kv"><dt>Started</dt><dd>{when(company.lastImport.startedAt)}</dd><dt>Finished</dt><dd>{when(company.lastImport.finishedAt)}</dd><dt>Folder</dt><dd>{company.lastImport.folderName}</dd><dt>By</dt><dd>{company.lastImport.startedBy}</dd><dt>Companies</dt><dd>{company.lastImport.companies}</dd><dt>Links</dt><dd>{company.lastImport.links}</dd><dt>Ignored rows</dt><dd>{company.lastImport.ignoredRows}</dd></dl>
          : <p className="app-muted">No import has been recorded for this company.</p>}
      </section>
      <section className="adm-card" aria-label="Questions"><h3>Questions ({company.questionCount})</h3>
        <Load state={questions} label="questions" empty={(q) => q.length === 0}>{(list) => <ul className="app-rows">{list.map((q) => <li key={q.slug}><div><span>{q.title}</span><small>{q.status.toLowerCase()}</small><span className="adm-badge">{q.difficulty.toLowerCase()}</span></div></li>)}</ul>}</Load>
      </section>
    </>
  );
}
