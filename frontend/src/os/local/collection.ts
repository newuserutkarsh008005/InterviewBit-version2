import { useSyncExternalStore } from "react";

/*
 * Local-first lists (notes, snippets), one per account, stored only in this browser.
 * A write the browser refuses stays in memory and is reported, never silently dropped.
 */
export type Item = { id: string; title: string; body: string; tag: string; updatedAt: number };
export type Kind = "notes" | "snippets";

export const storeKey = (kind: Kind, owner: string) => `ibos.${kind}.v1:${owner}`;

export function parseItems(raw: string | null): Item[] {
  let data: unknown = [];
  try { data = JSON.parse(raw ?? "[]"); } catch { return []; }
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  return data.flatMap((value) => {
    const { id, title, body, tag, updatedAt } = Object(value);
    if (typeof id !== "string" || typeof body !== "string" || seen.has(id)) return [];
    seen.add(id);
    return [{ id, body, title: typeof title === "string" ? title : "", tag: typeof tag === "string" ? tag : "", updatedAt: Number(updatedAt) || 0 }];
  });
}

const cache = new Map<string, Item[]>();
const failed = new Set<string>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const raw = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };

export function readItems(kind: Kind, owner: string): Item[] {
  const key = storeKey(kind, owner);
  let items = cache.get(key);
  if (!items) cache.set(key, (items = parseItems(raw(key))));
  return items;
}

function write(kind: Kind, owner: string, items: Item[]) {
  const key = storeKey(kind, owner);
  cache.set(key, items);
  try { localStorage.setItem(key, JSON.stringify(items)); failed.delete(key); } catch { failed.add(key); }
  emit();
}

export function saveItem(kind: Kind, owner: string, item: Item) {
  const items = readItems(kind, owner);
  write(kind, owner, items.some((i) => i.id === item.id) ? items.map((i) => (i.id === item.id ? item : i)) : [item, ...items]);
}

export const removeItem = (kind: Kind, owner: string, id: string) => write(kind, owner, readItems(kind, owner).filter((item) => item.id !== id));
export const newItem = (patch: Partial<Item> = {}): Item => ({ id: crypto.randomUUID(), title: "", body: "", tag: "", updatedAt: Date.now(), ...patch });

/** Adds items this account does not have; where both have one, the newer text wins. */
export function mergeItems(kind: Kind, owner: string, incoming: Item[]): number {
  const byId = new Map(readItems(kind, owner).map((item) => [item.id, item]));
  let changed = 0;
  for (const item of incoming) {
    const mine = byId.get(item.id);
    if (!mine || item.updatedAt > mine.updatedAt) { byId.set(item.id, item); changed++; }
  }
  if (changed) write(kind, owner, [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt));
  return changed;
}

/** Items made while signed out follow the user in. */
export function adoptGuestItems(kind: Kind, owner: string) {
  if (owner === "guest") return;
  const guest = readItems(kind, "guest");
  if (!guest.length) return;
  mergeItems(kind, owner, guest);
  // only drop the originals once the copy is safely stored
  if (!failed.has(storeKey(kind, owner))) write(kind, "guest", []);
}

export function useItems(kind: Kind, owner: string) {
  const items = useSyncExternalStore(subscribe, () => readItems(kind, owner));
  const unsaved = useSyncExternalStore(subscribe, () => failed.has(storeKey(kind, owner)));
  return { items, unsaved };
}

export function resetCollections() { cache.clear(); failed.clear(); }

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => { if (event.key && cache.has(event.key) && !failed.has(event.key)) { cache.delete(event.key); emit(); } });
}
