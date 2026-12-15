import { Link } from "react-router-dom";
import { Icon } from "../../ui";
import { listKeys } from "../parts.tsx";
import { displayName, initialOf, type CompanyItem, type CompanySort } from "./model.ts";

/** The company list: always visible beside the details, with its own search, sort and scrolling. */
export function CompanySidebar({ rows, shown, selected, needle, setNeedle, sort, setSort }: {
  rows: CompanyItem[]; shown: CompanyItem[]; selected: string | undefined; needle: string; setNeedle: (v: string) => void; sort: CompanySort; setSort: (v: CompanySort) => void;
}) {
  return (
    <aside className="co-side" aria-label="Companies">
      <div className="co-tools">
        <label className="co-search"><Icon name="search" /><span className="os-sr-only">Search companies</span>
          <input type="search" value={needle} placeholder="Search companies" autoComplete="off" onChange={(e) => setNeedle(e.target.value)} />
        </label>
        <label className="co-sort">Sort
          <select value={sort} onChange={(e) => setSort(e.target.value as CompanySort)}>
            <option value="name">A to Z</option>
            <option value="count">Most questions</option>
          </select>
        </label>
        <p className="co-count" role="status">{shown.length === rows.length ? `${rows.length} companies` : `${shown.length} of ${rows.length} companies`}</p>
      </div>
      {shown.length === 0 ? <p className="app-muted co-none">No company matches “{needle}”.</p> : (
        <ul className="co-list" onKeyDown={listKeys}>
          {shown.map((c, i) => (
            <li key={c.slug}>
              {sort === "name" && sortLetter(shown, i) && <span className="co-letter" aria-hidden="true">{initialOf(c)}</span>}
              <Link to={`/company/${c.slug}`} aria-current={c.slug === selected ? "true" : undefined} title={c.name && c.name !== displayName(c.name, c.slug) ? c.name : undefined}>
                <span className="co-name">{displayName(c.name, c.slug)}</span>
                <span className="co-badge" aria-label={`${c.questionCount} question${c.questionCount === 1 ? "" : "s"}`}>{c.questionCount}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}

/** Letter dividers only make sense for the A to Z order, where each letter's companies sit together. */
const sortLetter = (shown: CompanyItem[], i: number) => i === 0 || initialOf(shown[i - 1]!) !== initialOf(shown[i]!);
