import { describe, expect, it } from "vitest";
import { sysinfo } from "./sysinfo.ts";
import { emptyState, reduce } from "../wm/state.ts";

const activity = { editors: 1, edits: 5, lastEditAt: 1, inFlight: 0, runs: { run: 1, tests: 2, submit: 3 }, failed: 0, last: null, since: 0 };
const input = (over = {}) => ({ windows: emptyState(), appLabel: (id: string) => id.toUpperCase(), theme: "dark", wallpaper: "ridgeline", focusMode: false, signedIn: false, activity, online: true, viewport: "1280 × 800", appBytes: 2048, ...over });
const value = (rows: Array<{ label: string; value: string }>, label: string) => rows.find((r) => r.label === label)?.value;

describe("sysinfo", () => {
  it("reports what the desktop counts", () => {
    let windows = emptyState();
    windows = reduce(windows, { type: "open", appId: "studio", path: "/studio", bounds: { w: 1000, h: 700 } });
    windows = reduce(windows, { type: "open", appId: "terminal", path: "/terminal", bounds: { w: 1000, h: 700 } });
    windows = reduce(windows, { type: "minimize", id: "w3" });
    const rows = sysinfo(input({ windows }), [], { label: "JavaScript heap", value: "x", available: false });
    expect(value(rows, "Windows")).toBe("2 open, 1 minimized");
    expect(value(rows, "Focused app")).toBe("STUDIO");
    expect(value(rows, "Runs this session")).toBe("6 (1 programs, 2 test runs, 3 submissions)");
    expect(value(rows, "App data")).toBe("2.0 KB in this browser");
    expect(value(rows, "Editors open")).toBe("1");
  });
  it("says not reported instead of guessing", () => {
    const rows = sysinfo(input(), [{ label: "Device memory", value: "Not reported", note: "x", available: false }, { label: "Browser", value: "Chrome 120", available: true }], { label: "JavaScript heap", value: "whatever", available: false });
    expect(value(rows, "Device memory")).toBe("Not reported");
    expect(value(rows, "JavaScript heap")).toBe("Not reported");
    expect(value(rows, "Browser")).toBe("Chrome 120");
    expect(value(rows, "Focused app")).toBe("None");
    expect(value(rows, "Session")).toBe("Signed out");
  });
});
