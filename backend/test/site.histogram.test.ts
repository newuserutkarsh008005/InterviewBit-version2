import { describe, expect, it } from "vitest";
import { addTo, API_EDGES_MS, emptyBuckets, mergeBuckets, percentile, rate, VITAL_EDGES } from "../src/modules/site/histogram.js";
import { cleanMessage, normalizeRoute, share } from "../src/modules/site/sanitize.js";

describe("histogram", () => {
  const fill = (values: number[]) => { const b = emptyBuckets(API_EDGES_MS); values.forEach((v) => addTo(b, API_EDGES_MS, v)); return b; };
  it("reads percentiles from counts", () => {
    const b = fill([5, 5, 5, 5, 40, 40, 40, 90, 400, 9000]);
    expect(percentile(b, API_EDGES_MS, 0.5)).toBeLessThanOrEqual(50);
    expect(percentile(b, API_EDGES_MS, 0.95)!).toBeGreaterThan(percentile(b, API_EDGES_MS, 0.5)!);
    expect(percentile(emptyBuckets(API_EDGES_MS), API_EDGES_MS, 0.5)).toBeNull();
  });
  it("merging is adding, so doing it in any order gives the same answer", () => {
    const a = fill([1, 2, 300]), b = fill([20, 4000]);
    expect(mergeBuckets(a, b)).toEqual(mergeBuckets(b, a));
    expect(mergeBuckets(a, b).reduce((x, y) => x + y, 0)).toBe(5);
  });
  it("rates a metric against Google's thresholds", () => {
    expect(rate("LCP", 2000)).toBe("good"); expect(rate("LCP", 3000)).toBe("needs-improvement"); expect(rate("LCP", 5000)).toBe("poor");
    expect(rate("CLS", 0.05)).toBe("good"); expect(rate("INP", null)).toBeNull();
    expect(VITAL_EDGES.CLS.at(-1)).toBe(1);
  });
});

describe("sanitising", () => {
  it("normalises routes", () => {
    expect(normalizeRoute("/a/b/?x=1#y")).toBe("/a/b");
    expect(normalizeRoute("/problems/two-sum")).toBe("/problems/two-sum");
    expect(normalizeRoute(`/x/${"a".repeat(130)}`)).toBeNull();
    expect(normalizeRoute("https://evil.test/x")).toBeNull();
    expect(normalizeRoute(42)).toBeNull();
  });
  it("cleans messages", () => { expect(cleanMessage("a@b.co 1234567 ok")).toBe("[email] # ok"); });
  it("shares deterministically", () => { expect(share("a")).toBe(share("a")); expect(share("a")).not.toBe(share("b")); });
});
