import { Loading } from "../../../ui";
import type { Failure } from "../../../services/admin.ts";
import { compact, formatDelta } from "../logic.ts";

/** One number with its change since the previous period. While unloaded or unavailable it says so instead of showing a zero. */
export function StatCard({ label, value, previous, format = compact, hint, loading, failure }: {
  label: string; value?: number; previous?: number | null; format?: (n: number) => string; hint?: string; loading?: boolean; failure?: Failure;
}) {
  const delta = value !== undefined ? formatDelta(value, previous) : undefined;
  return (
    <div className="adm-stat" role="group" aria-label={label}>
      <h3>{label}</h3>
      {loading ? <Loading label="Loading" /> : failure ? <p className="adm-stat-off">{failure.kind === "unavailable" ? "Not available yet" : failure.kind === "denied" ? "Access denied" : "Could not load"}</p> : (
        <>
          <strong>{value === undefined ? "—" : format(value)}</strong>
          {delta && <p data-direction={delta.direction}>{delta.direction === "up" ? "▲ " : delta.direction === "down" ? "▼ " : ""}{delta.text}</p>}
          {hint && <small>{hint}</small>}
        </>
      )}
    </div>
  );
}
