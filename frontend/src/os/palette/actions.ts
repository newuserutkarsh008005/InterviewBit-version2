import type { IconName } from "../../ui/icons";
import type { Theme } from "../look/look.ts";
import { MAX_WORKSPACES } from "../wm/state.ts";
import type { Host } from "../commands/host.ts";
import { SHORTCUTS } from "../commands/shortcuts.ts";

export type Action = { id: string; label: string; keywords?: string; shortcut?: string[]; icon: IconName; run: () => void };

/** The parts of the desktop's state and settings that actions read and change. */
export type ActionEnv = {
  host: Host;
  theme: Theme; focusMode: boolean; diagnostics: boolean; dockHidden: boolean; glass: boolean; quiet: boolean; unread: number; mobile: boolean;
  set: {
    theme(t: Theme): void; focusMode(on: boolean): void; diagnostics(on: boolean): void; dockHidden(on: boolean): void; glass(on: boolean): void;
    quiet(on: boolean): void; markAllRead(): void;
  };
};

const keys = (id: string) => SHORTCUTS.find((s) => s.id === id)?.keys;

/** What a focused window offers beyond the general actions, from the page it is showing. */
export function contextual(win: { appId: string; path: string } | null): Array<{ id: string; label: string; path: string; icon: IconName }> {
  if (!win) return [];
  const slug = /^\/(?:studio|questions)\/([^/]+)$/.exec(win.path)?.[1];
  if (win.appId === "studio" && slug && slug !== "by") {
    return [
      { id: "ctx:focus", label: "Start a Deep Work session on this problem", path: `/focus/${slug}`, icon: "focus" },
      { id: "ctx:explorer", label: "Find similar problems in Problem Explorer", path: "/questions", icon: "problems" },
    ];
  }
  if (win.appId === "focus" && /^\/focus\/[^/]+$/.test(win.path)) return [{ id: "ctx:back", label: "Open this problem in Code Studio", path: win.path.replace("/focus/", "/studio/"), icon: "code" }];
  if (win.appId === "skills" || win.appId === "twin") return [{ id: "ctx:const", label: "See your mastery on the Knowledge Constellation", path: "/constellation", icon: "constellation" }];
  if (win.appId === "constellation") return [{ id: "ctx:skills", label: "Open Skill DNA", path: "/skills", icon: "skills" }];
  return [];
}

export function buildActions(env: ActionEnv): Action[] {
  const { host } = env;
  const spaces = host.workspaces();
  const win = host.focusedWindow();
  const list: Action[] = [
    { id: "do:mission", label: "Mission Control", icon: "overview", shortcut: keys("overview"), keywords: "workspaces overview windows", run: () => host.missionControl() },
    { id: "do:ws-new", label: "New workspace", icon: "workspace", keywords: `create desktop${spaces.length >= MAX_WORKSPACES ? " (limit reached)" : ""}`, run: () => host.newWorkspace() },
    ...spaces.filter((w) => !w.active).map((w): Action => ({ id: `do:ws:${w.id}`, label: `Switch to ${w.name}`, icon: "workspace", keywords: "workspace desktop", run: () => host.switchWorkspace(w.id) })),
    { id: "do:desktop", label: "Show desktop", icon: "workspace", keywords: "minimize all", run: () => host.showDesktop() },
    ...(win ? [
      { id: "do:win-close", label: "Close window", icon: "close", keywords: "window", run: () => host.closeApp(win.appId) } as Action,
      { id: "do:win-min", label: "Minimize window", icon: "minimize", keywords: "window", run: () => host.minimizeFocused() } as Action,
      ...(!env.mobile ? [{ id: "do:win-max", label: win.maximized ? "Restore window size" : "Maximize window", icon: win.maximized ? "restore" : "maximize", keywords: "window", run: () => host.toggleMaximizeFocused() } as Action] : []),
      ...spaces.filter((w) => w.id !== win.workspace).map((w): Action => ({ id: `do:move:${w.id}`, label: `Move window to ${w.name}`, icon: "workspace", keywords: "window workspace", run: () => host.moveFocused(w.id) })),
    ] : []),
    { id: "do:theme-light", label: "Use light theme", icon: "monitor", keywords: "appearance colour", run: () => env.set.theme("light") },
    { id: "do:theme-dark", label: "Use dark theme", icon: "monitor", keywords: "appearance colour", run: () => env.set.theme("dark") },
    { id: "do:theme-system", label: "Follow the system theme", icon: "monitor", keywords: "appearance auto", run: () => env.set.theme("system") },
    { id: "do:wallpaper", label: "Next wallpaper", icon: "maximize", keywords: "background", run: () => { const all = host.wallpapers; const i = all.findIndex((w) => w.id === host.wallpaper()); host.setWallpaper(all[(i + 1) % all.length]!.id); } },
    { id: "do:focus", label: env.focusMode ? "Turn off focus mode" : "Turn on focus mode", icon: "focus", shortcut: keys("focus"), keywords: "distraction quiet hide dock", run: () => env.set.focusMode(!env.focusMode) },
    { id: "do:diag", label: env.diagnostics ? "Hide system diagnostics" : "Show system diagnostics", icon: "monitor", keywords: "fps memory", run: () => env.set.diagnostics(!env.diagnostics) },
    { id: "do:dock", label: env.dockHidden ? "Keep dock visible" : "Hide dock automatically", icon: "overview", run: () => env.set.dockHidden(!env.dockHidden) },
    { id: "do:dock-settings", label: "Dock settings", icon: "settings", run: () => host.openDockSettings() },
    { id: "do:glass", label: env.glass ? "Use solid surfaces" : "Use glass surfaces", icon: "maximize", run: () => env.set.glass(!env.glass) },
    { id: "do:notify", label: "Open Notification Center", icon: "bell", shortcut: keys("notifications"), keywords: `alerts messages${env.unread ? ` ${env.unread} unread` : ""}`, run: () => host.openNotifications() },
    ...(env.unread ? [{ id: "do:notify-read", label: `Mark all ${env.unread} notifications read`, icon: "bell", run: () => env.set.markAllRead() } as Action] : []),
    { id: "do:quiet", label: env.quiet ? "Allow notification pop-ups" : "Silence notification pop-ups", icon: "bell", keywords: "do not disturb quiet", run: () => env.set.quiet(!env.quiet) },
    { id: "do:control", label: "Open Control Center", icon: "sliders", shortcut: keys("control"), keywords: "quick settings", run: () => host.openControlCenter() },
    { id: "do:terminal", label: "Open Terminal", icon: "terminal", shortcut: keys("terminal"), keywords: "command line shell commands", run: () => host.openApp("terminal") },
    { id: "do:shortcuts", label: "Show keyboard shortcuts", icon: "chevronRight", shortcut: keys("shortcuts"), keywords: "keys help", run: () => host.openShortcuts() },
    ...contextual(win).map((c): Action => ({ id: c.id, label: c.label, icon: c.icon, keywords: "this window", run: () => host.go(c.path) })),
  ];
  return list;
}
