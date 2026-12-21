import type { IconName, MenuEntry } from "../../ui";
import type { AppEntry } from "../desktop/apps.ts";
import type { Action, State, Win } from "../wm/state.ts";
import { MAX_WORKSPACES } from "../wm/state.ts";
import type { Snap } from "../wm/geometry.ts";

/*
 * The contents of the menu bar's menus. Labels, icons and handlers for applications come from the application registry
 * (os/desktop/apps.ts); this file only decides where they sit. Every item that existed before is still here: see MENUS.md.
 */

/** Which heading each application sits under in the File menu, by registry id. This is grouping, not a second registry. */
export const APP_CATEGORIES: ReadonlyArray<{ label: string; ids: readonly string[] }> = [
  { label: "Workspace", ids: ["dashboard", "reports", "monitor"] },
  { label: "Coding", ids: ["questions", "studio", "terminal", "visualizer"] },
  { label: "Learning", ids: ["graph", "constellation", "notebook", "snippets", "adaptive", "roadmaps", "player", "reader"] },
  { label: "Interviews & Career", ids: ["interview", "voice", "company", "contest", "oppe", "leaderboard"] },
  { label: "Intelligence & Performance", ids: ["skills", "twin", "stress", "focus", "achievements"] },
  { label: "System", ids: ["settings", "admin"] },
];

/** Windows that roadmaps open for a video or a notes page. They are not launched from the menu, so they are left out of it. */
export const MENU_HIDDEN: ReadonlySet<string> = new Set(["player", "reader"]);

/** The registry's apps in their categories. An app in no category goes under "More", so none can disappear. */
export function categorize(apps: ReadonlyArray<AppEntry>, includeHidden = false): Array<{ label: string; apps: AppEntry[] }> {
  const byId = new Map(apps.map((a) => [a.id, a] as const));
  const placed = new Set<string>();
  const out = APP_CATEGORIES.map((c) => ({
    label: c.label,
    apps: c.ids.flatMap((id) => { const app = byId.get(id); if (!app || placed.has(id) || (!includeHidden && MENU_HIDDEN.has(id))) return []; placed.add(id); return [app]; }),
  })).filter((c) => c.apps.length);
  const rest = apps.filter((a) => !placed.has(a.id) && (includeHidden || !MENU_HIDDEN.has(a.id)));
  return rest.length ? [...out, { label: "More", apps: rest }] : out;
}

type Launch = { prefix?: string; currentId?: string; open: (id: string) => void };
/** One submenu per category, each app launching or focusing its window exactly as before. */
export function launcherItems(apps: ReadonlyArray<AppEntry>, o: Launch): MenuEntry[] {
  return categorize(apps).map((c): MenuEntry => ({
    type: "submenu", label: c.label,
    items: c.apps.map((app): MenuEntry => ({ label: `${o.prefix ?? ""}${app.label}`, icon: o.currentId !== undefined && app.id === o.currentId ? "check" : app.icon, onSelect: () => o.open(app.id) })),
  }));
}

export const section = (label: string, items: MenuEntry[]): MenuEntry[] => (items.length ? [{ type: "heading", label }, ...items] : []);

export type WindowDeps = {
  apps: ReadonlyArray<AppEntry>; state: State; current: Win | undefined; mobile: boolean;
  snaps: ReadonlyArray<readonly [Snap, string]>;
  openApp: (id: string) => void; act: (action: Action) => void; showDesktop: () => void;
};

/** A name for each open window: its app, numbered when the same app is open more than once. */
export function windowTitles(windows: ReadonlyArray<Win>, apps: ReadonlyArray<AppEntry>): Map<string, string> {
  const label = (id: string) => apps.find((a) => a.id === id)?.label ?? id;
  const total = new Map<string, number>();
  for (const w of windows) total.set(w.appId, (total.get(w.appId) ?? 0) + 1);
  const seen = new Map<string, number>();
  return new Map(windows.map((w) => {
    const n = (seen.get(w.appId) ?? 0) + 1; seen.set(w.appId, n);
    return [w.id, total.get(w.appId)! > 1 ? `${label(w.appId)} ${n}` : label(w.appId)] as const;
  }));
}

/** The windows that are open now, this workspace's first. Choosing one raises it, restores it if minimized and shows its workspace. */
export function openWindowItems(d: Pick<WindowDeps, "apps" | "state" | "current" | "act">): MenuEntry[] {
  const { state, current } = d;
  const titles = windowTitles(state.windows, d.apps);
  const space = (id: string) => state.workspaces.find((w) => w.id === id)?.name ?? id;
  const here = state.windows.filter((w) => w.workspaceId === state.active), away = state.windows.filter((w) => w.workspaceId !== state.active);
  const items = [...here, ...away].map((w): MenuEntry => {
    const note = [w.minimized ? "minimized" : "", w.workspaceId !== state.active ? space(w.workspaceId) : ""].filter(Boolean).join(", ");
    return {
      label: note ? `${titles.get(w.id)} (${note})` : titles.get(w.id)!,
      icon: (w.id === current?.id ? "check" : d.apps.find((a) => a.id === w.appId)?.icon) as IconName | undefined,
      onSelect: () => d.act({ type: "focus", id: w.id }),
    };
  });
  return items.length ? items : [{ label: "No open windows", disabled: true, onSelect: () => {} }];
}

export function fileItems(d: Pick<WindowDeps, "apps" | "current" | "act" | "openApp">): MenuEntry[] {
  return [
    ...launcherItems(d.apps, { prefix: "Open ", open: d.openApp }),
    { type: "separator" },
    { label: "Close window", icon: "close", disabled: !d.current, onSelect: () => d.act({ type: "close", id: d.current!.id }) },
  ];
}

export function windowItems(d: WindowDeps): MenuEntry[] {
  const { current } = d;
  return [
    ...section("Desktop", [{ label: "Show desktop", icon: "workspace", disabled: !current, onSelect: d.showDesktop }]),
    ...section("Window controls", [
      { label: "Minimize", icon: "minimize", disabled: !current, onSelect: () => d.act({ type: "minimize", id: current!.id }) },
      { label: current?.mode === "maximized" ? "Restore size" : "Maximize", icon: current?.mode === "maximized" ? "restore" : "maximize", disabled: !current || d.mobile, onSelect: () => d.act({ type: "toggleMaximize", id: current!.id }) },
      { label: "Close window", icon: "close", disabled: !current, onSelect: () => d.act({ type: "close", id: current!.id }) },
    ]),
    ...(d.mobile ? [] : [{ type: "submenu" as const, label: "Arrange windows", items: d.snaps.map(([mode, name]): MenuEntry => ({ label: `Snap to ${name}`, disabled: !current, onSelect: () => d.act({ type: "setMode", id: current!.id, mode }) })) }]),
    ...section("Open windows", openWindowItems(d)),
  ];
}

export function viewItems(d: {
  appearance: MenuEntry[]; dockAutoHide: boolean; setDockAutoHide: (value: boolean) => void; openDockSettings: () => void;
  clock24: boolean; setClock24: (value: boolean) => void; canFullscreen: boolean; toggleFullscreen: () => void;
}): MenuEntry[] {
  return [
    ...section("Appearance", d.appearance),
    ...section("Dock", [
      { label: d.dockAutoHide ? "Keep dock visible" : "Hide dock automatically", onSelect: () => d.setDockAutoHide(!d.dockAutoHide) },
      { label: "Dock settings", icon: "settings", onSelect: d.openDockSettings },
    ]),
    ...section("Display", [
      { label: d.clock24 ? "Use 12-hour clock" : "Use 24-hour clock", onSelect: () => d.setClock24(!d.clock24) },
      { label: "Toggle full screen", disabled: !d.canFullscreen, onSelect: d.toggleFullscreen },
    ]),
  ];
}

export function workspaceItems(d: { state: State; current: Win | undefined; openOverview: () => void; act: (action: Action) => void }): MenuEntry[] {
  const { state, current } = d;
  const others = state.workspaces.filter((ws) => ws.id !== state.active);
  return [
    { label: "Mission Control", icon: "overview", onSelect: d.openOverview },
    { label: "New workspace", disabled: state.workspaces.length >= MAX_WORKSPACES, onSelect: () => d.act({ type: "addWorkspace" }) },
    ...section("Switch workspace", state.workspaces.map((ws): MenuEntry => ({ label: `Switch to ${ws.name}`, icon: ws.id === state.active ? "check" : undefined, disabled: ws.id === state.active, onSelect: () => d.act({ type: "switch", workspaceId: ws.id }) }))),
    ...(current && state.workspaces.length > 1 ? section("Move this window", others.map((ws): MenuEntry => ({ label: `Move window to ${ws.name}`, onSelect: () => d.act({ type: "move", id: current.id, workspaceId: ws.id }) }))) : []),
  ];
}
