/*
 * Fixed-bucket histograms, so a day of web vitals or a minute of API timings is a short list of counts, not every sample, and a percentile
 * can still be read from it. Merging two histograms is adding their counts, which is also what makes rollups safe to repeat per period.
 */
export const API_EDGES_MS = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000] as const;

export const VITALS = ["LCP", "INP", "CLS", "FCP", "TTFB"] as const;
export type Vital = (typeof VITALS)[number];
const MS_EDGES = [100, 200, 300, 500, 800, 1000, 1500, 2000, 2500, 3000, 4000, 6000, 10_000];
export const VITAL_EDGES: Record<Vital, readonly number[]> = { LCP: MS_EDGES, INP: MS_EDGES, FCP: MS_EDGES, TTFB: MS_EDGES, CLS: [0.01, 0.025, 0.05, 0.1, 0.15, 0.25, 0.5, 1] };
/** Google's published thresholds: at or under `good` is good, over `poor` is poor, between needs improvement. */
export const VITAL_THRESHOLDS: Record<Vital, { good: number; poor: number }> = {
  LCP: { good: 2500, poor: 4000 }, INP: { good: 200, poor: 500 }, CLS: { good: 0.1, poor: 0.25 }, FCP: { good: 1800, poor: 3000 }, TTFB: { good: 800, poor: 1800 }
};

export const emptyBuckets = (edges: readonly number[]) => new Array<number>(edges.length + 1).fill(0);
export const bucketIndex = (edges: readonly number[], value: number) => { const i = edges.findIndex((edge) => value <= edge); return i === -1 ? edges.length : i; };
export const addTo = (buckets: number[], edges: readonly number[], value: number) => { buckets[bucketIndex(edges, value)]!++; };
export const mergeBuckets = (a: readonly number[], b: readonly number[]) => a.map((count, i) => count + (b[i] ?? 0));

/** The value below which `fraction` of the samples fall, interpolated inside its bucket. null when there are no samples. */
export function percentile(buckets: readonly number[], edges: readonly number[], fraction: number): number | null {
  const total = buckets.reduce((sum, count) => sum + count, 0);
  if (!total) return null;
  const rank = fraction * total;
  let seen = 0;
  for (let i = 0; i < buckets.length; i++) {
    const count = buckets[i]!;
    if (count && seen + count >= rank) {
      const low = i === 0 ? 0 : edges[i - 1]!;
      const high = i < edges.length ? edges[i]! : edges[edges.length - 1]! * 2; // overflow bucket: the best we can say
      return Math.round((low + ((rank - seen) / count) * (high - low)) * 1000) / 1000;
    }
    seen += count;
  }
  return edges[edges.length - 1]!;
}

export const rate = (metric: Vital, value: number | null) =>
  value === null ? null : value <= VITAL_THRESHOLDS[metric].good ? "good" : value <= VITAL_THRESHOLDS[metric].poor ? "needs-improvement" : "poor";
