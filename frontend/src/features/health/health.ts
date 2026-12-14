// Mirrors backend/src/modules/health/health.ts
export type ExecutionState = "not_configured" | "unreachable" | "reachable_unverified" | "verified";

export interface HealthReport {
  status: "ok" | "degraded" | "down";
  api: { status: "up" };
  database: { status: "up" | "down"; latencyMs: number | null };
  execution: { status: ExecutionState; provider: string; detail: string; verifiedAt: string | null };
  checkedAt: string;
}

export type Tone = "good" | "warn" | "bad" | "idle";

export interface Indicator {
  name: string;
  label: string;
  tone: Tone;
  detail: string;
}

const EXECUTION: Record<ExecutionState, { label: string; tone: Tone }> = {
  not_configured: { label: "Not configured", tone: "idle" },
  unreachable: { label: "Unreachable", tone: "bad" },
  reachable_unverified: { label: "Reachable, not verified", tone: "warn" },
  verified: { label: "Verified", tone: "good" },
};

/** `null` means the API itself could not be reached, so nothing else is known. */
export function toIndicators(report: HealthReport | null): Indicator[] {
  if (!report) {
    const unknown = { label: "Unknown", tone: "idle" as const, detail: "Cannot be checked while the API is unreachable" };
    return [
      { name: "API", label: "Unreachable", tone: "bad", detail: "No valid response from the backend" },
      { name: "Database", ...unknown },
      { name: "Code execution", ...unknown },
    ];
  }
  const { database, execution } = report;
  const verified = execution.verifiedAt ? ` Verified ${new Date(execution.verifiedAt).toLocaleString()}.` : "";
  return [
    { name: "API", label: "Up", tone: "good", detail: "The backend answered" },
    {
      name: "Database",
      label: database.status === "up" ? "Up" : "Down",
      tone: database.status === "up" ? "good" : "bad",
      detail: database.latencyMs === null ? "Query failed" : `Query took ${database.latencyMs} ms`,
    },
    {
      name: "Code execution",
      ...EXECUTION[execution.status],
      detail: `Provider: ${execution.provider}. ${execution.detail}.${verified}`,
    },
  ];
}

export async function fetchHealth(signal?: AbortSignal): Promise<HealthReport | null> {
  try {
    const response = await fetch("/health/ready", { signal });
    // 503 still carries a full report (database down).
    const body = (await response.json()) as HealthReport;
    return body.database && body.execution ? body : null;
  } catch {
    return null;
  }
}
