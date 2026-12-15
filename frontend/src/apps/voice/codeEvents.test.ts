import { describe, expect, it } from "vitest";
import { canReportRun, EDIT_MIN_GAP_MS, EDIT_QUIET_MS, newWatch, nextEvent, observe, sent, STUCK_AFTER_MS } from "./codeEvents.ts";

const L = 20000;
const typed = (code: string, at: number, w = newWatch()) => observe(w, code, "python", at, L);

describe("code events", () => {
  it("says nothing before the candidate has changed anything", () => {
    expect(nextEvent(newWatch(), 1e6)).toBeNull();
  });
  it("waits for a pause in typing before reporting an edit", () => {
    const w = typed("def f(", 1000);
    expect(nextEvent(w, 1000 + EDIT_QUIET_MS - 1)).toBeNull();
    expect(nextEvent(w, 1000 + EDIT_QUIET_MS)).toBe("edit");
  });
  it("keeps waiting while typing continues", () => {
    let w = typed("a", 0); w = observe(w, "ab", "python", 3000, L);
    expect(nextEvent(w, 3000 + EDIT_QUIET_MS - 1)).toBeNull();
  });
  it("does not report the same code twice, and respects the minimum gap between edits", () => {
    let w = typed("a", 0); w = sent(w, "edit", 4000);
    expect(nextEvent(w, 50_000)).toBeNull();
    w = observe(w, "ab", "python", 5000, L);
    expect(nextEvent(w, 5000 + EDIT_QUIET_MS)).toBeNull();           // quiet enough, but only 8 s after the last send
    expect(nextEvent(w, 4000 + EDIT_MIN_GAP_MS)).toBe("edit");
  });
  it("treats a language change as a change, and the same code again as none", () => {
    let w = typed("x", 0); w = sent(w, "edit", 4000);
    expect(observe(w, "x", "python", 9000, L)).toBe(w);
    w = observe(w, "x", "javascript", 9000, L);
    expect(w.version).toBe(2); expect(nextEvent(w, 9000 + EDIT_QUIET_MS + EDIT_MIN_GAP_MS)).toBe("edit");
  });
  it("reports being stuck once after a long stillness, and again only after the code changes", () => {
    let w = typed("x", 0); w = sent(w, "edit", 4000);
    expect(nextEvent(w, STUCK_AFTER_MS - 1)).toBeNull();
    expect(nextEvent(w, STUCK_AFTER_MS)).toBe("stuck");
    w = sent(w, "stuck", STUCK_AFTER_MS);
    expect(nextEvent(w, STUCK_AFTER_MS * 5)).toBeNull();
    w = observe(w, "xy", "python", STUCK_AFTER_MS * 5, L); w = sent(w, "edit", STUCK_AFTER_MS * 5 + 5000);
    expect(nextEvent(w, STUCK_AFTER_MS * 5 + STUCK_AFTER_MS + 5000)).toBe("stuck");
  });
  it("does not call someone stuck while an edit is still unsent: the edit goes first", () => {
    const w = typed("x", 0);
    expect(nextEvent(w, STUCK_AFTER_MS + 1000)).toBe("edit");
  });
  it("sends nothing when the code is too long, and says so", () => {
    const w = observe(newWatch(), "x".repeat(21), "python", 0, 20);
    expect(w.tooLarge).toBe(true); expect(nextEvent(w, 1e6)).toBeNull(); expect(canReportRun(w)).toBe(false);
    expect(observe(w, "short", "python", 10, 20).tooLarge).toBe(false);
  });
  it("lets a run through only when there is code", () => {
    expect(canReportRun(newWatch())).toBe(false); expect(canReportRun(typed("print(1)", 0))).toBe(true);
  });
});
