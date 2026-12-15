import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adoptGuestItems, mergeItems, newItem, parseItems, readItems, removeItem, resetCollections, saveItem } from "./collection.ts";

let disk: Map<string, string>;
let full = false;
beforeEach(() => {
  disk = new Map(); full = false;
  vi.stubGlobal("localStorage", { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => { if (full) throw new Error("full"); disk.set(k, v); } });
});
afterEach(() => { vi.unstubAllGlobals(); resetCollections(); });

describe("local collections", () => {
  it("persist per account and kind", () => {
    saveItem("notes", "u1", newItem({ id: "a", title: "one" }));
    resetCollections();
    expect(readItems("notes", "u1").map((i) => i.title)).toEqual(["one"]);
    expect(readItems("notes", "u2")).toEqual([]);
    expect(readItems("snippets", "u1")).toEqual([]);
    removeItem("notes", "u1", "a");
    expect(readItems("notes", "u1")).toEqual([]);
  });

  it("drop invalid and duplicate entries", () => {
    expect(parseItems("{")).toEqual([]);
    expect(parseItems(JSON.stringify([{ id: "a", body: "x" }, { id: "a", body: "y" }, { id: 2 }]))).toHaveLength(1);
  });

  it("merge without overwriting newer text", () => {
    saveItem("notes", "u1", newItem({ id: "a", body: "new", updatedAt: 10 }));
    expect(mergeItems("notes", "u1", [newItem({ id: "a", body: "old", updatedAt: 5 }), newItem({ id: "b", updatedAt: 1 })])).toBe(1);
    expect(readItems("notes", "u1").find((i) => i.id === "a")!.body).toBe("new");
  });

  it("keep guest items if the account copy cannot be stored", () => {
    saveItem("notes", "guest", newItem({ id: "g" }));
    full = true;
    adoptGuestItems("notes", "u1");
    resetCollections();
    expect(readItems("notes", "guest")).toHaveLength(1);
    full = false;
    adoptGuestItems("notes", "u1");
    expect(readItems("notes", "u1")).toHaveLength(1);
    expect(readItems("notes", "guest")).toEqual([]);
  });
});
