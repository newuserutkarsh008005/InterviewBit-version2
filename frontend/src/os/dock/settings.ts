import { useCallback, useState } from "react";
import type { DockSide } from "../../ui/Dock";

export type DockSettings = { order: string[]; pinned: string[]; side: DockSide; size: number; magnification: number; autoHide: boolean };

export const PINNED = ["dashboard", "questions", "studio", "interview", "reports"];
export const DOCK_DEFAULTS: DockSettings = { order: [], pinned: PINNED, side: "bottom", size: 44, magnification: 0.35, autoHide: false };
export const SIZE = { min: 36, max: 64 };
export const MAGNIFICATION_MAX = 0.8;

/* One entry per account. Bump the version if the shape changes. */
export const dockKey = (owner: string) => `ibos.dock.v1:${owner}`;

const between = (value: unknown, low: number, high: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback;

/** Keeps only valid values. The order always lists every app once: unknown ids are dropped, new apps go last. */
export function parseDock(raw: string | null, appIds: string[]): DockSettings {
  let data: Record<string, unknown> = {};
  try { data = Object(JSON.parse(raw ?? "{}")); } catch { /* corrupt: use defaults */ }
  const saved = Array.isArray(data.order) ? data.order.filter((id): id is string => appIds.includes(id as string)) : [];
  return {
    order: [...new Set([...saved, ...appIds])],
    pinned: Array.isArray(data.pinned) ? data.pinned.filter((id): id is string => appIds.includes(id as string)) : PINNED.filter((id) => appIds.includes(id)),
    side: data.side === "left" || data.side === "right" ? data.side : "bottom",
    size: between(data.size, SIZE.min, SIZE.max, DOCK_DEFAULTS.size),
    magnification: between(data.magnification, 0, MAGNIFICATION_MAX, DOCK_DEFAULTS.magnification),
    autoHide: data.autoHide === true,
  };
}

function load(owner: string | null, appIds: string[]): DockSettings {
  let raw: string | null = null;
  try { if (owner) raw = localStorage.getItem(dockKey(owner)); } catch { /* storage blocked */ }
  return parseDock(raw, appIds);
}

/** Dock preferences for one account; a null owner keeps changes in memory only. */
export function useDockSettings(owner: string | null, appIds: string[]) {
  const [snapshot, setSnapshot] = useState(() => ({ owner, value: load(owner, appIds) }));
  if (snapshot.owner !== owner) setSnapshot({ owner, value: load(owner, appIds) });

  const update = useCallback((patch: Partial<DockSettings>) => setSnapshot((current) => {
    const value = { ...current.value, ...patch };
    try { if (current.owner) localStorage.setItem(dockKey(current.owner), JSON.stringify(value)); } catch { /* keep in memory */ }
    return { owner: current.owner, value };
  }), []);

  return [snapshot.value, update] as const;
}
