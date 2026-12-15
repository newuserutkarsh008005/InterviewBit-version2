import { describe, expect, it } from "vitest";
import { appStorageBytes, deviceReadings, formatBytes, framesPerSecond, heapReading, parseBrowser, parsePlatform } from "./readings.ts";

describe("diagnostics readings", () => {
  it("formats sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
  });

  it("identifies browsers, checking the most specific first", () => {
    expect(parseBrowser("Mozilla/5.0 Chrome/120.0 Safari/537 Edg/119.0")).toBe("Edge 119");
    expect(parseBrowser("Mozilla/5.0 Chrome/131.0 Safari/537")).toBe("Chrome 131");
    expect(parseBrowser("Mozilla/5.0 Version/17.1 Safari/605")).toBe("Safari 17");
    expect(parseBrowser("curl")).toBe("Unknown");
    expect(parsePlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)")).toBe("macOS");
  });

  it("never invents what the browser does not report", () => {
    const rows = deviceReadings({ userAgent: "x", hardwareConcurrency: 0 } as Navigator, { width: 1440, height: 900 }, 2);
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r])) as Record<string, (typeof rows)[number]>;
    expect(byLabel["Logical processors"]).toMatchObject({ value: "Not reported", available: false });
    expect(byLabel["Device memory"]).toMatchObject({ value: "Not reported", available: false });
    expect(byLabel["Network"]!.available).toBe(false);
    expect(byLabel["Screen"]!.value).toBe("1440 × 900");
    expect(heapReading({} as Performance)).toMatchObject({ value: "Not reported", available: false });
  });

  it("labels device memory as an approximation", () => {
    const row = deviceReadings({ userAgent: "x", hardwareConcurrency: 8, deviceMemory: 8 } as unknown as Navigator, { width: 1, height: 1 }, 1).find((r) => r.label === "Device memory")!;
    expect(row.value).toBe("about 8 GB");
    expect(row.note).toMatch(/not physical RAM/);
  });

  it("measures frame rate from timestamps and app storage by prefix", () => {
    expect(framesPerSecond([0, 16.67, 33.33, 50])).toBeCloseTo(60, 0);
    expect(framesPerSecond([5])).toBeNull();
    const data: Record<string, string> = { "ibos.a": "xxxx", other: "yyyyyyyy" };
    const storage = { length: 2, key: (i: number) => Object.keys(data)[i] ?? null, getItem: (k: string) => data[k] ?? null };
    expect(appStorageBytes(storage)).toBe(("ibos.a".length + 4) * 2);
  });
});
