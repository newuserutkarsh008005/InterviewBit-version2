import type { VitalMetric } from "./schema.ts";

/** Cumulative layout shift: the sum of shifts that did not follow the person's own input. */
export const layoutShiftScore = (entries: ReadonlyArray<{ value: number; hadRecentInput?: boolean }>) => entries.reduce((n, e) => (e.hadRecentInput ? n : n + e.value), 0);
/** Interaction to Next Paint: the slowest interaction, ignoring one more for every 50 (so a single freak delay does not decide it). */
export function inpValue(durations: ReadonlyArray<number>): number | undefined {
  if (durations.length === 0) return undefined;
  const sorted = [...durations].sort((a, b) => b - a);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length / 50))];
}

type Observed = { entryType: string; startTime: number; duration?: number; value?: number; hadRecentInput?: boolean; interactionId?: number; name?: string; responseStart?: number };

/**
 * Real-user web vitals from the browser's own PerformanceObserver. Each is reported once, when the page is hidden. Browsers that lack an
 * observer type just do not report that metric. Nothing here can throw into the page.
 */
export function observeWebVitals(report: (metric: VitalMetric, value: number) => void): () => void {
  if (typeof PerformanceObserver === "undefined" || typeof document === "undefined") return () => {};
  const stops: Array<() => void> = [];
  const shifts: Array<{ value: number; hadRecentInput?: boolean }> = [];
  const interactions = new Map<number, number>();
  let lcp: number | undefined, fcp: number | undefined, sent = false;

  const watch = (type: string, onEntries: (list: Observed[]) => void, extra: Record<string, unknown> = {}) => {
    try {
      const o = new PerformanceObserver((list) => { try { onEntries(list.getEntries() as unknown as Observed[]); } catch { /* ignore */ } });
      o.observe({ type, buffered: true, ...extra } as PerformanceObserverInit);
      stops.push(() => o.disconnect());
    } catch { /* this browser does not offer it */ }
  };
  watch("largest-contentful-paint", (l) => { lcp = l.at(-1)?.startTime ?? lcp; });
  watch("paint", (l) => { fcp = l.find((e) => e.name === "first-contentful-paint")?.startTime ?? fcp; });
  watch("layout-shift", (l) => { shifts.push(...l.map((e) => ({ value: e.value ?? 0, hadRecentInput: e.hadRecentInput }))); });
  watch("event", (l) => { for (const e of l) if (e.interactionId) interactions.set(e.interactionId, Math.max(interactions.get(e.interactionId) ?? 0, e.duration ?? 0)); }, { durationThreshold: 40 });

  const send = () => {
    if (sent) return; sent = true;
    try {
      const nav = performance.getEntriesByType("navigation")[0] as unknown as Observed | undefined;
      if (nav?.responseStart) report("TTFB", nav.responseStart);
      if (fcp !== undefined) report("FCP", fcp);
      if (lcp !== undefined) report("LCP", lcp);
      if (shifts.length) report("CLS", layoutShiftScore(shifts));
      const inp = inpValue([...interactions.values()]); if (inp !== undefined) report("INP", inp);
    } catch { /* ignore */ }
  };
  const onHide = () => { if (document.visibilityState === "hidden") send(); };
  document.addEventListener("visibilitychange", onHide); addEventListener("pagehide", send);
  stops.push(() => { document.removeEventListener("visibilitychange", onHide); removeEventListener("pagehide", send); });
  return () => stops.forEach((s) => s());
}
