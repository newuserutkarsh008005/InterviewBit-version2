import { describe, expect, it } from "vitest";
import { windowRows, workspaceRows } from "./overview.ts";
import { emptyState, reduce, type State } from "./state.ts";

const bounds = { w: 1200, h: 800 };
const label = (id: string) => id.toUpperCase();
const idOf = (s: State, appId: string) => s.windows.find((w) => w.appId === appId)!.id;
function sample(): State {
  let s = emptyState();
  s = reduce(s, { type: "open", appId: "studio", path: "/studio/two-sum", bounds });
  s = reduce(s, { type: "open", appId: "terminal", path: "/terminal", bounds });
  s = reduce(s, { type: "addWorkspace" });
  s = reduce(s, { type: "open", appId: "notebook", path: "/notebook", bounds });
  s = reduce(s, { type: "setMode", id: idOf(s, "notebook"), mode: "maximized" });
  return s;
}

describe("window overview", () => {
  it("lists windows front to back with their real state", () => {
    const s = sample();
    const rows = windowRows(s, label);
    expect(rows.map((r) => [r.app, r.state])).toEqual([["NOTEBOOK", "focused"], ["TERMINAL", "elsewhere"], ["STUDIO", "elsewhere"]]);
    expect(rows[0]).toMatchObject({ layout: "Maximized", workspace: "Workspace 2", path: "/notebook" });
  });
  it("tells minimized windows from hidden ones, and follows the active workspace", () => {
    let s = (() => { const base = sample(); return reduce(base, { type: "minimize", id: idOf(base, "notebook") }); })();
    expect(windowRows(s, label).find((r) => r.app === "NOTEBOOK")!.state).toBe("minimized");
    s = reduce(s, { type: "switch", workspaceId: "ws1" });
    expect(windowRows(s, label).map((r) => [r.app, r.state])).toEqual(expect.arrayContaining([["TERMINAL", "focused"], ["STUDIO", "visible"], ["NOTEBOOK", "minimized"]]));
  });
  it("summarises each workspace", () => {
    const s = sample();
    expect(workspaceRows(s, label)).toEqual([
      { id: "ws1", name: "Workspace 1", active: false, windows: 2, visible: 2, minimized: 0, app: "TERMINAL" },
      { id: expect.any(String), name: "Workspace 2", active: true, windows: 1, visible: 1, minimized: 0, app: "NOTEBOOK" },
    ]);
  });
  it("handles an empty desktop", () => {
    expect(windowRows(emptyState(), label)).toEqual([]);
    expect(workspaceRows(emptyState(), label)).toEqual([{ id: "ws1", name: "Workspace 1", active: true, windows: 0, visible: 0, minimized: 0, app: null }]);
  });
});
