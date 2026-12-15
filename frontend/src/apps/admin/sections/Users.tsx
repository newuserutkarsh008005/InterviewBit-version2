import { useEffect, useMemo, useState } from "react";
import { Button } from "../../../ui";
import { getUser, listUsers, restoreUser, ROLES, setUserRole, suspendUser, userJourney, type AdminUser, type Role, type UserDetail, type UserFilter, type UserStatus } from "../../../services/admin.ts";
import { useShell } from "../../context.ts";
import { useAdmin } from "../AdminContext.tsx";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { DataTable, type Column, type Sort } from "../ui/DataTable.tsx";
import { FilterChips, FilterSelect } from "../ui/Filters.tsx";
import { short, when } from "../ui/format.ts";
import { FailureView, Load } from "../ui/States.tsx";
import { useLoad } from "../ui/useLoad.ts";

const STATUSES = [{ value: "ACTIVE" as const, label: "Active" }, { value: "SUSPENDED" as const, label: "Suspended" }];
const ROLE_OPTIONS = ROLES.map((r) => ({ value: r, label: r.charAt(0) + r.slice(1).toLowerCase() }));

export default function Users() {
  const { search, openDrawer, closeDrawer, drawerKey } = useAdmin();
  const [page, setPage] = useState(1);
  const [role, setRole] = useState<Role | "">("");
  const [status, setStatus] = useState<UserStatus | "">("");
  const [sort, setSort] = useState<Sort>({ key: "createdAt", dir: "desc" });
  const [version, setVersion] = useState(0); // bumped after a change so the list shows it
  const filter = useMemo((): UserFilter => ({ ...(search && { search }), ...(role && { role }), ...(status && { status }), sort: sort.key as UserFilter["sort"] }), [search, role, status, sort.key]);
  useEffect(() => setPage(1), [filter]);
  const state = useLoad(() => listUsers({ ...filter, page, limit: 20 }), [filter, page, version]);

  const columns: Column<AdminUser>[] = [
    { key: "name", label: "Name", render: (u) => u.name ?? "(no name)" },
    { key: "email", label: "Email", render: (u) => u.email ?? "—" },
    { key: "role", label: "Role", render: (u) => <span className="adm-badge" data-tone={u.role === "ADMIN" ? "warn" : undefined}>{u.role.toLowerCase()}</span> },
    { key: "status", label: "Status", render: (u) => <span className="adm-badge" data-tone={u.status === "ACTIVE" ? "good" : "bad"}>{u.status.toLowerCase()}</span> },
    { key: "rating", label: "Rating", sort: "rating", align: "end", render: (u) => u.rating },
    { key: "login", label: "Last sign-in", sort: "lastLoginAt", render: (u) => when(u.lastLoginAt) },
    { key: "joined", label: "Joined", sort: "createdAt", render: (u) => when(u.createdAt) },
  ];
  const onChanged = () => setVersion((v) => v + 1);
  const open = (u: AdminUser) => openDrawer({ key: u.id, title: u.name ?? u.email ?? "User", content: <UserPanel id={u.id} onChanged={onChanged} onGone={closeDrawer} /> });
  const chips = [
    ...(role ? [{ label: `Role: ${role.toLowerCase()}`, remove: () => setRole("") }] : []),
    ...(status ? [{ label: `Status: ${status.toLowerCase()}`, remove: () => setStatus("") }] : []),
  ];

  return (
    <section className="adm-section" aria-label="Users">
      <div className="adm-filters">
        <FilterSelect label="Role" value={role} onChange={setRole} options={ROLE_OPTIONS} />
        <FilterSelect label="Status" value={status} onChange={setStatus} options={STATUSES} />
      </div>
      <FilterChips chips={chips} onClear={() => { setRole(""); setStatus(""); }} />
      {state.failure && !state.data ? <FailureView failure={state.failure} label="users" onRetry={state.reload} /> : (
        <DataTable caption="Users" columns={columns} rows={state.data?.items ?? []} rowKey={(u) => u.id} page={page} limit={state.data?.limit ?? 20} total={state.data?.total ?? 0} onPage={setPage}
          sort={sort} onSort={(key) => setSort((s) => ({ key, dir: s.key === key && s.dir === "desc" ? "asc" : "desc" }))} onOpen={open} openLabel={(u) => `Show ${u.name ?? u.email ?? "user"}`} selectedKey={drawerKey} loading={state.loading} />
      )}
      <p className="app-muted">Sorting is done by the server and always newest or highest first.</p>
    </section>
  );
}

type Action = { kind: "role"; role: Role } | { kind: "suspend" } | { kind: "restore" } | null;

function UserPanel({ id, onChanged }: { id: string; onChanged: () => void; onGone: () => void }) {
  const { user: me } = useShell();
  const state = useLoad(() => getUser(id), [id]);
  const journey = useLoad(() => userJourney(id), [id]);
  const [action, setAction] = useState<Action>(null);
  const [role, setRole] = useState<Role>("CANDIDATE");
  const [notice, setNotice] = useState("");
  useEffect(() => { if (state.data) setRole(state.data.role); }, [state.data?.role]);

  const run = async (reason: string) => {
    if (!action) return;
    const done = action.kind === "role" ? await setUserRole(id, action.role, reason) : action.kind === "suspend" ? await suspendUser(id, reason) : await restoreUser(id, reason);
    setNotice(action.kind === "suspend" && "sessionsRevoked" in done ? `Suspended. ${done.sessionsRevoked} active session${done.sessionsRevoked === 1 ? "" : "s"} ended.` : "Done. Recorded in the audit log.");
    onChanged(); state.reload();
  };
  const self = me?.id === id;

  return (
    <Load state={state} label="this user">{(u: UserDetail) => (
      <>
        <dl className="adm-kv">
          <dt>Email</dt><dd>{u.email ?? "—"}</dd><dt>Role</dt><dd>{u.role.toLowerCase()}</dd><dt>Status</dt><dd>{u.status.toLowerCase()}</dd>
          <dt>Rating</dt><dd>{u.rating}</dd><dt>Joined</dt><dd>{when(u.createdAt)}</dd><dt>Last sign-in</dt><dd>{when(u.lastLoginAt)}</dd>
          {u.bio && <><dt>Bio</dt><dd>{u.bio}</dd></>}
        </dl>
        {notice && <p className="app-notice" role="status">{notice}</p>}
        <section className="adm-card" aria-label="Actions">
          <h3>Actions</h3>
          {self && <p className="adm-note">This is your own account. The server does not let you change your own role or status.</p>}
          <div className="adm-row">
            <label className="app-select">Role<select value={role} disabled={self} onChange={(e) => setRole(e.target.value as Role)}>{ROLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
            <Button disabled={self || role === u.role} onClick={() => setAction({ kind: "role", role })}>Change role…</Button>
          </div>
          <div className="adm-row">
            {u.status === "ACTIVE"
              ? <Button data-danger disabled={self} onClick={() => setAction({ kind: "suspend" })}>Suspend account…</Button>
              : <Button disabled={self} onClick={() => setAction({ kind: "restore" })}>Restore account…</Button>}
          </div>
        </section>
        <section className="adm-card" aria-label="Activity"><h3>Activity</h3>
          <dl className="adm-kv">
            <dt>Practice submissions</dt><dd>{u.counts.practiceSubmissions}</dd><dt>Interviews</dt><dd>{u.counts.interviews}</dd>
            <dt>Voice interviews</dt><dd>{u.counts.voiceInterviews}</dd><dt>Contest attempts</dt><dd>{u.counts.contestAttempts}</dd>
          </dl>
          <h4>Recent submissions</h4>
          {u.recentSubmissions.length === 0 ? <p className="app-muted">None.</p> : <ul className="app-rows">{u.recentSubmissions.map((s, i) => <li key={i}><div><span>{s.questionSlug}</span><small>{s.kind.toLowerCase()} · {s.language}</small><time>{s.verdict?.toLowerCase().replaceAll("_", " ") ?? "no verdict"}</time></div></li>)}</ul>}
        </section>
        <section className="adm-card" aria-label="Sessions"><h3>Active sessions ({u.activeSessions.length})</h3>
          {u.activeSessions.length === 0 ? <p className="app-muted">No active sessions.</p> : <ul className="app-rows">{u.activeSessions.map((s, i) => <li key={i}><div><span>Started {when(s.createdAt)}</span><small /><time>Expires {when(s.expiresAt)}</time></div></li>)}</ul>}
        </section>
        <section className="adm-card" aria-label="Journey"><h3>Journey</h3>
          {journey.failure ? <p className="app-muted">{journey.failure.kind === "unavailable" ? "Journey is not available yet: the server does not offer it." : journey.failure.message}</p>
            : !journey.data ? <p className="app-muted">Loading…</p> : journey.data.length === 0 ? <p className="app-muted">No recent site activity.</p>
            : <ul className="app-rows">{journey.data.map((s, i) => <li key={i}><div><span>{s.app ?? s.route ?? s.name ?? s.type}</span><small>{s.type}</small><time>{when(s.at)}</time></div></li>)}</ul>}
        </section>
        <section className="adm-card" aria-label="Admin history"><h3>Admin history</h3>
          {u.adminHistory.length === 0 ? <p className="app-muted">No admin actions on this account.</p> : <ul className="app-rows">{u.adminHistory.map((h) => <li key={h.id}><div><span>{h.summary}</span><small>{h.actorLabel}</small><time>{when(h.createdAt)}</time></div></li>)}</ul>}
        </section>
        <ConfirmDialog open={action !== null} onClose={() => setAction(null)} onConfirm={run} danger={action?.kind === "suspend"}
          title={action?.kind === "role" ? `Change role to ${action.role.toLowerCase()}` : action?.kind === "suspend" ? "Suspend this account" : "Restore this account"}
          confirmLabel={action?.kind === "role" ? "Change role" : action?.kind === "suspend" ? "Suspend" : "Restore"}
          description={action?.kind === "suspend" ? <>They are signed out at once and cannot sign in until restored. Their data is kept. ({short(id)})</> : action?.kind === "role" ? <>This changes what they can do. The last active administrator cannot lose the role.</> : <>They can sign in again.</>} />
      </>
    )}</Load>
  );
}
