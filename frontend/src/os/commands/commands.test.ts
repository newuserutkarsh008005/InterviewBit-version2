import { describe, expect, it, vi } from "vitest";
import type { Context, Host } from "./host.ts";
import { commonPrefix, distance, resolve, tokenize } from "./parse.ts";
import { resolvePath } from "./fs.ts";
import { COMMANDS, complete, execute, suggest } from "./registry.ts";
import { matchShortcut, SHORTCUTS } from "./shortcuts.ts";

const APPS = [
  { id: "dashboard", label: "Dashboard", about: "Where you left off", path: "/" },
  { id: "studio", label: "Code Studio", about: "Editor", path: "/studio" },
  { id: "questions", label: "Problem Explorer", about: "Problems", path: "/questions" },
  { id: "settings", label: "System Settings", about: "Appearance", path: "/settings" },
  { id: "visualizer", label: "Algorithm Visualizer", about: "Step through", path: "/visualizer" },
  { id: "skills", label: "Skill DNA", about: "Mastery", path: "/skills" },
  { id: "stress", label: "Stress Lab", about: "Pressure", path: "/stress" },
];

function make(over: Partial<Host> = {}) {
  let theme: "light" | "dark" | "system" = "dark";
  let wallpaper = "ridgeline";
  let focus = false;
  let spaces = [{ id: "ws1", name: "Workspace 1", active: true, windows: 2 }, { id: "ws2", name: "Reading", active: false, windows: 0 }];
  let running = [{ appId: "studio", workspace: "ws1", focused: true, minimized: false }];
  const calls: string[] = [];
  const host: Host = {
    apps: APPS,
    running: () => running,
    focusedApp: () => running.find((r) => r.focused)?.appId ?? null,
    openApp: (id) => { calls.push(`open:${id}`); },
    closeApp: (id) => { const n = running.filter((r) => r.appId === id).length; running = running.filter((r) => r.appId !== id); calls.push(`close:${id}`); return n; },
    closeAll: () => { const n = running.length; running = []; return n; },
    focusedWindow: () => null, minimizeFocused: () => {}, toggleMaximizeFocused: () => {}, moveFocused: () => {}, showDesktop: () => {}, openDockSettings: () => {},
    go: (path) => { calls.push(`go:${path}`); },
    theme: () => theme, setTheme: (t) => { theme = t; },
    wallpapers: [{ id: "ridgeline", label: "Ridgeline" }, { id: "dunes", label: "Dunes" }, { id: "harbor", label: "Harbor" }],
    wallpaper: () => wallpaper, setWallpaper: (id) => { wallpaper = id; },
    workspaces: () => spaces,
    switchWorkspace: (id) => { spaces = spaces.map((w) => ({ ...w, active: w.id === id })); },
    newWorkspace: () => { if (spaces.length >= 3) return false; spaces = [...spaces.map((w) => ({ ...w, active: false })), { id: `ws${spaces.length + 1}`, name: `Workspace ${spaces.length + 1}`, active: true, windows: 0 }]; return true; },
    removeWorkspace: (id) => { if (spaces.length === 1) return false; spaces = spaces.filter((w) => w.id !== id); return true; },
    renameWorkspace: (id, name) => { spaces = spaces.map((w) => (w.id === id ? { ...w, name } : w)); },
    missionControl: () => { calls.push("mc"); },
    settingsPanes: ["profile", "appearance", "wallpaper", "editor", "dock", "data", "account"],
    openSettings: (pane) => { calls.push(`settings:${pane ?? ""}`); },
    focusMode: () => focus, setFocusMode: (on) => { focus = on; },
    openNotifications: () => { calls.push("notifications"); }, openControlCenter: () => { calls.push("control"); }, openShortcuts: () => { calls.push("shortcuts"); },
    sysinfo: () => [{ label: "Windows", value: "1 open" }, { label: "Heap", value: "Not reported" }],
    ...over,
  };
  const ctx: Context = {
    host, history: ["open studio", "theme light"], results: { current: [] },
    data: {
      questions: [
        { slug: "two-sum", title: "Two Sum", topic: { slug: "array", name: "Array" }, difficulty: "EASY" },
        { slug: "binary-search", title: "Binary Search", topic: { slug: "binary-search-topic", name: "Binary Search" }, difficulty: "EASY" },
        { slug: "sliding-max", title: "Sliding Window Maximum", topic: { slug: "sliding-window", name: "Sliding Window" }, difficulty: "HARD" },
      ],
      notes: [{ id: "n1", title: "Heap notes", body: "priority queue", tag: "" }],
      snippets: [{ id: "s1", title: "Union find", body: "class DSU", tag: "graph" }],
    },
  };
  return { host, ctx, calls, state: () => ({ theme, wallpaper, focus, spaces, running }) };
}
const text = (o: ReturnType<typeof execute>) => o.lines.map((l) => l.text).join("\n");
const kinds = (o: ReturnType<typeof execute>) => o.lines.map((l) => l.kind);

describe("tokenize", () => {
  it("splits on spaces and groups quotes", () => {
    expect(tokenize(`open "Code Studio"  now`)).toEqual({ ok: true, tokens: ["open", "Code Studio", "now"] });
    expect(tokenize(`a 'b c' d\\ e`)).toEqual({ ok: true, tokens: ["a", "b c", "d e"] });
    expect(tokenize(`say ""`)).toEqual({ ok: true, tokens: ["say", ""] });
    expect(tokenize("   ")).toEqual({ ok: true, tokens: [] });
  });
  it("reports an unclosed quote", () => { expect(tokenize(`open "oops`)).toEqual({ ok: false, error: "Unclosed double quote" }); });
  it("never interprets shell syntax", () => { expect(tokenize("ls; rm -rf / | $(x) `y`")).toEqual({ ok: true, tokens: ["ls;", "rm", "-rf", "/", "|", "$(x)", "`y`"] }); });
});

describe("matching", () => {
  const items = ["studio", "settings", "stress", "skills"];
  it("prefers an exact name, then a unique prefix", () => {
    expect(resolve(items, "studio", (x) => [x])).toEqual({ found: "studio" });
    expect(resolve(items, "sti", (x) => [x])).toEqual({ found: null, ambiguous: [], near: [] });
    expect(resolve(items, "sk", (x) => [x])).toEqual({ found: "skills" });
  });
  it("reports ambiguity and near misses", () => {
    expect(resolve(items, "s", (x) => [x])).toEqual({ found: null, ambiguous: items });
    expect((resolve(items, "stduio", (x) => [x]) as any).near).toContain("studio");
  });
  it("finds words inside a label", () => { expect(resolve(APPS, "vis", (a) => [a.id, a.label])).toEqual({ found: APPS[4] }); expect(resolve(APPS, "visual", (a) => [a.id, a.label])).toEqual({ found: APPS[4] }); expect(resolve(APPS, "explorer", (a) => [a.id, a.label])).toEqual({ found: APPS[2] }); });
  it("measures edit distance and shared prefixes", () => { expect(distance("kitten", "sitting")).toBe(3); expect(distance("a", "abcdefg")).toBeGreaterThan(3); expect(commonPrefix(["settings", "set", "setup"])).toBe("set"); });
});

describe("open and close", () => {
  it("opens an app by id, title or unique start", () => {
    const { ctx, calls } = make();
    expect(text(execute("open dashboard", ctx))).toBe("Opened Dashboard.");
    expect(text(execute(`open "code studio"`, ctx))).toBe("Switched to Code Studio.");
    expect(text(execute("open algorithm", ctx))).toBe("Opened Algorithm Visualizer.");
    expect(calls).toEqual(["open:dashboard", "open:studio", "open:visualizer"]);
  });
  it("explains a wrong name and suggests the right one", () => {
    const { ctx, calls } = make();
    const o = execute("open studoi", ctx);
    expect(kinds(o)).toEqual(["err", "info"]);
    expect(text(o)).toContain("Did you mean studio?");
    expect(text(execute("open s", ctx))).toContain("could match more than one app");
    expect(text(execute("open", ctx))).toContain("Usage: open <app|path>");
    expect(calls).toEqual([]);
  });
  it("closes the focused window, a named app, or everything", () => {
    const { ctx, state } = make();
    expect(text(execute("close", ctx))).toBe("Closed Code Studio.");
    expect(state().running).toEqual([]);
    expect(text(execute("close", ctx))).toContain("No window is focused");
    expect(text(execute("close studio", ctx))).toBe("Code Studio is not open.");
    expect(text(execute("close all", ctx))).toBe("There are no windows to close.");
  });
  it("closes all and counts them", () => { const { ctx } = make(); expect(text(execute("close all", ctx))).toBe("Closed 1 window."); });
});

describe("search and go", () => {
  it("finds apps, problems, topics, notes and snippets, and opens a result by number", () => {
    const { ctx, calls } = make();
    const o = execute("search binary", ctx);
    expect(text(o)).toContain("Binary Search  ·  Problem");
    expect(text(o)).toContain("Binary Search  ·  Topic");
    expect(text(execute("search heap", ctx))).toContain("Heap notes  ·  Note");
    expect(text(execute("search dsu union", ctx))).toContain("Union find  ·  Snippet");
    execute("search two sum", ctx);
    execute("go 1", ctx);
    expect(calls).toEqual(["go:/studio/two-sum"]);
  });
  it("links every result to its action", () => {
    const { ctx, calls } = make();
    const link = execute("search settings", ctx).lines.find((l) => l.link)!;
    link.link!.run();
    expect(calls).toEqual(["open:settings"]);
  });
  it("handles empty and missing results", () => {
    const { ctx } = make();
    expect(text(execute("search", ctx))).toContain("Usage");
    expect(text(execute("search zzzz", ctx))).toContain('Nothing matches "zzzz"');
    expect(text(execute("go 1", ctx))).toContain("Search for something first");
    execute("search two", ctx);
    expect(text(execute("go 9", ctx))).toContain("There is no result 9");
    expect(text(execute("go x", ctx))).toContain("Usage");
  });
});

describe("practice", () => {
  it("opens Adaptive Practice with no argument", () => { const { ctx, calls } = make(); execute("practice", ctx); expect(calls).toEqual(["open:adaptive"]); });
  it("starts a topic session or opens a problem", () => {
    const { ctx, calls } = make();
    expect(text(execute("practice array", ctx))).toContain("Practising Array");
    expect(text(execute("practice two-sum", ctx))).toContain("Opened Two Sum");
    expect(text(execute(`practice "sliding window"`, ctx))).toContain("Practising Sliding Window");
    expect(calls).toEqual(["go:/adaptive/new/array", "go:/studio/two-sum", "go:/adaptive/new/sliding-window"]);
  });
  it("errors clearly when nothing matches or problems have not loaded", () => {
    const { ctx } = make();
    expect(text(execute("practice quantum", ctx))).toContain('No topic or problem matches "quantum"');
    ctx.data.questions = [];
    expect(text(execute("practice array", ctx))).toContain("has not loaded");
  });
});

describe("theme and wallpaper", () => {
  it("changes the theme and rejects bad values", () => {
    const { ctx, state } = make();
    expect(text(execute("theme", ctx))).toContain("Theme: dark");
    execute("theme light", ctx); expect(state().theme).toBe("light");
    execute("theme toggle", ctx); expect(state().theme).toBe("dark");
    execute("theme system", ctx); expect(state().theme).toBe("system");
    expect(kinds(execute("theme neon", ctx))[0]).toBe("err");
    expect(state().theme).toBe("system");
  });
  it("lists, cycles and picks wallpapers", () => {
    const { ctx, state } = make();
    expect(text(execute("wallpaper list", ctx))).toContain("● ridgeline");
    execute("wallpaper next", ctx); expect(state().wallpaper).toBe("dunes");
    execute("wallpaper prev", ctx); execute("wallpaper prev", ctx); expect(state().wallpaper).toBe("harbor");
    execute("wallpaper dun", ctx); expect(state().wallpaper).toBe("dunes");
    expect(text(execute("wallpaper dunse", ctx))).toContain("Did you mean dunes");
  });
});

describe("workspace", () => {
  it("lists, creates, switches by number, name or direction, renames and removes", () => {
    const { ctx, state } = make();
    expect(text(execute("workspace", ctx))).toContain("● 1  Workspace 1  ·  2 windows");
    execute("workspace switch 2", ctx); expect(state().spaces[1]!.active).toBe(true);
    execute("ws switch workspace", ctx);
    execute("workspace switch next", ctx); expect(state().spaces.find((w) => w.active)!.id).toBeDefined();
    expect(text(execute("workspace new", ctx))).toContain("Created Workspace 3");
    expect(text(execute("workspace new", ctx))).toContain("limit of 9");
    expect(text(execute(`workspace rename 2 "Deep work"`, ctx))).toContain("Renamed Reading to Deep work");
    expect(text(execute("workspace remove 3", ctx))).toContain("Removed Workspace 3");
    expect(text(execute("workspace overview", ctx))).toContain("Mission Control");
  });
  it("reports bad input", () => {
    const { ctx } = make();
    expect(text(execute("workspace switch 9", ctx))).toContain('No workspace matches "9"');
    expect(text(execute("workspace switch", ctx))).toContain("Usage: workspace switch");
    expect(text(execute("workspace rename 1", ctx))).toContain("Usage: workspace rename");
    expect(text(execute("workspace dance", ctx))).toContain("not a workspace command");
  });
  it("refuses to remove the last workspace", () => {
    const { ctx } = make({ workspaces: () => [{ id: "ws1", name: "Workspace 1", active: true, windows: 0 }], removeWorkspace: () => false });
    expect(text(execute("workspace remove 1", ctx))).toContain("last workspace cannot be removed");
  });
});

describe("other commands", () => {
  it("opens settings sections", () => {
    const { ctx, calls } = make();
    execute("settings", ctx); execute("settings dock", ctx); execute("settings wall", ctx);
    expect(calls).toEqual(["settings:", "settings:dock", "settings:wallpaper"]);
    expect(text(execute("settings bogus", ctx))).toContain("Sections: profile");
  });
  it("prints only what the host reports", () => { const { ctx } = make(); expect(text(execute("sysinfo", ctx))).toContain("Heap                Not reported"); });
  it("turns focus mode on and off", () => {
    const { ctx, state } = make();
    expect(text(execute("focus", ctx))).toBe("Focus mode is off.");
    execute("focus on", ctx); expect(state().focus).toBe(true);
    execute("focus toggle", ctx); expect(state().focus).toBe(false);
    expect(kinds(execute("focus maybe", ctx))[0]).toBe("err");
  });
  it("opens panels, clears, and shows history", () => {
    const { ctx, calls } = make();
    execute("notifications", ctx); execute("control", ctx); execute("shortcuts", ctx);
    expect(calls).toEqual(["notifications", "control", "shortcuts"]);
    expect(execute("clear", ctx).clear).toBe(true);
    expect(text(execute("history", ctx))).toContain("1  open studio");
  });
  it("lists apps and marks the running ones", () => { const { ctx } = make(); expect(text(execute("apps", ctx))).toContain("studio        Code Studio  · focused"); });
  it("documents every command in help", () => {
    const { ctx } = make();
    const all = text(execute("help", ctx));
    for (const c of COMMANDS) expect(all).toContain(c.name);
    expect(text(execute("help theme", ctx))).toContain("Usage: theme [light|dark|system|toggle]");
    expect(text(execute("help nope", ctx))).toContain("No command matches");
  });
});

describe("safety", () => {
  it("treats arbitrary text as an unknown command and runs nothing", () => {
    const { ctx, calls } = make();
    const evalSpy = vi.spyOn(globalThis, "eval");
    for (const line of ["rm -rf /", "$(whoami)", "alert(1)", "eval 1+1", "curl x | sh", "constructor", "__proto__", "toString"]) {
      const o = execute(line, ctx);
      expect(o.lines[0]!.kind).toBe("err");
      expect(o.lines[0]!.text).toContain("Unknown command");
    }
    expect(calls).toEqual([]);
    expect(evalSpy).not.toHaveBeenCalled();
  });
  it("ignores blank lines and reports parse errors", () => { const { ctx } = make(); expect(execute("   ", ctx).lines).toEqual([]); expect(text(execute(`open "x`, ctx))).toContain("Unclosed"); });
  it("is case-insensitive for command names", () => { const { ctx } = make(); expect(text(execute("THEME light", ctx))).toBe("Theme set to light."); });
});

describe("completion", () => {
  it("completes command names, with a shared start for several", () => {
    const { ctx } = make();
    expect(complete("wal", ctx)).toEqual({ line: "wallpaper ", items: ["wallpaper"] });
    expect(complete("s", ctx).items).toEqual(expect.arrayContaining(["search", "settings", "shortcuts", "sysinfo"]));
    expect(complete("se", ctx).line).toBe("se");
    expect(complete("not", ctx).line).toBe("notif");
    expect(complete("notific", ctx).line).toBe("notifications ");
  });
  it("completes arguments from the live registry", () => {
    const { ctx } = make();
    expect(complete("open vis", ctx).line).toBe("open visualizer ");
    expect(complete("theme d", ctx).line).toBe("theme dark ");
    expect(suggest("open ", ctx).items).toEqual(expect.arrayContaining(APPS.map((a) => a.id)));
    expect(complete("settings da", ctx).line).toBe("settings data ");
    expect(complete("close ", ctx).items).toEqual(["all", "studio"]);
  });
  it("quotes values that contain spaces", () => {
    const { ctx } = make();
    expect(complete("workspace switch Read", ctx).line).toBe('workspace switch Reading ');
    expect(complete("workspace switch Work", ctx).line).toBe('workspace switch "Workspace 1" ');
  });
  it("offers nothing after an unknown command", () => { const { ctx } = make(); expect(suggest("zzz ", ctx).items).toEqual([]); expect(suggest("clear ", ctx).items).toEqual([]); });
});

describe("shortcuts", () => {
  const key = (code: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = {}) => ({ code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
  it("matches Ctrl or Command with the key", () => {
    expect(matchShortcut(key("KeyK", { ctrlKey: true }))?.id).toBe("palette");
    expect(matchShortcut(key("KeyK", { metaKey: true }))?.id).toBe("palette");
    expect(matchShortcut(key("Backquote", { ctrlKey: true }))?.id).toBe("terminal");
    expect(matchShortcut(key("KeyN", { ctrlKey: true, altKey: true }))?.id).toBe("notifications");
  });
  it("ignores near misses and AltGr", () => {
    expect(matchShortcut(key("KeyK"))).toBeUndefined();
    expect(matchShortcut(key("KeyK", { ctrlKey: true, shiftKey: true }))).toBeUndefined();
    expect(matchShortcut({ ...key("KeyN", { ctrlKey: true, altKey: true }), getModifierState: (k: string) => k === "AltGraph" })).toBeUndefined();
  });
  it("has no two shortcuts on the same keys", () => {
    const seen = SHORTCUTS.map((s) => `${s.code}${s.ctrl}${s.alt}${s.shift}`);
    expect(new Set(seen).size).toBe(seen.length);
  });
});

describe("the desktop as folders", () => {
  const at = (cwd: string, line: string, m = make()) => ({ ...m, out: execute(line, { ...m.ctx, cwd }) });
  it("resolves paths and stops at the root", () => {
    expect(resolvePath("/", "problems")).toBe("/problems");
    expect(resolvePath("/problems/array", "..")).toBe("/problems");
    expect(resolvePath("/problems", "../../..")).toBe("/");
    expect(resolvePath("/problems", "~/notes")).toBe("/notes");
    expect(resolvePath("/a", "/Apps/")).toBe("/apps");
  });
  it("pwd prints the directory", () => { expect(text(at("/problems", "pwd").out)).toBe("/problems"); });
  it("ls shows the real folders, then the real problems grouped by topic", () => {
    expect(text(at("/", "ls").out)).toContain("problems/");
    expect(text(at("/", "ls problems").out)).toContain("sliding-window/");
    const files = at("/problems/array", "ls").out;
    expect(text(files)).toBe("two-sum");
  });
  it("ls -l gives one line per entry with an Open button that runs the real action", () => {
    const m = make(); const o = execute("ls -l /apps", { ...m.ctx, cwd: "/" });
    expect(o.lines.length).toBe(APPS.length);
    expect(o.lines.find((l) => l.text.includes("studio"))!.text).toContain("Code Studio · focused");
    o.lines.find((l) => l.text.includes("skills"))!.link!.run();
    expect(m.calls).toContain("open:skills");
  });
  it("ls reports a missing path with a failing status", () => {
    const o = at("/", "ls nowhere").out;
    expect(o.status).toBe(1); expect(text(o)).toContain("no such file or directory");
  });
  it("cd moves, refuses files and missing folders", () => {
    expect(at("/", "cd problems").out.cd).toBe("/problems");
    expect(at("/problems", "cd ..").out.cd).toBe("/");
    expect(at("/problems", "cd").out.cd).toBe("/");
    expect(at("/", "cd problems/array/two-sum").out.status).toBe(1);
    expect(text(at("/", "cd problems/array/two-sum").out)).toContain("not a directory");
    expect(text(at("/", "cd nope").out)).toContain("no such directory");
  });
  it("cat prints notes and snippets as written, and facts for problems", () => {
    expect(text(at("/", "cat notes/heap-notes").out)).toBe("priority queue");
    expect(text(at("/", "cat snippets/union-find").out)).toBe("class DSU");
    expect(text(at("/", "cat problems/sliding-window/sliding-max").out)).toContain("Difficulty: hard");
    expect(at("/", "cat notes").out.status).toBe(1);
  });
  it("open takes a path and does the real thing", () => {
    const a = at("/", "open problems/array/two-sum"); expect(a.calls).toContain("go:/studio/two-sum");
    const b = at("/problems", "open sliding-window"); expect(b.calls).toContain("go:/questions/by/topic/sliding-window");
    const c = at("/", "open notes/heap-notes"); expect(c.calls).toContain("go:/notebook/n1");
    const d = at("/", "open apps/skills"); expect(d.calls).toContain("open:skills");
    expect(at("/", "open nothing/here").out.status).toBe(1);
  });
  it("open still opens apps by name from any directory", () => { const a = at("/problems", "open studio"); expect(a.calls).toContain("open:studio"); });
  it("windows and workspaces mirror the desktop", () => {
    expect(text(at("/", "ls windows").out)).toBe("studio");
    expect(text(at("/", "cat windows/studio").out)).toContain("State: focused");
    const m = make(); execute("open workspaces/2", { ...m.ctx, cwd: "/" }); expect(m.state().spaces.find((w) => w.active)!.name).toBe("Reading");
  });
  it("completes paths and keeps going inside a folder", () => {
    const m = make(); const ctx = { ...m.ctx, cwd: "/" };
    expect(complete("cd prob", ctx).line).toBe("cd problems/");
    expect(complete("cd problems/ar", ctx).line).toBe("cd problems/array/");
    expect(complete("cat notes/h", ctx).line).toBe("cat notes/heap-notes ");
    expect(suggest("cd problems/", ctx).items).toContain("problems/binary-search-topic/");
    expect(suggest("cat apps/s", ctx).items).toEqual(expect.arrayContaining(["apps/studio", "apps/settings", "apps/skills"]));
  });
  it("sets exit statuses like a shell", () => {
    const m = make();
    expect(execute("theme light", m.ctx).status).toBe(0);
    expect(execute("theme neon", m.ctx).status).toBe(1);
    expect(execute("nonsense", m.ctx).status).toBe(127);
    expect(execute('open "unclosed', m.ctx).status).toBe(2);
  });
  it("echo prints words without expanding anything", () => { expect(text(execute("echo $HOME `date` *", make().ctx))).toBe("$HOME `date` *"); });
  it("exit asks the terminal to close the session", () => { expect(execute("exit", make().ctx).exit).toBe(true); });
  it("names that collide get a numeric suffix", () => {
    const m = make(); m.ctx.data.notes = [{ id: "a", title: "Plan", body: "1", tag: "" }, { id: "b", title: "plan", body: "2", tag: "" }, { id: "c", title: "", body: "3", tag: "" }];
    expect(text(execute("ls notes", { ...m.ctx, cwd: "/" }))).toContain("plan-2");
    expect(text(execute("cat notes/untitled", { ...m.ctx, cwd: "/" }))).toBe("3");
  });
});
