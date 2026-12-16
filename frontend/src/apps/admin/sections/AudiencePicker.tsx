import { useEffect, useState } from "react";
import { Button, Icon } from "../../../ui";
import { listCompanies } from "../../../services/learning.ts";
import { listUsers, type AdminUser, type Audience } from "../../../services/admin.ts";
import { useLoad } from "../ui/useLoad.ts";

const label = (user: AdminUser) => user.name || user.email || user.id.slice(0, 8);

/** Who it goes to: everyone, users picked by name or email, a company's followers or a contest's registrants. */
export function AudiencePicker({ kind, target, onChange }: { kind: Audience["kind"]; target: string; onChange: (kind: Audience["kind"], target: string) => void }) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<AdminUser[]>([]);
  useEffect(() => { const timer = setTimeout(() => setQuery(search.trim()), 250); return () => clearTimeout(timer); }, [search]);
  const companies = useLoad(kind === "company" ? listCompanies : null, [kind]);
  const found = useLoad(kind === "users" ? () => listUsers({ ...(query && { search: query }), status: "ACTIVE", limit: 8 }) : null, [kind, query]);
  const ids = target ? target.split(",") : [];
  // the form can clear `target` after sending, so it decides what is shown as picked
  const chosen = picked.filter((user) => ids.includes(user.id));
  const choose = (next: AdminUser[]) => { setPicked(next); onChange("users", next.map((user) => user.id).join(",")); };

  return (
    <>
      <label>Audience
        <select value={kind} onChange={(e) => { setPicked([]); setSearch(""); onChange(e.target.value as Audience["kind"], ""); }}>
          <option value="everyone">Everyone</option><option value="users">Selected users</option><option value="company">People targeting a company</option><option value="contest">A contest's registrants</option>
        </select>
      </label>
      {kind === "users" && (
        <div className="adm-picker">
          {chosen.length > 0 && (
            <ul className="adm-chips" aria-label="Selected users">
              {chosen.map((user) => <li key={user.id}><button type="button" onClick={() => choose(chosen.filter((other) => other.id !== user.id))} aria-label={`Remove ${label(user)}`}>{label(user)}<Icon name="close" /></button></li>)}
            </ul>
          )}
          <label>Find users<input type="search" value={search} placeholder="Name or email" onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} /></label>
          {found.failure && <p className="app-alert" role="alert">{found.failure.message}</p>}
          <ul className="adm-results">
            {(found.data?.items ?? []).filter((user) => !ids.includes(user.id)).map((user) => (
              <li key={user.id}><button type="button" onClick={() => choose([...chosen, user])}><span>{label(user)}</span><small>{user.email}</small></button></li>
            ))}
          </ul>
          <div className="adm-row">
            <span className="app-muted">{chosen.length} selected{found.data && found.data.total > found.data.items.length ? ` · ${found.data.total} match, type to narrow` : ""}</span>
            {chosen.length > 0 && <Button variant="quiet" onClick={() => choose([])}>Clear</Button>}
          </div>
        </div>
      )}
      {kind === "company" && (
        <label>Company
          <select value={target} onChange={(e) => onChange(kind, e.target.value)}><option value="">Choose…</option>{(companies.data ?? []).map((c) => <option key={c.slug} value={c.slug}>{c.name ?? c.slug}</option>)}</select>
        </label>
      )}
      {kind === "contest" && <label>Contest id<input value={target} placeholder="00000000-0000-0000-0000-000000000000" onChange={(e) => onChange(kind, e.target.value)} /></label>}
    </>
  );
}
