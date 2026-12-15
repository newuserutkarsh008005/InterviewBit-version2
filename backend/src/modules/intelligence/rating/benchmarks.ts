/*
 * Benchmarks for the three efficiency factors (expected time, runtime, memory).
 *
 * No benchmark has been measured for this question bank, and none is invented here, so every table is empty and the
 * three factors are reported as "unavailable" in every score breakdown. To add one, fill a table below and change
 * BENCHMARK_VERSION: the version is stored with every score, so older scores stay explainable.
 *
 * Lookup order for a value: the exact question, then the language default "*", otherwise unavailable.
 */
export type BenchmarkKind = "expectedTimeSec" | "runtimeMs" | "memoryKb";

export type BenchmarkTables = {
  version: string;
  /** Seconds a competent candidate is expected to need, by question slug. Not language specific. */
  expectedTimeSec: Record<string, number>;
  /** Milliseconds, by language (python, javascript, ...) then question slug or "*". */
  runtimeMs: Record<string, Record<string, number>>;
  /** Kilobytes, by language then question slug or "*". */
  memoryKb: Record<string, Record<string, number>>;
};

export const BENCHMARK_VERSION = "benchmarks-none-v1";

export const BENCHMARKS: BenchmarkTables = {
  version: BENCHMARK_VERSION,
  expectedTimeSec: {},
  runtimeMs: {},
  memoryKb: {}
};

export function benchmarkFor(kind: BenchmarkKind, question: string, language: string, tables: BenchmarkTables = BENCHMARKS): number | null {
  const value = kind === "expectedTimeSec"
    ? tables.expectedTimeSec[question]
    : tables[kind][language.toLowerCase()]?.[question] ?? tables[kind][language.toLowerCase()]?.["*"];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}
