import { describe, expect, it } from "vitest";
import { begin, clockText, elapsedSec, finish, note, overran, parseStore, progress, push, remainingSec, totals } from "./store.ts";

const T0 = Date.UTC(2026, 11, 15, 10, 0, 0);
const make = (over: Partial<Parameters<typeof begin>[0]> = {}) => begin({ id: "a", label: " Two Sum ", questionSlug: "two-sum", plannedSec: 1500, ...over }, T0);

describe("focus store", () => {
  it("counts down from the planned time and never goes negative", () => {
    const r = make();
    expect(remainingSec(r, T0 + 600_000)).toBe(900);
    expect(remainingSec(r, T0 + 9_999_000)).toBe(0);
    expect(progress(r, T0 + 750_000)).toBe(0.5);
    expect(progress(r, T0 + 9_999_000)).toBe(1);
    expect(r.label).toBe("Two Sum");
  });
  it("clamps the planned length to what the server accepts", () => {
    expect(make({ plannedSec: 5 }).plannedSec).toBe(60);
    expect(make({ plannedSec: 999_999 }).plannedSec).toBe(14_400);
  });
  it("freezes elapsed time once the session has ended", () => {
    const ended = finish(make(), "completed", T0 + 400_000);
    expect(elapsedSec(ended, T0 + 9_000_000)).toBe(400);
    expect(ended.status).toBe("completed");
  });
  it("recognises a session that ran on while the page was closed", () => {
    expect(overran(make(), T0 + 1_500_000 + 60_000)).toBe(false);
    expect(overran(make(), T0 + 1_500_000 + 600_000)).toBe(true);
  });
  it("tallies what happened inside the session, counting only accepted submissions", () => {
    let r = make();
    r = note(r, "run", false); r = note(r, "tests", false); r = note(r, "submit", false); r = note(r, "submit", true);
    expect(r.activity).toEqual({ runs: 1, tests: 1, submits: 2, accepted: 1 });
    expect(note(r, "tests", true).activity.accepted).toBe(1); // a passing run is not a submission
  });
  it("moves a finished session into history, newest first, without duplicates", () => {
    const one = finish(make({ id: "one" }), "completed", T0 + 1000), two = finish(make({ id: "two" }), "abandoned", T0 + 2000);
    let store = push({ active: null, history: [] }, one);
    store = push(store, two); store = push(store, one);
    expect(store.history.map((h) => h.id)).toEqual(["one", "two"]);
    expect(store.active).toBeNull();
  });
  it("survives corrupt or hostile storage", () => {
    expect(parseStore("{nope")).toEqual({ active: null, history: [] });
    expect(parseStore(null)).toEqual({ active: null, history: [] });
    const s = parseStore(JSON.stringify({ active: { id: "x", startedAt: "yesterday", status: "active" }, history: [null, { id: "h", startedAt: T0, status: "completed", plannedSec: 1, activity: { runs: -5, tests: "x" } }, { id: "z", startedAt: T0, status: "active" }] }));
    expect(s.active).toBeNull();
    expect(s.history).toHaveLength(1);
    expect(s.history[0]).toMatchObject({ plannedSec: 60, activity: { runs: 0, tests: 0 } });
  });
  it("restores an active session as it was saved", () => {
    const saved = JSON.stringify({ active: make(), history: [] });
    expect(parseStore(saved).active).toMatchObject({ id: "a", status: "active", plannedSec: 1500 });
  });
  it("totals only completed time inside the window", () => {
    const day = 86_400_000;
    const done = (id: string, at: number, sec: number) => finish(make({ id, startedAt: at }), "completed", at + sec * 1000);
    const h = [done("a", T0, 1500), done("b", T0 - day, 600), finish(make({ id: "c", startedAt: T0 }), "abandoned", T0 + 5000), done("old", T0 - 60 * day, 9999)];
    const t = totals(h, 30, T0 + 1000);
    expect(t).toMatchObject({ sessions: 3, completed: 2, abandoned: 1, focusedSec: 2100, averageSec: 1050, activeDays: 2 });
    expect(t.completionRate).toBeCloseTo(2 / 3);
    expect(totals([], 30).completionRate).toBeNull();
  });
  it("formats the clock", () => { expect([clockText(0), clockText(65), clockText(3725), clockText(-5)]).toEqual(["00:00", "01:05", "1:02:05", "00:00"]); });
});
