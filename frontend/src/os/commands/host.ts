import type { Theme } from "../look/look.ts";

/*
 * What the command system may ask of the desktop. The terminal, the command palette and the menus all go through this one
 * interface, so a command behaves the same wherever it is typed. Nothing here runs a shell or evaluates text.
 */
export type AppInfo = { id: string; label: string; about: string; path: string; key?: number };
export type RunningApp = { appId: string; workspace: string; focused: boolean; minimized: boolean };
export type WorkspaceInfo = { id: string; name: string; active: boolean; windows: number };
export type Reading = { label: string; value: string };

export type FocusedWindow = { id: string; appId: string; path: string; maximized: boolean; workspace: string };

export type Host = {
  apps: ReadonlyArray<AppInfo>;
  running(): RunningApp[];
  focusedApp(): string | null;
  openApp(id: string, path?: string): void;
  /** Number of windows closed. */
  closeApp(id: string): number;
  closeAll(): number;
  focusedWindow(): FocusedWindow | null;
  minimizeFocused(): void;
  toggleMaximizeFocused(): void;
  moveFocused(workspaceId: string): void;
  showDesktop(): void;
  openDockSettings(): void;
  go(path: string): void;

  theme(): Theme;
  setTheme(theme: Theme): void;
  wallpapers: ReadonlyArray<{ id: string; label: string }>;
  wallpaper(): string;
  setWallpaper(id: string): void;

  workspaces(): WorkspaceInfo[];
  switchWorkspace(id: string): void;
  /** False when the limit is reached. */
  newWorkspace(): boolean;
  removeWorkspace(id: string): boolean;
  renameWorkspace(id: string, name: string): void;
  missionControl(): void;

  settingsPanes: ReadonlyArray<string>;
  openSettings(pane?: string): void;
  focusMode(): boolean;
  setFocusMode(on: boolean): void;
  openNotifications(): void;
  openControlCenter(): void;
  openShortcuts(): void;
  sysinfo(): Reading[];
};

export type Searchable = {
  questions: ReadonlyArray<{ slug: string; title: string; topic?: { slug: string; name: string }; difficulty?: string }>;
  notes: ReadonlyArray<{ id: string; title: string; body: string; tag: string }>;
  snippets: ReadonlyArray<{ id: string; title: string; body: string; tag: string }>;
};

/** One printed line. `link` makes it a button that does the thing the line names. */
export type Line = { kind: "out" | "err" | "info" | "head"; text: string; link?: { label: string; run: () => void } };
/** `status` is the exit status, 0 for success. `cd` moves the session's directory; `exit` closes the session. */
export type Outcome = { lines: Line[]; clear?: boolean; cd?: string; exit?: boolean; status?: number };

export type Context = {
  host: Host;
  data: Searchable;
  history: ReadonlyArray<string>;
  /** The session's working directory (absolute, "/" when unset) and who is typing. */
  cwd?: string;
  user?: string;
  /** Actions from the last `search`, for `go <n>`. */
  results: { current: Array<{ label: string; run: () => void }> };
};
