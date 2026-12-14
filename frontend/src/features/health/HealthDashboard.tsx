import { useCallback, useEffect, useState } from "react";
import { fetchHealth, toIndicators, type HealthReport, type Tone } from "./health.ts";

const DOT: Record<Tone, string> = {
  good: "bg-green-500",
  warn: "bg-amber-500",
  bad: "bg-red-500",
  idle: "bg-gray-400",
};

export function HealthDashboard() {
  // undefined = first load, null = API unreachable
  const [report, setReport] = useState<HealthReport | null | undefined>(undefined);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    const next = await fetchHealth(signal);
    if (signal?.aborted) return;
    setReport(next);
    setLoading(false);
  }, []);

  // Load once; no polling, so the free database can go to sleep.
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  return (
    <section aria-busy={loading} className="space-y-4">
      {report === undefined ? (
        <p>Checking services…</p>
      ) : (
        <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-800 dark:border-gray-800">
          {toIndicators(report).map((item) => (
            <li key={item.name} className="p-4">
              <div className="flex items-center justify-between gap-4">
                <h2 className="font-medium">{item.name}</h2>
                <span className="flex items-center gap-2 text-sm">
                  <span aria-hidden className={`size-2.5 rounded-full ${DOT[item.tone]}`} />
                  {item.label}
                </span>
              </div>
              <p className="mt-1 text-sm text-gray-500">{item.detail}</p>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center justify-between gap-4 text-sm text-gray-500">
        <span>{report ? `Checked ${new Date(report.checkedAt).toLocaleTimeString()}` : ""}</span>
        <button
          type="button"
          disabled={loading}
          onClick={() => void load()}
          className="rounded-md border border-gray-300 px-3 py-1.5 disabled:opacity-50 dark:border-gray-700"
        >
          {loading ? "Checking…" : "Check again"}
        </button>
      </div>
    </section>
  );
}
