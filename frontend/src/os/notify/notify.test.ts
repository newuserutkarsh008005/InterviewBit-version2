import { beforeEach, describe, expect, it, vi } from "vitest";
import { add, ago, dismiss, KEEP, markAllRead, markRead, parseNotes, parsePrefs, PREF_DEFAULTS, serverTarget, unread, type LocalNote } from "./model.ts";
import { clearNotes, dismissNote, dropToast, pushNote, readAllNotes, readNote, resetNotifyStore, setNotifyPrefs } from "./store.ts";

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }; };

describe("local notifications", () => {
  it("adds newest first, unread, with the app it concerns", () => {
    let list: LocalNote[] = [];
    ({ list } = add(list, { title: "Focus session complete", category: "focus", appId: "focus", path: "/focus" }, PREF_DEFAULTS, 1000, "a"));
    ({ list } = add(list, { title: "Back online", category: "system", level: "success" }, PREF_DEFAULTS, 2000, "b"));
    expect(list.map((n) => n.id)).toEqual(["b", "a"]);
    expect(list[1]).toMatchObject({ read: false, appId: "focus", path: "/focus", level: "info" });
    expect(unread(list)).toBe(2);
  });
  it("keeps nothing for a kind that is switched off", () => {
    const prefs = { ...PREF_DEFAULTS, categories: { ...PREF_DEFAULTS.categories, focus: false } };
    expect(add([], { title: "x", category: "focus" }, prefs, 1, "a")).toEqual({ list: [], note: null });
  });
  it("ignores blank titles and an identical note repeated within ten seconds", () => {
    expect(add([], { title: "   ", category: "system" }, PREF_DEFAULTS, 1, "a").note).toBeNull();
    const first = add([], { title: "Offline", category: "system" }, PREF_DEFAULTS, 1000, "a");
    expect(add(first.list, { title: "Offline", category: "system" }, PREF_DEFAULTS, 5000, "b").note).toBeNull();
    expect(add(first.list, { title: "Offline", category: "system" }, PREF_DEFAULTS, 20_000, "b").note).not.toBeNull();
  });
  it("caps the history and refuses paths that leave the app", () => {
    let list: LocalNote[] = [];
    for (let i = 0; i < KEEP + 20; i++) ({ list } = add(list, { title: `n${i}`, category: "system" }, PREF_DEFAULTS, i * 20_000, `i${i}`));
    expect(list).toHaveLength(KEEP);
    expect(add([], { title: "x", category: "system", path: "https://evil.example" }, PREF_DEFAULTS, 1, "a").note!.path).toBeNull();
  });
  it("marks one or all read, and dismisses", () => {
    const { list } = add(add([], { title: "a", category: "system" }, PREF_DEFAULTS, 1, "1").list, { title: "b", category: "system" }, PREF_DEFAULTS, 2, "2");
    expect(unread(markRead(list, "1"))).toBe(1);
    expect(markRead(list, "nope")).toEqual(list);
    expect(unread(markAllRead(list))).toBe(0);
    expect(markAllRead(markAllRead(list))).toEqual(markAllRead(list));
    expect(dismiss(list, "1").map((n) => n.id)).toEqual(["2"]);
  });
  it("survives corrupt or hostile storage", () => {
    expect(parseNotes("{nope")).toEqual([]);
    expect(parseNotes(JSON.stringify({ a: 1 }))).toEqual([]);
    expect(parseNotes(JSON.stringify([{ id: 1 }, null, { id: "a", title: "t", at: 5, level: "bad", category: "bad", path: "http://x", read: "yes" }, { id: "a", title: "dup", at: 6 }]))).toEqual([
      { id: "a", title: "t", body: "", level: "info", category: "system", appId: null, path: null, at: 5, read: false },
    ]);
    expect(parsePrefs("{oops")).toEqual(PREF_DEFAULTS);
    expect(parsePrefs(JSON.stringify({ toasts: "no", quiet: true, categories: { focus: false, x: false } }))).toEqual({ ...PREF_DEFAULTS, quiet: true, categories: { ...PREF_DEFAULTS.categories, focus: false } });
  });
});

describe("account notifications", () => {
  it("lead to the thing they are about, and only to known places", () => {
    expect(serverTarget({ type: "INTERVIEW_COMPLETED", data: { interviewId: "abc-123" } })).toEqual({ appId: "interview", path: "/interviews/abc-123" });
    expect(serverTarget({ type: "CONTEST_FINISHED", data: { contestId: "c" } })).toEqual({ appId: "contest", path: "/contest" });
    expect(serverTarget({ type: "RATING_CHANGED", data: { delta: 4 } })).toEqual({ appId: "reports", path: "/reports" });
    expect(serverTarget({ type: "OTHER", data: null })).toBeNull();
    expect(serverTarget({ type: "INTERVIEW_EXPIRED", data: { interviewId: "../../x" } })).toBeNull();
  });
});

describe("time labels", () => {
  const now = 10_000_000_000;
  it("reads naturally", () => {
    expect(ago(now - 10_000, now)).toBe("just now");
    expect(ago(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(ago(now - 3 * 3_600_000, now)).toBe("3 h ago");
    expect(ago(now - 2 * 86_400_000, now)).toBe("2 d ago");
    expect(ago(now + 5000, now)).toBe("just now");
  });
});

describe("notification store", () => {
  let storage: ReturnType<typeof mem>;
  beforeEach(() => { storage = mem(); vi.stubGlobal("localStorage", storage); resetNotifyStore(); vi.useFakeTimers(); });
  it("persists per account and pops up a brief toast that goes away", () => {
    const n = pushNote("u1", { title: "Saved", category: "data" })!;
    expect(JSON.parse(storage.m.get("ibos.inbox.v1:u1")!)).toHaveLength(1);
    expect(storage.m.has("ibos.inbox.v1:u2")).toBe(false);
    vi.advanceTimersByTime(7000);
    dropToast("u1", n.id);
    readNote("u1", n.id);
    expect(JSON.parse(storage.m.get("ibos.inbox.v1:u1")!)[0].read).toBe(true);
  });
  it("stores but does not pop up when quiet", async () => {
    const { useNotifications } = await import("./store.ts");
    expect(typeof useNotifications).toBe("function");
    setNotifyPrefs("u1", { quiet: true });
    expect(pushNote("u1", { title: "Quiet one", category: "system" })).not.toBeNull();
    pushNote("u1", { title: "Focus one", category: "system" }, true);
    expect(JSON.parse(storage.m.get("ibos.inbox.v1:u1")!)).toHaveLength(2);
  });
  it("respects switched-off kinds, and clears or dismisses", () => {
    setNotifyPrefs("u1", { categories: { practice: false } });
    expect(pushNote("u1", { title: "Accepted", category: "practice" })).toBeNull();
    const a = pushNote("u1", { title: "A", category: "system" })!;
    pushNote("u1", { title: "B", category: "system" });
    dismissNote("u1", a.id);
    expect(JSON.parse(storage.m.get("ibos.inbox.v1:u1")!).map((x: LocalNote) => x.title)).toEqual(["B"]);
    readAllNotes("u1");
    clearNotes("u1");
    expect(JSON.parse(storage.m.get("ibos.inbox.v1:u1")!)).toEqual([]);
    expect(JSON.parse(storage.m.get("ibos.notifyprefs.v1:u1")!).categories.practice).toBe(false);
  });
});
