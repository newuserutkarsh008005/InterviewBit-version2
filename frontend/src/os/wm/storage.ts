import type { Mode, Rect } from "./geometry.ts";
import { emptyState, MAX_WORKSPACES, type State, type Win, type Workspace } from "./state.ts";

/* Layout only (window positions, paths, workspace names), one entry per account. Bump the version if the shape changes. */
export const layoutKey = (owner: string) => `ibos.layout.v1:${owner}`;

const MODES: Mode[] = ["normal", "maximized", "left", "right", "tl", "tr", "bl", "br"];
const record = (value: unknown): Record<string, unknown> => Object(value);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Rebuilds the state from untrusted storage, dropping anything that no longer fits. */
export function parseLayout(raw: string | null, appIdFor: (path: string) => string | undefined): State {
  let data: Record<string, unknown> = {};
  try { data = record(JSON.parse(raw ?? "null")); } catch { /* corrupt */ }

  const workspaces: Workspace[] = [];
  for (const item of Array.isArray(data.workspaces) ? data.workspaces : []) {
    const { id, name } = record(item);
    if (typeof id === "string" && typeof name === "string" && workspaces.length < MAX_WORKSPACES && !workspaces.some((ws) => ws.id === id)) {
      workspaces.push({ id, name: name.slice(0, 40) });
    }
  }
  if (!workspaces.length) return emptyState();

  const windows: Win[] = [];
  for (const item of Array.isArray(data.windows) ? data.windows : []) {
    const { id, appId, workspaceId, path, rect, mode, minimized, z } = record(item);
    const { x, y, w, h } = record(rect);
    if (typeof id !== "string" || typeof appId !== "string" || typeof path !== "string") continue;
    // single problems moved from the question list's window to the editor app
    const owner = appId === "questions" && appIdFor(path) === "studio" ? "studio" : appId;
    if (appIdFor(path) !== owner) continue;
    if (!finite(x) || !finite(y) || !finite(w) || !finite(h) || !finite(z) || !MODES.includes(mode as Mode)) continue;
    if (windows.some((win) => win.id === id || win.appId === owner)) continue;
    windows.push({
      id, appId: owner, path, z, mode: mode as Mode, minimized: minimized === true, rect: { x, y, w, h } as Rect,
      workspaceId: workspaces.some((ws) => ws.id === workspaceId) ? (workspaceId as string) : workspaces[0]!.id,
    });
  }

  const used = [...windows, ...workspaces].map((item) => Number(item.id.replace(/\D/g, "")) || 0);
  return {
    windows, workspaces,
    active: workspaces.some((ws) => ws.id === data.active) ? (data.active as string) : workspaces[0]!.id,
    seq: Math.max(finite(data.seq) ? data.seq : 1, ...used.map((n) => n + 1)),
  };
}

export function loadLayout(owner: string, appIdFor: (path: string) => string | undefined): State {
  try { return parseLayout(localStorage.getItem(layoutKey(owner)), appIdFor); } catch { return emptyState(); }
}

export function saveLayout(owner: string, state: State): void {
  try { localStorage.setItem(layoutKey(owner), JSON.stringify(state)); } catch { /* storage blocked: keep in memory */ }
}
