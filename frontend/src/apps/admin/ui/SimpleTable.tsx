import type { ReactNode } from "react";

export type SimpleColumn<T> = { key: string; label: string; render: (row: T) => ReactNode; align?: "end" };
/** A small table with no paging, for lists the server already limited. Empty cells show a dash, never a made-up zero. */
export function SimpleTable<T>({ caption, columns, rows, rowKey, empty, onOpen, openLabel }: { caption: string; columns: SimpleColumn<T>[]; rows: T[]; rowKey: (row: T) => string; empty?: string; onOpen?: (row: T) => void; openLabel?: (row: T) => string }) {
  if (rows.length === 0) return <p className="app-muted">{empty ?? "Nothing in this period."}</p>;
  return (
    <div className="adm-scroll">
      <table className="adm-diff">
        <caption className="os-sr-only">{caption}</caption>
        <thead><tr>{columns.map((c) => <th key={c.key} scope="col" data-align={c.align}>{c.label}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={rowKey(r)}>{columns.map((c, i) => <td key={c.key} data-align={c.align}>{i === 0 && onOpen ? <button type="button" className="adm-rowbtn" aria-label={openLabel?.(r)} onClick={() => onOpen(r)}>{c.render(r)}</button> : c.render(r)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
export const cell = (v: string | number | null | undefined, fmt?: (n: number) => string) => (v === null || v === undefined || v === "" ? "—" : typeof v === "number" && fmt ? fmt(v) : String(v));
