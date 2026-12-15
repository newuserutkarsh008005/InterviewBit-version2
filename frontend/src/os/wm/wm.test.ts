import { describe, expect, it } from "vitest";
import { appForPath } from "../desktop/apps.ts";
import { clampRect, displayRect, MIN, resizeRect, snapZone } from "./geometry.ts";
import { emptyState, focused, reduce, type Action, type State } from "./state.ts";
import { parseLayout } from "./storage.ts";

const bounds = { w: 1200, h: 700 };
const appIdFor = (path: string) => appForPath(path)?.id;
const run = (...actions: Action[]) => actions.reduce(reduce, emptyState());
const open = (appId: string, path = `/${appId}`): Action => ({ type: "open", appId, path, bounds });
const byApp = (state: State, appId: string) => state.windows.find((win) => win.appId === appId)!;

describe("geometry", () => {
  it("keeps floating windows inside the desktop", () => {
    expect(clampRect({ x: -50, y: 900, w: 400, h: 300 }, bounds)).toEqual({ x: 0, y: 400, w: 400, h: 300 });
    expect(clampRect({ x: 0, y: 0, w: 5000, h: 5000 }, bounds)).toEqual({ x: 0, y: 0, w: 1200, h: 700 });
  });

  it("tiles halves and quarters without gaps or overlap", () => {
    const rect = { x: 1, y: 2, w: 500, h: 400 };
    expect(displayRect("left", rect, { w: 1001, h: 701 })).toEqual({ x: 0, y: 0, w: 501, h: 701 });
    expect(displayRect("br", rect, { w: 1001, h: 701 })).toEqual({ x: 501, y: 351, w: 500, h: 350 });
    expect(displayRect("maximized", rect, bounds)).toEqual({ x: 0, y: 0, w: 1200, h: 700 });
  });

  it("resizes from every side, respecting the minimum size and the edges", () => {
    const start = { x: 100, y: 100, w: 500, h: 400 };
    expect(resizeRect(start, "nw", -500, -500, bounds)).toEqual({ x: 0, y: 0, w: 600, h: 500 });
    expect(resizeRect(start, "se", 5000, 5000, bounds)).toEqual({ x: 100, y: 100, w: 1100, h: 600 });
    expect(resizeRect(start, "w", 5000, 0, bounds)).toEqual({ x: 600 - MIN.w, y: 100, w: MIN.w, h: 400 });
    expect(resizeRect(start, "s", 0, -5000, bounds).h).toBe(MIN.h);
  });

  it("maps drag positions to snap zones", () => {
    expect([snapZone(2, 350, bounds), snapZone(1199, 350, bounds), snapZone(600, 2, bounds), snapZone(2, 2, bounds), snapZone(1199, 699, bounds), snapZone(600, 350, bounds)])
      .toEqual(["left", "right", "maximized", "tl", "br", null]);
  });
});

describe("window manager", () => {
  it("opens one window per app and raises it on reopen", () => {
    const state = run(open("questions"), open("reports"), open("questions", "/questions/two-sum"));
    expect(state.windows).toHaveLength(2);
    expect(focused(state)).toMatchObject({ appId: "questions", path: "/questions/two-sum" });
    expect(state.windows.map((win) => win.appId)).toEqual(["questions", "reports"]);
  });

  it("opens every new window maximized, remembering where Restore goes", () => {
    const state = run(open("reports"), open("questions"));
    expect(state.windows.map((w) => w.mode)).toEqual(["maximized", "maximized"]);
    expect(byApp(state, "reports").rect.w).toBeGreaterThan(0);
  });

  it("restores to the floating size and maximizes again", () => {
    let state = run(open("reports"));
    const { id, rect } = byApp(state, "reports");
    state = reduce(state, { type: "toggleMaximize", id });
    expect(byApp(state, "reports")).toMatchObject({ mode: "normal", rect });
    state = reduce(state, { type: "toggleMaximize", id });
    expect(byApp(state, "reports").mode).toBe("maximized");
  });

  it("reopening an app focuses its window and keeps the state the user chose", () => {
    let state = run(open("reports"), open("questions"));
    const { id } = byApp(state, "reports");
    state = reduce(state, { type: "toggleMaximize", id });
    state = reduce(state, open("reports"));
    expect(state.windows.filter((w) => w.appId === "reports")).toHaveLength(1);
    expect(byApp(state, "reports").mode).toBe("normal");
    expect(focused(state)?.appId).toBe("reports");
  });

  it("keeps the window state when switching workspaces", () => {
    let state = run(open("reports"));
    const { id } = byApp(state, "reports");
    state = reduce(state, { type: "toggleMaximize", id });
    state = reduce(reduce(state, { type: "addWorkspace" }), { type: "cycle", by: -1 });
    expect(byApp(state, "reports")).toMatchObject({ mode: "normal", workspaceId: "ws1" });
    state = reduce(state, open("questions"));
    expect(byApp(state, "questions").mode).toBe("maximized");
  });

  it("minimizes, passes focus on, and restores", () => {
    let state = run(open("questions"), open("reports"));
    const { id } = byApp(state, "reports");
    state = reduce(state, { type: "minimize", id });
    expect(focused(state)?.appId).toBe("questions");
    expect(focused(reduce(state, { type: "focus", id }))?.appId).toBe("reports");
  });

  it("moves windows between workspaces and follows them when focused", () => {
    let state = run(open("questions"), { type: "addWorkspace" }, open("reports"));
    const second = state.active;
    state = reduce(state, { type: "switch", workspaceId: "ws1" });
    expect(focused(state)?.appId).toBe("questions");
    state = reduce(state, { type: "move", id: focused(state)!.id, workspaceId: second });
    expect(focused(state)).toBeUndefined();
    state = reduce(state, { type: "focus", id: byApp(state, "questions").id });
    expect(state.active).toBe(second);
  });

  it("keeps windows when their workspace is deleted, and never deletes the last one", () => {
    let state = run({ type: "addWorkspace" }, open("reports"));
    state = reduce(state, { type: "removeWorkspace", workspaceId: state.active });
    expect(state.workspaces).toHaveLength(1);
    expect(byApp(state, "reports").workspaceId).toBe("ws1");
    expect(reduce(state, { type: "removeWorkspace", workspaceId: "ws1" })).toBe(state);
  });

  it("ignores blank workspace names and cycles round", () => {
    let state = run({ type: "rename", workspaceId: "ws1", name: "   " }, { type: "addWorkspace" });
    expect(state.workspaces[0]!.name).toBe("Workspace 1");
    state = reduce(state, { type: "cycle", by: 1 });
    expect(state.active).toBe("ws1");
  });
});

describe("saved layout", () => {
  it("round-trips", () => {
    const state = run(open("questions"), { type: "addWorkspace" }, open("reports"));
    expect(parseLayout(JSON.stringify(state), appIdFor)).toEqual(state);
  });

  it("drops corrupt, unknown or mismatched entries", () => {
    expect(parseLayout("{nope", appIdFor)).toEqual(emptyState());
    const good = run(open("reports"));
    const win = good.windows[0]!;
    const raw = JSON.stringify({ ...good, active: "gone", windows: [win, { ...win, id: "w9" }, { ...win, id: "w8", appId: "retired-app", path: "/retired" }, { ...win, id: "w7", appId: "questions" }, { ...win, id: "w6", appId: "questions", path: "/questions", rect: null }] });
    const parsed = parseLayout(raw, appIdFor);
    expect(parsed.windows.map((w) => w.id)).toEqual([win.id]);
    expect(parsed.active).toBe("ws1");
  });
});

describe("layout migration", () => {
  it("moves a saved single-problem window from the question list to the editor", () => {
    const raw = JSON.stringify({ workspaces: [{ id: "ws1", name: "A" }], active: "ws1", seq: 3, windows: [{ id: "w2", appId: "questions", workspaceId: "ws1", path: "/questions/two-sum", rect: { x: 0, y: 0, w: 500, h: 400 }, mode: "normal", minimized: false, z: 1 }] });
    const state = parseLayout(raw, (path) => appForPath(path)?.id);
    expect(state.windows.map((w) => [w.appId, w.path])).toEqual([["studio", "/questions/two-sum"]]);
  });
});
