import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { editorChanged, editorClosed, editorOpened, resetActivity, runEnded, runStarted, snapshot, tracked } from "./bus.ts";

describe("activity bus", () => {
  beforeEach(() => { resetActivity(); vi.useFakeTimers(); });
  afterEach(() => vi.useRealTimers());

  it("counts open editors and never goes below zero", () => {
    editorOpened(); editorOpened();
    expect(snapshot().editors).toBe(2);
    editorClosed(); editorClosed(); editorClosed();
    expect(snapshot().editors).toBe(0);
  });
  it("folds keystrokes into batches, so typing does not flood subscribers", () => {
    for (let i = 0; i < 40; i++) editorChanged();
    expect(snapshot().edits).toBe(0);
    vi.advanceTimersByTime(300);
    expect(snapshot().edits).toBe(40);
    expect(snapshot().lastEditAt).not.toBeNull();
    editorChanged(); vi.advanceTimersByTime(300);
    expect(snapshot().edits).toBe(41);
  });
  it("tracks a run from start to end", () => {
    runStarted();
    expect(snapshot().inFlight).toBe(1);
    runEnded("tests", { verdict: "WRONG_ANSWER", ok: false, ms: 120.4, slug: "two-sum" });
    expect(snapshot()).toMatchObject({ inFlight: 0, runs: { run: 0, tests: 1, submit: 0 }, failed: 0, last: { kind: "tests", verdict: "WRONG_ANSWER", ok: false, ms: 120, slug: "two-sum" } });
  });
  it("records a run that finishes with a verdict, and counts one that throws", async () => {
    await expect(tracked("submit", "a", async () => ({ verdict: "ACCEPTED" }))).resolves.toEqual({ verdict: "ACCEPTED" });
    expect(snapshot().last).toMatchObject({ kind: "submit", ok: true, verdict: "ACCEPTED" });
    await expect(tracked("run", null, async () => { throw new Error("offline"); })).rejects.toThrow("offline");
    expect(snapshot()).toMatchObject({ inFlight: 0, failed: 1, runs: { run: 1, submit: 1, tests: 0 }, last: { kind: "run", ok: false, verdict: null } });
  });
  it("treats a plain program run as ok, since it has no verdict to be right or wrong", async () => {
    await tracked("run", null, async () => ({ verdict: null }));
    expect(snapshot().last!.ok).toBe(true);
  });
  it("starts clean", () => { editorOpened(); resetActivity(); expect(snapshot()).toMatchObject({ editors: 0, edits: 0, last: null, runs: { run: 0, tests: 0, submit: 0 } }); });
});
