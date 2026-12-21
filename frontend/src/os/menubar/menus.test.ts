import { describe, expect, it, vi } from "vitest";
import type { MenuEntry } from "../../ui";
import { besideAnchor } from "../../ui/position.ts";
import { APPS } from "../desktop/apps.ts";
import { emptyState, focused, MAX_WORKSPACES, reduce, type Action, type State } from "../wm/state.ts";
import { APP_CATEGORIES, MENU_HIDDEN, categorize, fileItems, launcherItems, openWindowItems, viewItems, windowItems, windowTitles, workspaceItems } from "./menus.ts";

type Leaf = Extract<MenuEntry, { onSelect: () => void }>;
const isLeaf = (e: MenuEntry): e is Leaf => !e.type || e.type === "item";
/** Every selectable item, wherever it is nested, with the headings it sits under. */
function leaves(items: MenuEntry[], path: string[] = []): Array<{ item: Leaf; path: string[] }> {
  return items.flatMap((e) => (e.type === "submenu" ? leaves(e.items, [...path, e.label]) : isLeaf(e) ? [{ item: e, path }] : []));
}
const find = (items: MenuEntry[], label: string) => leaves(items).filter((l) => l.item.label === label);
const only = (items: MenuEntry[], label: string) => { const f = find(items, label); expect(f, label).toHaveLength(1); return f[0]!.item; };
const labels = (items: MenuEntry[]) => leaves(items).map((l) => l.item.label);
const headings = (items: MenuEntry[]) => items.flatMap((e) => (e.type === "heading" ? [e.label] : []));

const SNAPS = [["left", "left half"], ["right", "right half"], ["tl", "top left"], ["tr", "top right"], ["bl", "bottom left"], ["br", "bottom right"]] as const;
const bounds = { w: 1200, h: 800 };
const open = (state: State, appId: string) => reduce(state, { type: "open", appId, path: `/${appId}`, bounds } as Action);

describe("File menu", () => {
  const openApp = vi.fn(), act = vi.fn();
  const items = fileItems({ apps: APPS, current: undefined, act, openApp });

  it("keeps every application: one 'Open <app>' item each, with its own icon, and each launches its own app", () => {
    expect(APPS.length).toBe(28);
    for (const app of APPS.filter((a) => !MENU_HIDDEN.has(a.id))) {
      const item = only(items, `Open ${app.label}`);
      expect(item.icon, app.id).toBe(app.icon);
      openApp.mockClear(); item.onSelect();
      expect(openApp).toHaveBeenCalledExactlyOnceWith(app.id);
    }
  });
  it("leaves the Video Player and Reader out: roadmaps open them", () => {
    expect(leaves(items).map((l) => l.item.label)).not.toContain("Open Video Player");
    expect(leaves(items).map((l) => l.item.label)).not.toContain("Open Reader");
  });
  it("shows only the category names at the top, not all the applications", () => {
    const top = items.filter((e) => e.type === "submenu").map((e) => (e as { label: string }).label);
    expect(top).toEqual(["Workspace", "Coding", "Learning", "Interviews & Career", "Intelligence & Performance", "System"]);
    expect(items.filter(isLeaf).map((e) => e.label)).toEqual(["Close window"]);
  });
  it("puts the applications in exactly the requested categories", () => {
    const by = Object.fromEntries(categorize(APPS).map((c) => [c.label, c.apps.map((a) => a.label)]));
    expect(by).toEqual({
      Workspace: ["Dashboard", "Analytics", "System Monitor"],
      Coding: ["Problem Explorer", "Code Studio", "Terminal", "Algorithm Visualizer"],
      Learning: ["Knowledge Graph", "Knowledge Constellation", "Notebook", "Snippet Library", "Adaptive Practice", "Roadmaps"],
      "Interviews & Career": ["Interview", "Voice Interview", "Company Lab", "Contest Arena", "Python OPPE", "Leaderboard"],
      "Intelligence & Performance": ["Skill DNA", "Developer Twin", "Stress Lab", "Deep Work", "Achievements"],
      System: ["System Settings", "Admin Console"]
    });
  });
  it("places every registered app in exactly one category and none under 'More'", () => {
    const ids = categorize(APPS).flatMap((c) => c.apps.map((a) => a.id));
    expect(ids.slice().sort()).toEqual(APPS.filter((a) => !MENU_HIDDEN.has(a.id)).map((a) => a.id).sort());
    expect(new Set(ids).size).toBe(ids.length);
    expect(categorize(APPS).some((c) => c.label === "More")).toBe(false);
    expect(APP_CATEGORIES.flatMap((c) => c.ids).filter((id) => !APPS.some((a) => a.id === id))).toEqual([]);
  });
  it("never loses an app that is added later: it goes under 'More'", () => {
    const extra: (typeof APPS)[number] = { id: "newthing", label: "New Thing", icon: "code", path: "/n", prefixes: ["/n"], about: "x" };
    const c = categorize([...APPS, extra]);
    expect(c.at(-1)).toMatchObject({ label: "More" }); expect(c.at(-1)!.apps).toEqual([extra]);
  });
  it("keeps Close window, disabled with no window, closing the current one otherwise", () => {
    const close = only(items, "Close window");
    expect(close.disabled).toBe(true); expect(close.icon).toBe("close");
    const state = open(emptyState(), "studio"), current = focused(state)!;
    const on = only(fileItems({ apps: APPS, current, act, openApp }), "Close window");
    expect(on.disabled).toBe(false); act.mockClear(); on.onSelect();
    expect(act).toHaveBeenCalledExactlyOnceWith({ type: "close", id: current.id });
  });
});

describe("Window menu", () => {
  const act = vi.fn(), showDesktop = vi.fn(), openApp = vi.fn();
  const build = (state: State, mobile = false) => windowItems({ apps: APPS, state, current: focused(state), mobile, snaps: SNAPS, openApp, act, showDesktop });

  it("is organised into Desktop, Window controls, Arrange windows and Open windows", () => {
    const items = build(open(emptyState(), "studio"));
    expect(headings(items)).toEqual(["Desktop", "Window controls", "Open windows"]);
    expect(items.some((e) => e.type === "submenu" && e.label === "Arrange windows")).toBe(true);
  });
  it("keeps Show desktop, Minimize, Maximize/Restore and Close, each doing what it did", () => {
    const s = open(emptyState(), "studio"), cur = focused(s)!, items = build(s);
    act.mockClear(); showDesktop.mockClear();
    only(items, "Show desktop").onSelect(); expect(showDesktop).toHaveBeenCalledOnce();
    only(items, "Minimize").onSelect(); expect(act).toHaveBeenLastCalledWith({ type: "minimize", id: cur.id });
    only(items, "Restore size").onSelect(); expect(act).toHaveBeenLastCalledWith({ type: "toggleMaximize", id: cur.id }); // new windows open maximized
    only(items, "Close window").onSelect(); expect(act).toHaveBeenLastCalledWith({ type: "close", id: cur.id });
    expect(only(items, "Show desktop").icon).toBe("workspace");
  });
  it("shows Maximize for a window that is not maximized", () => {
    const s = reduce(open(emptyState(), "studio"), { type: "setMode", id: "w2", mode: "normal" });
    expect(find(build(s), "Maximize")).toHaveLength(1); expect(find(build(s), "Restore size")).toHaveLength(0);
  });
  it("keeps all six snap actions with their labels and actions", () => {
    const s = open(emptyState(), "studio"), cur = focused(s)!, items = build(s);
    expect(SNAPS.map(([, name]) => `Snap to ${name}`).every((l) => find(items, l).length === 1)).toBe(true);
    for (const [mode, name] of SNAPS) { act.mockClear(); only(items, `Snap to ${name}`).onSelect(); expect(act).toHaveBeenCalledExactlyOnceWith({ type: "setMode", id: cur.id, mode }); }
    expect(find(items, "Snap to left half")[0]!.path).toEqual(["Arrange windows"]);
  });
  it("keeps the disabled rules: everything but Open windows is off with no window", () => {
    const items = build(emptyState());
    for (const l of ["Show desktop", "Minimize", "Maximize", "Close window", ...SNAPS.map(([, n]) => `Snap to ${n}`)]) expect(only(items, l).disabled, l).toBe(true);
  });
  it("keeps the mobile rules: no snaps, and Maximize is disabled", () => {
    const items = build(open(emptyState(), "studio"), true);
    expect(labels(items).some((l) => l.startsWith("Snap to"))).toBe(false);
    expect(items.some((e) => e.type === "submenu")).toBe(false);
    expect(only(items, "Restore size").disabled).toBe(true);
  });
  it("no longer lists every registered application as if it were open", () => {
    const items = build(open(emptyState(), "studio"));
    expect(labels(items)).not.toContain("Dashboard"); expect(labels(items)).not.toContain("Voice Interview");
  });
});

describe("Open windows", () => {
  const act = vi.fn();
  const items = (s: State) => openWindowItems({ apps: APPS, state: s, current: focused(s), act });

  it("says so when nothing is open", () => expect(items(emptyState())).toEqual([expect.objectContaining({ label: "No open windows", disabled: true })]));
  it("lists exactly the open windows, with the active one checked, and numbers duplicates", () => {
    let s = open(open(emptyState(), "studio"), "notebook");
    s = open(s, "terminal");
    expect(labels(items(s))).toEqual(["Code Studio", "Notebook", "Terminal"]);
    expect(find(items(s), "Terminal")[0]!.item.icon).toBe("check");
    expect(find(items(s), "Notebook")[0]!.item.icon).toBe(APPS.find((a) => a.id === "notebook")!.icon);
    const twice = reduce(s, { type: "open", appId: "studio", path: "/studio/two-sum", bounds } as Action);
    expect(labels(items(twice)).filter((l) => l.startsWith("Code Studio"))).toHaveLength(1); // opening an app again reuses its window
    expect(windowTitles([{ id: "a", appId: "studio" }, { id: "b", appId: "studio" }, { id: "c", appId: "notebook" }] as never, APPS).get("b")).toBe("Code Studio 2");
  });
  it("restores a minimized window and brings it to the front when chosen, using the real window reducer", () => {
    let s = open(open(emptyState(), "studio"), "notebook");
    const studio = s.windows.find((w) => w.appId === "studio")!;
    s = reduce(s, { type: "minimize", id: studio.id });
    expect(find(items(s), "Code Studio (minimized)")).toHaveLength(1);
    act.mockClear(); only(items(s), "Code Studio (minimized)").onSelect();
    expect(act).toHaveBeenCalledExactlyOnceWith({ type: "focus", id: studio.id });
    const after = reduce(s, act.mock.calls[0]![0]);
    expect(after.windows.find((w) => w.id === studio.id)!.minimized).toBe(false);
    expect(focused(after)!.id).toBe(studio.id);
  });
  it("switches to another workspace when its window is chosen, using the real window reducer", () => {
    let s = open(emptyState(), "studio");
    s = reduce(s, { type: "addWorkspace" }); s = reduce(s, { type: "switch", workspaceId: s.workspaces[1]!.id }); s = open(s, "notebook");
    const list = labels(items(s));
    expect(list).toEqual(["Notebook", `Code Studio (${s.workspaces[0]!.name})`]); // this workspace first, the other marked
    act.mockClear(); only(items(s), `Code Studio (${s.workspaces[0]!.name})`).onSelect();
    const after = reduce(s, act.mock.calls[0]![0]);
    expect(after.active).toBe(s.workspaces[0]!.id); expect(focused(after)!.appId).toBe("studio");
  });
  it("marks a window that is both minimized and on another workspace", () => {
    let s = open(emptyState(), "studio"); s = reduce(s, { type: "minimize", id: s.windows[0]!.id });
    s = reduce(s, { type: "addWorkspace" }); s = reduce(s, { type: "switch", workspaceId: s.workspaces[1]!.id });
    expect(labels(items(s))).toEqual([`Code Studio (minimized, ${s.workspaces[0]!.name})`]);
  });
});

describe("View menu", () => {
  const calls: string[] = [];
  const appearance: MenuEntry[] = ["Use solid surfaces", "Use light theme", "Wallpapers…", "Show system diagnostics"].map((label) => ({ label, onSelect: () => calls.push(label) }));
  const build = (over = {}) => viewItems({ appearance, dockAutoHide: false, setDockAutoHide: (v) => calls.push(`dock:${v}`), openDockSettings: () => calls.push("dock settings"), clock24: false, setClock24: (v) => calls.push(`clock:${v}`), canFullscreen: true, toggleFullscreen: () => calls.push("fullscreen"), ...over });
  it("keeps all eight items in their original order, under three headings", () => {
    const items = build();
    expect(labels(items)).toEqual(["Use solid surfaces", "Use light theme", "Wallpapers…", "Show system diagnostics", "Hide dock automatically", "Dock settings", "Use 24-hour clock", "Toggle full screen"]);
    expect(headings(items)).toEqual(["Appearance", "Dock", "Display"]);
  });
  it("keeps each handler", () => {
    calls.length = 0; const items = build();
    for (const l of labels(items)) only(items, l).onSelect();
    expect(calls).toEqual([...appearance.map((a) => (a as Leaf).label), "dock:true", "dock settings", "clock:true", "fullscreen"]);
  });
  it("keeps the toggles' other wording and the full-screen rule", () => {
    const items = build({ dockAutoHide: true, clock24: true, canFullscreen: false });
    expect(labels(items)).toContain("Keep dock visible"); expect(labels(items)).toContain("Use 12-hour clock");
    expect(only(items, "Toggle full screen").disabled).toBe(true);
  });
});

describe("Workspace menu", () => {
  const act = vi.fn(), overview = vi.fn();
  const build = (s: State) => workspaceItems({ state: s, current: focused(s), openOverview: overview, act });
  it("keeps Mission Control and New workspace", () => {
    const items = build(emptyState());
    only(items, "Mission Control").onSelect(); expect(overview).toHaveBeenCalledOnce();
    act.mockClear(); only(items, "New workspace").onSelect(); expect(act).toHaveBeenCalledWith({ type: "addWorkspace" });
  });
  it("disables New workspace at the limit", () => {
    let s = emptyState(); for (let i = 1; i < MAX_WORKSPACES; i++) s = reduce(s, { type: "addWorkspace" });
    expect(only(build(s), "New workspace").disabled).toBe(true);
  });
  it("keeps Switch to and Move window to, with their rules", () => {
    let s = reduce(emptyState(), { type: "addWorkspace" }); s = open(s, "studio"); // the new workspace is active and holds the window
    // the workspace that is active now is the one that cannot be switched to
    const a = s.workspaces.find((w) => w.id === s.active)!, b = s.workspaces.find((w) => w.id !== s.active)!; const items = build(s);
    expect(only(items, `Switch to ${a.name}`).disabled).toBe(true); expect(only(items, `Switch to ${a.name}`).icon).toBe("check");
    expect(only(items, `Switch to ${b.name}`).disabled).toBe(false);
    act.mockClear(); only(items, `Switch to ${b.name}`).onSelect(); expect(act).toHaveBeenCalledWith({ type: "switch", workspaceId: b.id });
    only(items, `Move window to ${b.name}`).onSelect(); expect(act).toHaveBeenLastCalledWith({ type: "move", id: focused(s)!.id, workspaceId: b.id });
    expect(find(items, `Move window to ${a.name}`)).toHaveLength(0);
    expect(headings(items)).toEqual(["Switch workspace", "Move this window"]);
  });
  it("offers no Move items with one workspace or no window", () => {
    expect(labels(build(open(emptyState(), "studio"))).some((l) => l.startsWith("Move window"))).toBe(false);
    expect(labels(build(reduce(emptyState(), { type: "addWorkspace" }))).some((l) => l.startsWith("Move window"))).toBe(false);
  });
});

describe("Desktop right-click menu", () => {
  it("lists the same applications in the same categories, without the 'Open' prefix, and checks the current app", () => {
    const open_ = vi.fn(); const items = launcherItems(APPS, { currentId: "studio", open: open_ });
    expect(leaves(items).map((l) => l.item.label).sort()).toEqual(APPS.filter((a) => !MENU_HIDDEN.has(a.id)).map((a) => a.label).sort());
    expect(only(items, "Code Studio").icon).toBe("check"); expect(only(items, "Notebook").icon).toBe(APPS.find((a) => a.id === "notebook")!.icon);
    only(items, "Voice Interview").onSelect(); expect(open_).toHaveBeenCalledWith("voice");
  });
});

describe("submenu placement", () => {
  const anchor = { left: 100, right: 300, top: 200 };
  it("opens to the right when there is room, lined up with its trigger", () => expect(besideAnchor(anchor, 200, 150, 1440, 900)).toEqual({ left: 302, top: 196 }));
  it("flips to the left when the right is too tight", () => expect(besideAnchor({ left: 1100, right: 1300, top: 200 }, 220, 150, 1440, 900).left).toBe(1100 - 2 - 220));
  it("is pushed inside the screen when neither side fits, as on a phone", () => {
    const p = besideAnchor({ left: 8, right: 180, top: 100 }, 300, 150, 360, 640);
    expect(p.left).toBe(52); expect(p.left + 300).toBeLessThanOrEqual(360 - 8);
  });
  it("never leaves the top or bottom", () => {
    expect(besideAnchor({ left: 0, right: 100, top: 2 }, 100, 100, 1000, 800).top).toBe(8);
    expect(besideAnchor({ left: 0, right: 100, top: 790 }, 100, 300, 1000, 800).top).toBe(492);
  });
});
