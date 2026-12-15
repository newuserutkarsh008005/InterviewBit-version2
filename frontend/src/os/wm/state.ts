import { defaultRect, type Mode, type Rect, type Size } from "./geometry.ts";

export type Win = {
  id: string;
  appId: string;
  workspaceId: string;
  path: string;
  /** Floating geometry; kept while maximized or snapped as the size to restore to. New windows open maximized, with this as where Restore goes. */
  rect: Rect;
  mode: Mode;
  minimized: boolean;
  z: number;
};
export type Workspace = { id: string; name: string };
export type State = { windows: Win[]; workspaces: Workspace[]; active: string; seq: number };

export const MAX_WORKSPACES = 9;

export const emptyState = (): State => ({ windows: [], workspaces: [{ id: "ws1", name: "Workspace 1" }], active: "ws1", seq: 2 });

/** The active window: topmost visible one on the current workspace. */
export function focused(state: State): Win | undefined {
  return state.windows
    .filter((win) => win.workspaceId === state.active && !win.minimized)
    .reduce<Win | undefined>((top, win) => (!top || win.z > top.z ? win : top), undefined);
}

export type Action =
  | { type: "open"; appId: string; path: string; bounds: Size }
  | { type: "focus" | "close" | "minimize" | "toggleMaximize"; id: string }
  | { type: "setRect"; id: string; rect: Rect }
  | { type: "setMode"; id: string; mode: Mode }
  | { type: "move"; id: string; workspaceId: string }
  | { type: "minimizeAll" | "addWorkspace" }
  | { type: "switch" | "removeWorkspace"; workspaceId: string }
  | { type: "cycle"; by: 1 | -1 }
  | { type: "rename"; workspaceId: string; name: string };

function patch(state: State, id: string, change: Partial<Win>): State {
  return { ...state, windows: state.windows.map((win) => (win.id === id ? { ...win, ...change } : win)) };
}

/** Bring to front, un-minimize and show its workspace. Window order in the array never changes, so nothing remounts. */
function raise(state: State, id: string): State {
  const target = state.windows.find((win) => win.id === id);
  if (!target) return state;
  if (focused(state)?.id === id && state.windows.every((win) => win.id === id || win.z < target.z)) return state;
  const order = [...state.windows].sort((a, b) => Number(a.id === id) - Number(b.id === id) || a.z - b.z).map((win) => win.id);
  return {
    ...state,
    active: target.workspaceId,
    windows: state.windows.map((win) => ({ ...win, z: order.indexOf(win.id) + 1, minimized: win.id === id ? false : win.minimized })),
  };
}

export function reduce(state: State, action: Action): State {
  switch (action.type) {
    case "open": {
      const existing = state.windows.find((win) => win.appId === action.appId);
      if (existing) {
        const moved = existing.path === action.path ? state : patch(state, existing.id, { path: action.path });
        return raise(moved, existing.id);
      }
      const id = `w${state.seq}`;
      const slot = state.windows.filter((win) => win.workspaceId === state.active).length;
      const win: Win = { id, appId: action.appId, path: action.path, workspaceId: state.active, rect: defaultRect(slot, action.bounds), mode: "maximized", minimized: false, z: 0 };
      return raise({ ...state, seq: state.seq + 1, windows: [...state.windows, win] }, id);
    }
    case "focus": return raise(state, action.id);
    case "close": return { ...state, windows: state.windows.filter((win) => win.id !== action.id) };
    case "minimize": return patch(state, action.id, { minimized: true });
    case "minimizeAll":
      if (!focused(state)) return state;
      return { ...state, windows: state.windows.map((win) => (win.workspaceId === state.active ? { ...win, minimized: true } : win)) };
    case "setRect": return patch(state, action.id, { rect: action.rect, mode: "normal" });
    case "setMode": return patch(state, action.id, { mode: action.mode });
    case "toggleMaximize": {
      const win = state.windows.find((w) => w.id === action.id);
      return win ? patch(state, win.id, { mode: win.mode === "maximized" ? "normal" : "maximized" }) : state;
    }
    case "move":
      return state.workspaces.some((ws) => ws.id === action.workspaceId) ? patch(state, action.id, { workspaceId: action.workspaceId }) : state;
    case "switch":
      return state.active !== action.workspaceId && state.workspaces.some((ws) => ws.id === action.workspaceId) ? { ...state, active: action.workspaceId } : state;
    case "cycle": {
      const count = state.workspaces.length;
      const index = state.workspaces.findIndex((ws) => ws.id === state.active);
      return count < 2 ? state : { ...state, active: state.workspaces[(index + action.by + count) % count]!.id };
    }
    case "addWorkspace": {
      if (state.workspaces.length >= MAX_WORKSPACES) return state;
      const names = new Set(state.workspaces.map((ws) => ws.name));
      let n = 1;
      while (names.has(`Workspace ${n}`)) n++;
      const id = `ws${state.seq}`;
      return { ...state, seq: state.seq + 1, active: id, workspaces: [...state.workspaces, { id, name: `Workspace ${n}` }] };
    }
    case "removeWorkspace": {
      const index = state.workspaces.findIndex((ws) => ws.id === action.workspaceId);
      if (index < 0 || state.workspaces.length === 1) return state;
      const workspaces = state.workspaces.filter((ws) => ws.id !== action.workspaceId);
      const heir = workspaces[Math.max(0, index - 1)]!.id;
      // Windows are never closed by deleting a workspace; they move next door.
      return { ...state, workspaces, active: state.active === action.workspaceId ? heir : state.active,
        windows: state.windows.map((win) => (win.workspaceId === action.workspaceId ? { ...win, workspaceId: heir } : win)) };
    }
    case "rename": {
      const name = action.name.trim().slice(0, 40);
      return name ? { ...state, workspaces: state.workspaces.map((ws) => (ws.id === action.workspaceId ? { ...ws, name } : ws)) } : state;
    }
  }
}


