import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as store from "./store.ts";

let disk: Map<string, string>;
let full = false;
beforeEach(() => {
  disk = new Map();
  full = false;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => { if (full) throw new Error("QuotaExceededError"); disk.set(key, value); },
    removeItem: (key: string) => { disk.delete(key); },
    key: (i: number) => [...disk.keys()][i] ?? null,
    get length() { return disk.size; },
  });
});
afterEach(() => { vi.unstubAllGlobals(); store.resetDraftMemory(); });

const key = store.draftKey("u1", "practice:two-sum");
const reload = () => store.resetDraftMemory();

describe("drafts", () => {
  it("survive a reload, per language", () => {
    store.setCode(key, "Two Sum", "python", "mine", "starter");
    store.setLanguage(key, "Two Sum", "java");
    store.setCode(key, "Two Sum", "java", "also mine", "");
    reload();
    expect(store.readDraft(key)).toMatchObject({ language: "java", codes: { python: "mine", java: "also mine" } });
  });

  it("never store the starter, but do keep a deliberately emptied editor", () => {
    store.setCode(key, "Two Sum", "python", "starter", "starter");
    expect(disk.size).toBe(0);
    store.setCode(key, "Two Sum", "python", "", "starter");
    reload();
    expect(store.readDraft(key).codes.python).toBe("");
  });

  it("are separate for each account", () => {
    store.setCode(key, "Two Sum", "python", "mine", "");
    expect(store.readDraft(store.draftKey("u2", "practice:two-sum"))).toBe(store.EMPTY_DRAFT);
    expect(store.unsubmittedDrafts("u2")).toEqual([]);
    expect(store.unsubmittedDrafts("u1")).toEqual(["Two Sum"]);
  });

  it("stop counting once submitted, and count again after an edit", () => {
    store.setCode(key, "Two Sum", "python", "v1", "");
    store.markSubmitted(key, "python", "v1");
    expect(store.unsubmittedDrafts("u1")).toEqual([]);
    store.setCode(key, "Two Sum", "python", "v2", "");
    expect(store.unsubmittedDrafts("u1")).toEqual(["Two Sum"]);
  });

  it("move from guest to user on sign-in without replacing the user's own", () => {
    const guest = store.draftKey("guest", "practice:two-sum");
    store.setCode(guest, "Two Sum", "python", "typed signed out", "");
    store.adoptGuestDraft("u1", "practice:two-sum");
    expect(store.readDraft(key).codes.python).toBe("typed signed out");
    expect(disk.has(guest)).toBe(false);
    store.setCode(guest, "Two Sum", "python", "newer guest text", "");
    store.adoptGuestDraft("u1", "practice:two-sum");
    expect(store.readDraft(key).codes.python).toBe("typed signed out");
    expect(disk.has(guest)).toBe(true);
  });

  it("stay in memory and flag the risk when storage is full", () => {
    full = true;
    store.setCode(key, "Two Sum", "python", "mine", "");
    expect(store.readDraft(key).codes.python).toBe("mine");
    expect(store.wouldLoseWork()).toBe(true);
    full = false;
    store.setStdin(key, "Two Sum", "1");
    expect(store.wouldLoseWork()).toBe(false);
  });

  it("are deleted only for the account asked, and ignore corrupt data", () => {
    disk.set(key, "{oops");
    expect(store.readDraft(key).codes).toEqual({});
    store.setCode(key, "a", "python", "x", "");
    store.setCode(store.draftKey("u2", "q"), "b", "python", "y", "");
    store.deleteDrafts("u1");
    expect([...disk.keys()]).toEqual([store.draftKey("u2", "q")]);
  });
});
