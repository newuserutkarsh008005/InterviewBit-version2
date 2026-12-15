import { rank } from "../palette/search.ts";
import type { Context, Line, Outcome } from "./host.ts";
import { children, cwdOf, pathCandidates, resolvePath, segments, stat } from "./fs.ts";
import { commonPrefix, resolve, tokenize } from "./parse.ts";

export type Command = {
  name: string;
  aliases?: string[];
  summary: string;
  usage: string;
  details?: string[];
  /** Full-word candidates for the last argument typed so far (`args` ends with the partial word). */
  complete?: (args: string[], ctx: Context) => string[];
  run: (args: string[], ctx: Context) => Line[] | Outcome;
};

const out = (text: string, link?: Line["link"]): Line => ({ kind: "out", text, link });
const info = (text: string): Line => ({ kind: "info", text });
const head = (text: string): Line => ({ kind: "head", text });
const err = (text: string): Line => ({ kind: "err", text });
const fail = (...text: string[]): Line[] => text.map(err);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const list = (names: string[]) => names.map((n) => `"${n}"`).join(", ");

function unknown(what: string, input: string, near: string[]): Line[] {
  return [err(`No ${what} matches "${input}".`), ...(near.length ? [info(`Did you mean ${near.join(", ")}?`)] : [])];
}

const topicsOf = (ctx: Context) => {
  const seen = new Map<string, string>();
  for (const q of ctx.data.questions) if (q.topic) seen.set(q.topic.slug, q.topic.name);
  return [...seen].map(([slug, name]) => ({ slug, name }));
};

/** Searches apps, problems, topics, notes and snippets. Used by `search` and shared with nothing that evaluates text. */
export function searchEverything(ctx: Context, query: string, limit = 12) {
  const { host, data } = ctx;
  const entries = [
    ...host.apps.map((a) => ({ id: `app:${a.id}`, label: a.label, hint: "App", keywords: a.about, run: () => host.openApp(a.id) })),
    ...topicsOf(ctx).map((t) => ({ id: `topic:${t.slug}`, label: t.name, hint: "Topic", keywords: t.slug, run: () => host.go(`/questions/by/topic/${t.slug}`) })),
    ...data.questions.map((q) => ({ id: `q:${q.slug}`, label: q.title, hint: "Problem", keywords: `${q.topic?.name ?? ""} ${q.difficulty ?? ""} ${q.slug}`, run: () => host.go(`/studio/${q.slug}`) })),
    ...data.notes.map((n) => ({ id: `n:${n.id}`, label: n.title || "Untitled", hint: "Note", keywords: `${n.tag} ${n.body.slice(0, 500)}`, run: () => host.go(`/notebook/${n.id}`) })),
    ...data.snippets.map((n) => ({ id: `s:${n.id}`, label: n.title || "Untitled", hint: "Snippet", keywords: `${n.tag} ${n.body.slice(0, 500)}`, run: () => host.go(`/snippets/${n.id}`) })),
  ];
  const all = rank(entries, query, 500);
  return { shown: all.slice(0, limit), total: all.length };
}

function appFrom(ctx: Context, input: string) {
  return resolve(ctx.host.apps, input, (a) => [a.id, a.label]);
}
const appNames = (ctx: Context) => ctx.host.apps.flatMap((a) => [a.id]);

function workspaceFrom(ctx: Context, input: string) {
  const all = ctx.host.workspaces();
  if (/^\d+$/.test(input)) { const w = all[Number(input) - 1]; return w ? { found: w } : { found: null, ambiguous: [] as typeof all, near: [] as typeof all }; }
  return resolve(all, input, (w) => [w.name]);
}

export const COMMANDS: Command[] = [
  {
    name: "help", aliases: ["?", "man"], summary: "List commands, or explain one", usage: "help [command]",
    complete: (args) => (args.length === 1 ? COMMANDS.map((c) => c.name) : []),
    run: ([name]) => {
      if (!name) return [head("Commands"), ...COMMANDS.map((c) => out(`${c.name.padEnd(14)}${c.summary}`)), info("Type help <command> for usage. Press Tab to complete, ↑ and ↓ for earlier commands.")];
      const c = COMMANDS.find((x) => x.name === name.toLowerCase() || x.aliases?.includes(name.toLowerCase()));
      return c ? [head(c.name), out(c.summary), out(`Usage: ${c.usage}`), ...(c.details ?? []).map((d) => info(d))] : unknown("command", name, COMMANDS.filter((x) => x.name.startsWith(name[0]!.toLowerCase())).map((x) => x.name).slice(0, 3));
    },
  },
  {
    name: "open", summary: "Open an application, or a file or folder from ls", usage: "open <app|path>",
    details: ["The name can be the app's id or its title, or the start of either: open studio, open \"Code Studio\", open viz.", "A path opens what it names: open /problems/two-pointers/two-sum starts that problem in Code Studio."],
    complete: (args, ctx) => (args.length === 1 ? [...appNames(ctx), ...pathCandidates(ctx, args[0]!)] : []),
    run: (args, ctx) => {
      if (!args.length) return fail("Usage: open <app|path>", "Run apps to see the list.");
      const typed = args.join(" ");
      const here = stat(ctx, resolvePath(cwdOf(ctx), typed));
      if (/[/~]|^\./.test(typed) || (here && !ctx.host.apps.some((a) => a.id === typed.toLowerCase()) && here.entry)) {
        if (!here) return fail(`open: no such file or directory: ${typed}`);
        if (!here.entry) return fail("open: / is the top of the desktop. Use ls to look inside.");
        return here.entry.run ? [out(here.entry.run())] : fail(`open: ${typed} is a directory with no app of its own. Use cd and ls.`);
      }
      const m = appFrom(ctx, typed);
      if (m.found) {
        const was = ctx.host.running().some((r) => r.appId === m.found!.id);
        ctx.host.openApp(m.found.id);
        return [out(`${was ? "Switched to" : "Opened"} ${m.found.label}.`)];
      }
      return "near" in m ? unknown("app", args.join(" "), m.near.map((a) => a.id)) : fail(`"${args.join(" ")}" could match more than one app: ${list(m.ambiguous.map((a) => a.id))}.`);
    },
  },
  {
    name: "close", summary: "Close an app's window, the focused one, or all", usage: "close [app|all]",
    complete: (args, ctx) => (args.length === 1 ? ["all", ...ctx.host.running().map((r) => r.appId)] : []),
    run: (args, ctx) => {
      const { host } = ctx;
      if (args[0]?.toLowerCase() === "all") { const n = host.closeAll(); return n ? [out(`Closed ${plural(n, "window")}.`)] : [info("There are no windows to close.")]; }
      let id: string | null;
      if (!args.length) {
        id = host.focusedApp();
        if (!id) return fail("No window is focused. Say which app to close, for example: close studio.");
      } else {
        const m = appFrom(ctx, args.join(" "));
        if (!m.found) return "near" in m ? unknown("app", args.join(" "), m.near.map((a) => a.id)) : fail(`"${args.join(" ")}" could match more than one app: ${list(m.ambiguous.map((a) => a.id))}.`);
        id = m.found.id;
      }
      const label = host.apps.find((a) => a.id === id)!.label;
      const n = host.closeApp(id);
      return n ? [out(`Closed ${label}.`)] : fail(`${label} is not open.`);
    },
  },
  {
    name: "apps", summary: "List every application and which are open", usage: "apps",
    run: (_a, { host }) => {
      const running = host.running();
      return [head("Applications"), ...host.apps.map((a) => {
        const r = running.find((x) => x.appId === a.id);
        return out(`${a.id.padEnd(14)}${a.label}${r ? (r.focused ? "  · focused" : r.minimized ? "  · minimized" : "  · open") : ""}`, { label: r ? "Switch" : "Open", run: () => host.openApp(a.id) });
      })];
    },
  },
  {
    name: "search", aliases: ["find"], summary: "Search apps, problems, topics, notes and snippets", usage: "search <words>",
    run: (args, ctx) => {
      const q = args.join(" ").trim();
      if (!q) return fail("Usage: search <words>");
      const { shown, total } = searchEverything(ctx, q);
      ctx.results.current = shown.map((r) => ({ label: r.label, run: r.run }));
      if (!total) return [info(`Nothing matches "${q}".`)];
      return [
        head(`${plural(total, "result")} for "${q}"`),
        ...shown.map((r, i) => out(`${String(i + 1).padStart(2)}  ${r.label}  ·  ${r.hint}`, { label: "Open", run: r.run })),
        ...(total > shown.length ? [info(`${total - shown.length} more. Narrow the search to see them.`)] : []),
        info("Type go <number> to open a result."),
      ];
    },
  },
  {
    name: "go", summary: "Open a result from the last search", usage: "go <number>",
    run: ([n], { results }) => {
      const i = Number(n);
      if (!n || !Number.isInteger(i)) return fail("Usage: go <number>");
      const target = results.current[i - 1];
      if (!target) return fail(results.current.length ? `There is no result ${i}. The last search had ${results.current.length}.` : "Search for something first.");
      target.run();
      return [out(`Opened ${target.label}.`)];
    },
  },
  {
    name: "practice", summary: "Start practice, on a topic or on one problem", usage: "practice [topic|problem]",
    details: ["With no argument, opens Adaptive Practice. A topic starts a practice session there; a problem opens in Code Studio."],
    complete: (args, ctx) => (args.length === 1 ? [...topicsOf(ctx).map((t) => t.slug), ...ctx.data.questions.map((q) => q.slug)] : []),
    run: (args, ctx) => {
      const { host } = ctx;
      if (!args.length) { host.openApp("adaptive"); return [out("Opened Adaptive Practice.")]; }
      const text = args.join(" ");
      const topics = topicsOf(ctx);
      const t = resolve(topics, text, (x) => [x.slug, x.name]);
      const q = resolve(ctx.data.questions, text, (x) => [x.slug, x.title]);
      const exactQ = ctx.data.questions.find((x) => x.slug === text.toLowerCase() || x.title.toLowerCase() === text.toLowerCase());
      if (exactQ) { host.go(`/studio/${exactQ.slug}`); return [out(`Opened ${exactQ.title} in Code Studio.`)]; }
      if (t.found) { host.go(`/adaptive/new/${t.found.slug}`); return [out(`Practising ${t.found.name}. Choose how many problems in Adaptive Practice.`)]; }
      if (q.found) { host.go(`/studio/${q.found.slug}`); return [out(`Opened ${q.found.title} in Code Studio.`)]; }
      const ambiguous = [...("ambiguous" in t ? t.ambiguous.map((x) => x.slug) : []), ...("ambiguous" in q ? q.ambiguous.slice(0, 4).map((x) => x.slug) : [])];
      if (ambiguous.length) return fail(`"${text}" could mean more than one: ${list(ambiguous.slice(0, 6))}.`);
      if (!ctx.data.questions.length) return fail("The problem list has not loaded yet, so there is nothing to match. Try again in a moment.");
      return unknown("topic or problem", text, [...("near" in t ? t.near.map((x) => x.slug) : []), ...("near" in q ? q.near.map((x) => x.slug) : [])].slice(0, 3));
    },
  },
  {
    name: "theme", summary: "Show or change the colour theme", usage: "theme [light|dark|system|toggle]",
    complete: (args) => (args.length === 1 ? ["light", "dark", "system", "toggle"] : []),
    run: ([value], { host }) => {
      if (!value) return [out(`Theme: ${host.theme()}.`), info("Options: light, dark, system, toggle.")];
      const v = value.toLowerCase();
      if (v === "toggle") { const next = host.theme() === "dark" ? "light" : "dark"; host.setTheme(next); return [out(`Theme set to ${next}.`)]; }
      if (v === "light" || v === "dark" || v === "system") { host.setTheme(v); return [out(`Theme set to ${v}.`)]; }
      return fail(`"${value}" is not a theme.`, "Options: light, dark, system, toggle.");
    },
  },
  {
    name: "wallpaper", summary: "List or change the wallpaper", usage: "wallpaper [list|next|prev|<name>]",
    complete: (args, { host }) => (args.length === 1 ? ["list", "next", "prev", ...host.wallpapers.map((w) => w.id)] : []),
    run: (args, { host }) => {
      const all = host.wallpapers;
      const now = host.wallpaper();
      const v = args.join(" ").toLowerCase();
      if (!v || v === "list") return [head("Wallpapers"), ...all.map((w) => out(`${w.id === now ? "●" : " "} ${w.id.padEnd(16)}${w.label}`, w.id === now ? undefined : { label: "Use", run: () => host.setWallpaper(w.id) })), ...(now === "custom" ? [info("Your own picture is in use.")] : [])];
      if (v === "next" || v === "prev") {
        const i = all.findIndex((w) => w.id === now);
        const next = all[(i + (v === "next" ? 1 : -1) + all.length) % all.length]!;
        host.setWallpaper(next.id);
        return [out(`Wallpaper: ${next.label}.`)];
      }
      const m = resolve(all, v, (w) => [w.id, w.label]);
      if (m.found) { host.setWallpaper(m.found.id); return [out(`Wallpaper: ${m.found.label}.`)]; }
      return "near" in m ? unknown("wallpaper", v, m.near.map((w) => w.id)) : fail(`"${v}" could match more than one: ${list(m.ambiguous.map((w) => w.id))}.`);
    },
  },
  {
    name: "workspace", aliases: ["ws"], summary: "List, create, switch, rename or remove workspaces", usage: "workspace [list|new|switch <n|name|next|prev>|rename <n|name> <new name>|remove <n|name>|overview]",
    complete: (args, ctx) => {
      if (args.length === 1) return ["list", "new", "switch", "rename", "remove", "overview"];
      if (args.length === 2 && ["switch", "rename", "remove"].includes(args[0]!.toLowerCase())) return [...(args[0] === "switch" ? ["next", "prev"] : []), ...ctx.host.workspaces().map((w) => w.name)];
      return [];
    },
    run: (args, ctx) => {
      const { host } = ctx;
      const sub = (args[0] ?? "list").toLowerCase();
      const need = (what: string) => (args[1] ? null : fail(`Usage: workspace ${what}`));
      if (sub === "list") return [head("Workspaces"), ...host.workspaces().map((w, i) => out(`${w.active ? "●" : " "} ${i + 1}  ${w.name}  ·  ${plural(w.windows, "window")}`, w.active ? undefined : { label: "Switch", run: () => host.switchWorkspace(w.id) }))];
      if (sub === "new") return host.newWorkspace() ? [out(`Created ${host.workspaces().find((w) => w.active)!.name}.`)] : fail("The limit of 9 workspaces is reached.");
      if (sub === "overview" || sub === "mission-control") { host.missionControl(); return [out("Opened Mission Control.")]; }
      if (sub === "switch") {
        const bad = need("switch <n|name|next|prev>"); if (bad) return bad;
        const all = host.workspaces();
        const t = args[1]!.toLowerCase();
        if (t === "next" || t === "prev") {
          const i = all.findIndex((w) => w.active);
          const w = all[(i + (t === "next" ? 1 : -1) + all.length) % all.length]!;
          host.switchWorkspace(w.id);
          return [out(`Switched to ${w.name}.`)];
        }
        const m = workspaceFrom(ctx, args.slice(1).join(" "));
        if (m.found) { host.switchWorkspace(m.found.id); return [out(`Switched to ${m.found.name}.`)]; }
        return "near" in m ? unknown("workspace", args.slice(1).join(" "), m.near.map((w) => w.name)) : fail("That could match more than one workspace. Use its number.");
      }
      if (sub === "remove") {
        const bad = need("remove <n|name>"); if (bad) return bad;
        const m = workspaceFrom(ctx, args.slice(1).join(" "));
        if (!m.found) return "near" in m ? unknown("workspace", args.slice(1).join(" "), m.near.map((w) => w.name)) : fail("That could match more than one workspace. Use its number.");
        return host.removeWorkspace(m.found.id) ? [out(`Removed ${m.found.name}. Its windows moved to a neighbouring workspace.`)] : fail("The last workspace cannot be removed.");
      }
      if (sub === "rename") {
        if (args.length < 3) return fail("Usage: workspace rename <n|name> <new name>");
        const m = workspaceFrom(ctx, args[1]!);
        if (!m.found) return "near" in m ? unknown("workspace", args[1]!, m.near.map((w) => w.name)) : fail("That could match more than one workspace. Use its number.");
        const name = args.slice(2).join(" ").trim().slice(0, 40);
        host.renameWorkspace(m.found.id, name);
        return [out(`Renamed ${m.found.name} to ${name}.`)];
      }
      return fail(`"${sub}" is not a workspace command.`, "Options: list, new, switch, rename, remove, overview.");
    },
  },
  {
    name: "settings", summary: "Open System Settings, optionally on one section", usage: "settings [section]",
    complete: (args, { host }) => (args.length === 1 ? [...host.settingsPanes] : []),
    run: ([pane], { host }) => {
      if (!pane) { host.openSettings(); return [out("Opened System Settings.")]; }
      const m = resolve([...host.settingsPanes], pane, (p) => [p]);
      if (m.found) { host.openSettings(m.found); return [out(`Opened System Settings: ${m.found}.`)]; }
      return "near" in m ? [err(`There is no section "${pane}".`), info(`Sections: ${host.settingsPanes.join(", ")}.`)] : fail(`"${pane}" could match more than one section.`);
    },
  },
  {
    name: "sysinfo", summary: "Show what the system can honestly report", usage: "sysinfo",
    details: ["Values the browser does not report are shown as not reported rather than guessed."],
    run: (_a, { host }) => [head("System"), ...host.sysinfo().map((r) => out(`${r.label.padEnd(20)}${r.value}`))],
  },
  {
    name: "focus", summary: "Turn focus mode on or off", usage: "focus [on|off|toggle]",
    details: ["Focus mode hides the dock and desktop extras and silences notification pop-ups. It is not a Deep Work session."],
    complete: (args) => (args.length === 1 ? ["on", "off", "toggle"] : []),
    run: ([v], { host }) => {
      const now = host.focusMode();
      if (!v) return [out(`Focus mode is ${now ? "on" : "off"}.`)];
      const next = v.toLowerCase() === "toggle" ? !now : v.toLowerCase() === "on" ? true : v.toLowerCase() === "off" ? false : null;
      if (next === null) return fail(`"${v}" is not on, off or toggle.`);
      host.setFocusMode(next);
      return [out(`Focus mode ${next ? "on" : "off"}.`)];
    },
  },
  { name: "notifications", aliases: ["notify"], summary: "Open the Notification Center", usage: "notifications", run: (_a, { host }) => { host.openNotifications(); return [out("Opened the Notification Center.")]; } },
  { name: "control", summary: "Open the Control Center", usage: "control", run: (_a, { host }) => { host.openControlCenter(); return [out("Opened the Control Center.")]; } },
  { name: "shortcuts", summary: "Show keyboard shortcuts", usage: "shortcuts", run: (_a, { host }) => { host.openShortcuts(); return [out("Opened the shortcut list.")]; } },
  {
    name: "pwd", summary: "Print the current directory", usage: "pwd",
    run: (_a, ctx) => [out(cwdOf(ctx))],
  },
  {
    name: "ls", summary: "List what is in a directory", usage: "ls [-l] [path]",
    details: ["The desktop is laid out as folders: apps, problems (by topic), notes, snippets, windows and workspaces. -l shows one line per entry with a button to open it."],
    complete: (args, ctx) => (args.length === 0 ? [] : args[args.length - 1]!.startsWith("-") ? ["-l"] : pathCandidates(ctx, args[args.length - 1]!)),
    run: (args, ctx) => {
      const long = args.includes("-l");
      const target = args.filter((a) => a !== "-l")[0] ?? ".";
      if (target.startsWith("-")) return fail(`ls: unknown option ${target}`, "Usage: ls [-l] [path]");
      const found = stat(ctx, resolvePath(cwdOf(ctx), target));
      if (!found) return fail(`ls: no such file or directory: ${target}`);
      if (found.kind === "file") return [out(found.entry!.name)];
      const entries = children(ctx, segments(found.path)) ?? [];
      if (!entries.length) return [info("Empty.")];
      const label = (e: (typeof entries)[number]) => `${e.name}${e.kind === "dir" ? "/" : ""}`;
      if (!long) {
        const width = Math.max(...entries.map((e) => label(e).length)) + 2;
        const per = Math.max(1, Math.floor(64 / width));
        const rows: Line[] = [];
        for (let i = 0; i < entries.length; i += per) rows.push(out(entries.slice(i, i + per).map((e) => label(e).padEnd(width)).join("").trimEnd()));
        return rows;
      }
      const width = Math.max(...entries.map((e) => label(e).length)) + 2;
      return entries.map((e) => out(`${e.kind === "dir" ? "d" : "-"}  ${label(e).padEnd(width)}${e.hint}`, e.run ? { label: "Open", run: () => { e.run!(); } } : undefined));
    },
  },
  {
    name: "cd", summary: "Change the current directory", usage: "cd [path]",
    details: ["cd with no path, or cd ~, goes back to the top. cd .. goes up one level."],
    complete: (args, ctx) => (args.length === 1 ? pathCandidates(ctx, args[0]!, true) : []),
    run: (args, ctx) => {
      if (args.length > 1) return fail("cd: too many arguments", "Usage: cd [path]");
      const target = resolvePath(cwdOf(ctx), args[0] ?? "~");
      const found = stat(ctx, target);
      if (!found) return fail(`cd: no such directory: ${args[0]}`);
      if (found.kind === "file") return fail(`cd: not a directory: ${args[0]}`, "Use cat to read it or open to open it.");
      return { lines: [], cd: found.path };
    },
  },
  {
    name: "cat", summary: "Print a note, snippet, problem or app", usage: "cat <path>",
    details: ["Notes and snippets print their text. Problems, apps, windows and workspaces print what the desktop knows about them."],
    complete: (args, ctx) => (args.length >= 1 ? pathCandidates(ctx, args[args.length - 1]!) : []),
    run: (args, ctx) => {
      if (!args.length) return fail("Usage: cat <path>");
      const lines: Line[] = []; let bad = false;
      for (const target of args) {
        const found = stat(ctx, resolvePath(cwdOf(ctx), target));
        if (!found) { lines.push(err(`cat: no such file: ${target}`)); bad = true; }
        else if (found.kind === "dir") { lines.push(err(`cat: ${target}: is a directory`)); bad = true; }
        else lines.push(...found.entry!.read!().map((t) => out(t)));
      }
      return { lines, status: bad ? 1 : 0 };
    },
  },
  { name: "echo", summary: "Print the words you give it", usage: "echo [words]", details: ["Prints text as typed. Nothing is expanded or substituted."], run: (args) => [out(args.join(" "))] },
  { name: "whoami", summary: "Show who is signed in", usage: "whoami", run: (_a, ctx) => [out(ctx.user ?? "guest")] },
  { name: "date", summary: "Show the current date and time", usage: "date", run: () => [out(new Date().toString())] },
  { name: "exit", aliases: ["logout"], summary: "Close this terminal session", usage: "exit", run: () => ({ lines: [], exit: true }) },
  { name: "history", summary: "Show earlier commands", usage: "history", run: (_a, { history }) => (history.length ? history.map((h, i) => out(`${String(i + 1).padStart(3)}  ${h}`)) : [info("Nothing yet.")]) },
  { name: "clear", aliases: ["cls"], summary: "Clear the screen", usage: "clear", run: () => ({ lines: [], clear: true }) },
];

export const commandNames = () => COMMANDS.flatMap((c) => [c.name, ...(c.aliases ?? [])]);
const find = (name: string) => COMMANDS.find((c) => c.name === name || c.aliases?.includes(name));

/** Runs one line. Unknown words are errors with suggestions; nothing is ever evaluated. */
export function execute(line: string, ctx: Context): Outcome {
  const parsed = tokenize(line);
  if (!parsed.ok) return { lines: [err(parsed.error)], status: 2 };
  const [name, ...args] = parsed.tokens;
  if (!name) return { lines: [] };
  const command = find(name.toLowerCase());
  if (!command) {
    const near = resolve(COMMANDS, name, (c) => [c.name, ...(c.aliases ?? [])]);
    const suggestions = near.found ? [near.found.name] : "near" in near ? near.near.map((c) => c.name) : near.ambiguous.map((c) => c.name);
    return { lines: [err(`Unknown command: ${name}`), info(suggestions.length ? `Did you mean ${suggestions.join(", ")}? Type help for the list.` : "Type help for the list.")], status: 127 };
  }
  const result = command.run(args, ctx);
  const outcome = Array.isArray(result) ? { lines: result } : result;
  /** Like a shell: 0 for success, 1 when the command reported an error. */
  return { ...outcome, status: outcome.status ?? (outcome.lines.some((l) => l.kind === "err") ? 1 : 0) };
}

/* ---------- completion ---------- */
type Scan = { tokens: string[]; start: number; quote: string | null; trailing: boolean };
function scan(line: string): Scan {
  const tokens: string[] = [];
  let current = "", started = false, start = 0, quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === "\\" && i + 1 < line.length) { if (!started) start = i; current += line[++i]; started = true; continue; }
    if (quote) { if (ch === quote) quote = null; else current += ch; continue; }
    if (ch === '"' || ch === "'") { if (!started) start = i; quote = ch; started = true; continue; }
    if (/\s/.test(ch)) { if (started) { tokens.push(current); current = ""; started = false; } continue; }
    if (!started) start = i;
    current += ch; started = true;
  }
  if (started) tokens.push(current);
  return { tokens, start: started ? start : line.length, quote, trailing: !started };
}

export type Suggestions = { items: string[]; /** The line up to where the completed word begins. */ head: string; partial: string; quote: string | null };

export function suggest(line: string, ctx: Context): Suggestions {
  const s = scan(line);
  const partial = s.trailing ? "" : s.tokens[s.tokens.length - 1]!;
  const head = line.slice(0, s.start);
  const stripped = head;
  const first = s.tokens.length === 0 || (s.tokens.length === 1 && !s.trailing);
  const match = (items: string[]) => [...new Set(items)].filter((i) => i.toLowerCase().startsWith(partial.toLowerCase()));
  if (first) return { items: match(commandNames()), head: stripped, partial, quote: s.quote };
  const command = find(s.tokens[0]!.toLowerCase());
  if (!command?.complete) return { items: [], head: stripped, partial, quote: s.quote };
  const args = s.tokens.slice(1);
  if (s.trailing) args.push("");
  return { items: match(command.complete(args, ctx)), head: stripped, partial, quote: s.quote };
}

const insertion = (item: string, quote: string | null) => (quote ? `${quote}${item}${quote}` : /\s/.test(item) ? `"${item}"` : item);

/** The line after pressing Tab: the single match, or the longest shared start of several. */
export function complete(line: string, ctx: Context): { line: string; items: string[] } {
  const { items, head, partial, quote } = suggest(line, ctx);
  if (!items.length) return { line, items };
  if (items.length === 1) return { line: `${head}${insertion(items[0]!, quote)}${items[0]!.endsWith("/") ? "" : " "}`, items };
  const shared = commonPrefix(items);
  return { line: shared.length > partial.length ? `${head}${quote ?? ""}${shared}` : line, items };
}
