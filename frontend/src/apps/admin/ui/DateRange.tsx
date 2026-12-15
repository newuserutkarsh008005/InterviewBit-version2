import { useState } from "react";
import { Button, SegmentedControl } from "../../../ui";
import { PRESETS, validRange, type Preset, type Range } from "../../../services/admin.ts";

/** Preset periods, or two dates. A custom range is applied only when both dates are valid and in order. */
export function DateRange({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const custom = "from" in value;
  const [open, setOpen] = useState(custom);
  const [from, setFrom] = useState("from" in value ? value.from : "");
  const [to, setTo] = useState("from" in value ? value.to : "");
  const draft: Range = { from, to };
  const ok = validRange(draft);
  const mode = open ? "custom" : "preset" in value ? value.preset : "7d";
  return (
    <div className="adm-range">
      <SegmentedControl label="Date range" value={mode as Preset | "custom"} onChange={(v) => { if (v === "custom") setOpen(true); else { setOpen(false); onChange({ preset: v as Preset }); } }}
        options={[...PRESETS, { value: "custom" as const, label: "Custom" }]} />
      {open && (
        <span className="adm-range-custom">
          <label>From <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>To <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
          <Button disabled={!ok} onClick={() => onChange(draft)}>Apply</Button>
        </span>
      )}
    </div>
  );
}
