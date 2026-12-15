import { useEffect, useState } from "react";
import { Button, Icon } from "../../../ui";

/** A search box that waits for a pause in typing before telling the screen. The text is never logged or sent anywhere but the API call. */
export function SearchBox({ value, onChange, placeholder, label, delay = 300 }: { value: string; onChange: (v: string) => void; placeholder: string; label?: string; delay?: number }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  useEffect(() => { if (text === value) return; const id = setTimeout(() => onChange(text), delay); return () => clearTimeout(id); }, [text]);
  return (
    <label className="adm-search"><Icon name="search" /><span className="os-sr-only">{label ?? placeholder}</span>
      <input type="search" value={text} placeholder={placeholder} autoComplete="off" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") onChange(text); }} />
    </label>
  );
}

export function FilterSelect<T extends string>({ label, value, onChange, options }: { label: string; value: T | ""; onChange: (v: T | "") => void; options: ReadonlyArray<{ value: T; label: string }> }) {
  return (
    <label className="app-select">{label}
      <select value={value} onChange={(e) => onChange(e.target.value as T | "")}>
        <option value="">Any</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

/** The filters in force, each removable, with one button to clear all. Renders nothing when there are none. */
export function FilterChips({ chips, onClear }: { chips: Array<{ label: string; remove: () => void }>; onClear: () => void }) {
  if (chips.length === 0) return null;
  return (
    <ul className="adm-chips" aria-label="Active filters">
      {chips.map((c) => <li key={c.label}><button type="button" onClick={c.remove} aria-label={`Remove filter ${c.label}`}>{c.label} <span aria-hidden="true">×</span></button></li>)}
      <li><Button variant="quiet" onClick={onClear}>Clear all</Button></li>
    </ul>
  );
}
