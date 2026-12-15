import type { ReactNode } from "react";
import { Button, EmptyState, Loading } from "../../../ui";
import { clampPage, pageCount, showing } from "../logic.ts";

export type Column<T> = { key: string; label: string; render: (row: T) => ReactNode; /** The server sort key. Present means the header sorts. */ sort?: string; align?: "end" };
export type Sort = { key: string; dir: "asc" | "desc" };

/** A table whose paging and sorting are done by the server: it only displays one page and asks for the next. */
export function DataTable<T>({ caption, columns, rows, rowKey, page, limit, total, onPage, sort, onSort, onOpen, openLabel, selectedKey, loading, empty }: {
  caption: string; columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; page: number; limit: number; total: number; onPage: (page: number) => void;
  sort?: Sort; onSort?: (key: string) => void; onOpen?: (row: T) => void; openLabel?: (row: T) => string; selectedKey?: string | null; loading?: boolean; empty?: ReactNode;
}) {
  const pages = pageCount(total, limit);
  return (
    <div className="adm-table">
      <div className="adm-scroll">
        <table>
          <caption className="os-sr-only">{caption}</caption>
          <thead>
            <tr>{columns.map((c) => (
              <th key={c.key} scope="col" data-align={c.align} aria-sort={c.sort && sort?.key === c.sort ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
                {c.sort && onSort ? <button type="button" className="adm-sort" onClick={() => onSort(c.sort!)}>{c.label}<span aria-hidden="true">{sort?.key === c.sort ? (sort.dir === "asc" ? " ▲" : " ▼") : ""}</span></button> : c.label}
              </th>
            ))}</tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const key = rowKey(row);
              return (
                <tr key={key} aria-selected={onOpen ? key === selectedKey : undefined} data-selected={key === selectedKey || undefined}>
                  {columns.map((c, i) => (
                    <td key={c.key} data-align={c.align}>
                      {i === 0 && onOpen ? <button type="button" className="adm-rowbtn" aria-label={openLabel?.(row)} onClick={() => onOpen(row)}>{c.render(row)}</button> : c.render(row)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {loading && rows.length === 0 && <Loading label="Loading" />}
      {!loading && rows.length === 0 && (empty ?? <EmptyState icon="inbox" title="Nothing to show" description="No rows match this view." />)}
      <nav className="adm-pager" aria-label={`${caption} pages`}>
        <span role="status" aria-live="polite">{loading ? "Loading…" : showing(page, limit, total, rows.length)}</span>
        <span className="adm-pager-buttons">
          <Button disabled={page <= 1 || loading} onClick={() => onPage(clampPage(page - 1, total, limit))}>Previous</Button>
          <span>Page {Math.min(page, pages)} of {pages}</span>
          <Button disabled={page >= pages || loading} onClick={() => onPage(clampPage(page + 1, total, limit))}>Next</Button>
        </span>
      </nav>
    </div>
  );
}
