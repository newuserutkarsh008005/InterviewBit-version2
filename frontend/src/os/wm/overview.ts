import { focused, type State } from "./state.ts";

export type WindowRow = { id: string; appId: string; app: string; workspace: string; state: "focused" | "visible" | "minimized" | "elsewhere"; layout: string; path: string };
export type WorkspaceRow = { id: string; name: string; active: boolean; windows: number; visible: number; minimized: number; app: string | null };

const LAYOUT: Record<string, string> = { normal: "Floating", maximized: "Maximized", left: "Left half", right: "Right half", tl: "Top left", tr: "Top right", bl: "Bottom left", br: "Bottom right" };

/** One row per open window, front to back, in plain words. */
export function windowRows(state: State, appLabel: (id: string) => string): WindowRow[] {
  const front = focused(state);
  return [...state.windows].sort((a, b) => b.z - a.z).map((w) => {
    const ws = state.workspaces.find((x) => x.id === w.workspaceId);
    return {
      id: w.id, appId: w.appId, app: appLabel(w.appId), workspace: ws?.name ?? "Unknown", path: w.path, layout: LAYOUT[w.mode] ?? w.mode,
      state: w.minimized ? "minimized" : w.workspaceId !== state.active ? "elsewhere" : w.id === front?.id ? "focused" : "visible",
    };
  });
}

/** What each workspace holds and which app is in front on it. */
export function workspaceRows(state: State, appLabel: (id: string) => string): WorkspaceRow[] {
  return state.workspaces.map((ws) => {
    const mine = state.windows.filter((w) => w.workspaceId === ws.id);
    const top = mine.filter((w) => !w.minimized).sort((a, b) => b.z - a.z)[0];
    return { id: ws.id, name: ws.name, active: ws.id === state.active, windows: mine.length, visible: mine.filter((w) => !w.minimized).length, minimized: mine.filter((w) => w.minimized).length, app: top ? appLabel(top.appId) : null };
  });
}
