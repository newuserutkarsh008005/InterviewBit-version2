import { describe, expect, it, vi } from "vitest";
import { buildActions, contextual, type ActionEnv } from "./actions.ts";
import { parseRecents, pushRecent, RECENT_MAX } from "./recents.ts";
import { rank } from "./search.ts";
import type { Host } from "../commands/host.ts";

const calls: string[] = [];
const host = (over: Partial<Host> = {}): Host => ({
  apps: [], running: () => [], focusedApp: () => null, openApp: (id) => void calls.push(`open:${id}`), closeApp: (id) => { calls.push(`close:${id}`); return 1; }, closeAll: () => 0,
  focusedWindow: () => null, minimizeFocused: () => void calls.push("min"), toggleMaximizeFocused: () => void calls.push("max"), moveFocused: (id) => void calls.push(`move:${id}`), showDesktop: () => void calls.push("desktop"), openDockSettings: () => void calls.push("dockset"),
  go: (p) => void calls.push(`go:${p}`), theme: () => "dark", setTheme: () => {}, wallpapers: [{ id: "a", label: "A" }, { id: "b", label: "B" }], wallpaper: () => "a", setWallpaper: (id) => void calls.push(`wp:${id}`),
  workspaces: () => [{ id: "w1", name: "Workspace 1", active: true, windows: 1 }, { id: "w2", name: "Reading", active: false, windows: 0 }], switchWorkspace: (id) => void calls.push(`sw:${id}`), newWorkspace: () => { calls.push("ws-new"); return true; },
  removeWorkspace: () => true, renameWorkspace: () => {}, missionControl: () => void calls.push("mc"), settingsPanes: [], openSettings: () => {}, focusMode: () => false, setFocusMode: () => {},
  openNotifications: () => void calls.push("notif"), openControlCenter: () => void calls.push("cc"), openShortcuts: () => void calls.push("keys"), sysinfo: () => [], ...over,
});
const env = (over: Partial<ActionEnv> = {}): ActionEnv => ({
  host: host(), theme: "dark", focusMode: false, diagnostics: false, dockHidden: false, glass: true, quiet: false, unread: 0, mobile: false,
  set: { theme: (t) => void calls.push(`theme:${t}`), focusMode: (on) => void calls.push(`focus:${on}`), diagnostics: (on) => void calls.push(`diag:${on}`), dockHidden: (on) => void calls.push(`dock:${on}`), glass: (on) => void calls.push(`glass:${on}`), quiet: (on) => void calls.push(`quiet:${on}`), markAllRead: () => void calls.push("read-all") },
  ...over,
});
const find = (actions: ReturnType<typeof buildActions>, id: string) => actions.find((a) => a.id === id)!;

describe("palette actions", () => {
  it("run the same host operations the terminal uses", () => {
    calls.length = 0;
    const a = buildActions(env());
    find(a, "do:mission").run(); find(a, "do:ws-new").run(); find(a, "do:ws:w2").run(); find(a, "do:desktop").run(); find(a, "do:notify").run(); find(a, "do:control").run(); find(a, "do:terminal").run(); find(a, "do:shortcuts").run();
    expect(calls).toEqual(["mc", "ws-new", "sw:w2", "desktop", "notif", "cc", "open:terminal", "keys"]);
  });
  it("change settings through the same setters as Control Center", () => {
    calls.length = 0;
    const a = buildActions(env());
    find(a, "do:theme-light").run(); find(a, "do:theme-system").run(); find(a, "do:focus").run(); find(a, "do:diag").run(); find(a, "do:dock").run(); find(a, "do:glass").run(); find(a, "do:quiet").run(); find(a, "do:wallpaper").run();
    expect(calls).toEqual(["theme:light", "theme:system", "focus:true", "diag:true", "dock:true", "glass:false", "quiet:true", "wp:b"]);
  });
  it("word the toggles by the current state", () => {
    const a = buildActions(env({ focusMode: true, diagnostics: true, dockHidden: true, glass: false, quiet: true }));
    expect(a.map((x) => x.label)).toEqual(expect.arrayContaining(["Turn off focus mode", "Hide system diagnostics", "Keep dock visible", "Use glass surfaces", "Allow notification pop-ups"]));
  });
  it("offers window actions only when a window is focused, and not maximize on a phone", () => {
    expect(buildActions(env()).some((a) => a.id.startsWith("do:win-"))).toBe(false);
    const win = { id: "x", appId: "studio", path: "/studio/two-sum", maximized: false, workspace: "w1" };
    const a = buildActions(env({ host: host({ focusedWindow: () => win }) }));
    expect(a.map((x) => x.label)).toEqual(expect.arrayContaining(["Close window", "Minimize window", "Maximize window", "Move window to Reading"]));
    calls.length = 0; find(a, "do:win-close").run(); find(a, "do:move:w2").run();
    expect(calls).toEqual(["close:studio", "move:w2"]);
    expect(buildActions(env({ mobile: true, host: host({ focusedWindow: () => win }) })).some((x) => x.id === "do:win-max")).toBe(false);
  });
  it("lists mark-all-read only when something is unread", () => {
    expect(buildActions(env()).some((a) => a.id === "do:notify-read")).toBe(false);
    expect(find(buildActions(env({ unread: 3 })), "do:notify-read").label).toBe("Mark all 3 notifications read");
  });
  it("shows the keys that trigger an action", () => {
    expect(find(buildActions(env()), "do:terminal").shortcut).toEqual(["Ctrl", "`"]);
    expect(find(buildActions(env()), "do:notify").shortcut).toEqual(["Ctrl", "Alt", "N"]);
  });
  it("makes every id unique", () => {
    const ids = buildActions(env({ unread: 1, host: host({ focusedWindow: () => ({ id: "x", appId: "studio", path: "/studio/a", maximized: true, workspace: "w1" }) }) })).map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("contextual actions", () => {
  it("depend on the page in the focused window", () => {
    expect(contextual(null)).toEqual([]);
    expect(contextual({ appId: "studio", path: "/studio/two-sum" }).map((c) => c.path)).toEqual(["/focus/two-sum", "/questions"]);
    expect(contextual({ appId: "studio", path: "/studio" })).toEqual([]);
    expect(contextual({ appId: "focus", path: "/focus/two-sum" })[0]!.path).toBe("/studio/two-sum");
    expect(contextual({ appId: "skills", path: "/skills" })[0]!.path).toBe("/constellation");
    expect(contextual({ appId: "notebook", path: "/notebook" })).toEqual([]);
  });
});

describe("recent commands", () => {
  it("keeps the newest first, without repeats, up to a limit", () => {
    let list: string[] = [];
    for (let i = 0; i < RECENT_MAX + 4; i++) list = pushRecent(list, `id${i}`);
    expect(list).toHaveLength(RECENT_MAX);
    expect(list[0]).toBe(`id${RECENT_MAX + 3}`);
    expect(pushRecent(["a", "b", "c"], "c")).toEqual(["c", "a", "b"]);
  });
  it("survives bad storage", () => {
    expect(parseRecents("{nope")).toEqual([]);
    expect(parseRecents(JSON.stringify({ a: 1 }))).toEqual([]);
    expect(parseRecents(JSON.stringify(["a", 3, "a", "b", "x".repeat(500)]))).toEqual(["a", "b"]);
  });
});

describe("ranking the palette", () => {
  it("finds an action by words in its keywords", () => {
    const a = buildActions(env()).map((x) => ({ id: x.id, label: x.label, hint: "Action", keywords: x.keywords }));
    expect(rank(a, "do not disturb")[0]!.id).toBe("do:quiet");
    expect(rank(a, "light theme")[0]!.id).toBe("do:theme-light");
    vi.useRealTimers();
  });
});
