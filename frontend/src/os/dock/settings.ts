import { useCallback, useState } from "react";
import type { DockSide } from "../../ui/Dock";

export type DockSettings = {
  order: string[]; pinned: string[];
  /** Default apps this dock has already offered. One that is offered and later unpinned stays unpinned; a new default is pinned once. */
  offered: string[];
  side: DockSide; size: number; magnification: number; autoHide: boolean;
};

export const PINNED = ["dashboard", "questions", "studio", "terminal", "interview", "voice", "reports", "leaderboard"];
/** The defaults before the dock recorded what it had offered. A dock saved back then has had these and nothing else. */
export const LEGACY_PINNED = ["dashboard", "questions", "studio", "interview", "reports"];
export const DOCK_DEFAULTS: DockSettings = { order: [], pinned: PINNED, offered: PINNED, side: "bottom", size: 44, magnification: 0.35, autoHide: false };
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
  const known = (list: unknown) => (Array.isArray(list) ? list.filter((id): id is string => appIds.includes(id as string)) : null);
  const defaults = PINNED.filter((id) => appIds.includes(id));
  const savedPins = known(data.pinned);
  // A saved dock keeps the person's choices. A default app it has never been offered is pinned once, so new apps reach existing users.
  const offered = known(data.offered) ?? LEGACY_PINNED.filter((id) => appIds.includes(id));
  const pinned = savedPins ? [...new Set([...savedPins, ...defaults.filter((id) => !offered.includes(id))])] : defaults;
  return {
    order: [...new Set([...saved, ...appIds])],
    pinned,
    offered: [...new Set([...(savedPins ? offered : []), ...defaults])],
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
