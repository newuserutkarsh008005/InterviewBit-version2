import type { Context } from "./host.ts";

/*
 * The terminal's working directory is a read-only view of what the desktop really holds: its apps, the problem list, the
 * user's notes and snippets, open windows and workspaces. Nothing here is stored or invented; every entry is derived from
 * the same data the apps show, and nothing can be created, changed or deleted through it.
 */
export type Entry = {
  name: string;
  kind: "dir" | "file";
  /** One line shown next to the name by `ls -l`. */
  hint: string;
  /** What `open` does with it. Absent when there is nothing sensible to open. */
  run?: () => string;
  /** What `cat` prints. Absent for directories. */
  read?: () => string[];
};

export const slugOf = (name: string) => name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Turns `cwd` and what was typed into an absolute path. `~` is the root; `..` stops at the root. */
export function resolvePath(cwd: string, input: string): string {
  const start = input === "~" || input.startsWith("~/") ? "/" : input.startsWith("/") ? "/" : cwd;
  const rest = input.startsWith("~") ? input.slice(1) : input;
  const out: string[] = start === "/" ? [] : start.split("/").filter(Boolean);
  for (const part of rest.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part.toLowerCase());
  }
  return `/${out.join("/")}`;
}
export const segments = (path: string) => path.split("/").filter(Boolean);

/** Names that are safe to type: lowercase words, made unique by a numeric suffix in list order. */
function named<T>(items: ReadonlyArray<T>, label: (item: T) => string, fallback: string) {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = slugOf(label(item)) || fallback;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { item, name: n === 1 ? base : `${base}-${n}` };
  });
}

const OTHER = "other";
const body = (text: string) => { const lines = text.split(/\r?\n/); return lines.length > 200 ? [...lines.slice(0, 200), `… ${lines.length - 200} more lines. Open it to read the rest.`] : lines; };

/** The entries inside a directory, or null when the path is not one. */
export function children(ctx: Context, path: string[]): Entry[] | null {
  const { host, data } = ctx;
  const dir = (name: string, hint: string, run?: () => string): Entry => ({ name, kind: "dir", hint, run });
  if (path.length === 0) {
    return [
      dir("apps", `${host.apps.length} applications`), dir("problems", `${data.questions.length} problems`, () => { host.openApp("questions"); return "Opened Problem Explorer."; }),
      dir("notes", `${data.notes.length} notes`, () => { host.openApp("notebook"); return "Opened Notebook."; }), dir("snippets", `${data.snippets.length} snippets`, () => { host.openApp("snippets"); return "Opened Snippet Library."; }),
      dir("windows", `${host.running().length} open`, () => { host.openApp("monitor"); return "Opened System Monitor."; }), dir("workspaces", `${host.workspaces().length} workspaces`, () => { host.missionControl(); return "Opened Mission Control."; }),
    ];
  }
  const [top, sub] = path;
  if (top === "apps" && path.length === 1) {
    const running = host.running();
    return host.apps.map((a): Entry => {
      const r = running.find((x) => x.appId === a.id);
      return { name: a.id, kind: "file", hint: `${a.label}${r ? (r.focused ? " · focused" : r.minimized ? " · minimized" : " · open") : ""}`, run: () => { host.openApp(a.id); return `${running.some((x) => x.appId === a.id) ? "Switched to" : "Opened"} ${a.label}.`; }, read: () => [a.label, a.about, `Route: ${a.path}`, r ? "Open now." : "Not open."] };
    });
  }
  if (top === "problems") {
    const byTopic = new Map<string, { name: string; items: Context["data"]["questions"][number][] }>();
    for (const q of data.questions) { const slug = q.topic?.slug ?? OTHER; const e = byTopic.get(slug) ?? { name: q.topic?.name ?? "Other", items: [] }; e.items.push(q); byTopic.set(slug, e); }
    const problem = (q: Context["data"]["questions"][number], name: string): Entry => ({
      name, kind: "file", hint: `${q.title}${q.difficulty ? ` · ${q.difficulty.toLowerCase()}` : ""}`,
      run: () => { host.go(`/studio/${q.slug}`); return `Opened ${q.title} in Code Studio.`; },
      read: () => [q.title, `Slug: ${q.slug}`, `Topic: ${q.topic?.name ?? "none"}`, `Difficulty: ${q.difficulty ? q.difficulty.toLowerCase() : "not reported"}`, "Run open on this file to solve it in Code Studio."],
    });
    if (path.length === 1) return [...byTopic].map(([slug, t]) => dir(slug, `${t.name} · ${t.items.length}`, slug === OTHER ? undefined : () => { host.go(`/questions/by/topic/${slug}`); return `Opened ${t.name} in Problem Explorer.`; }));
    if (path.length === 2) { const t = byTopic.get(sub!); return t ? t.items.map((q) => problem(q, q.slug)) : null; }
    return null;
  }
  if ((top === "notes" || top === "snippets") && path.length === 1) {
    const list = top === "notes" ? data.notes : data.snippets;
    return named(list, (n) => n.title, "untitled").map(({ item, name }): Entry => ({
      name, kind: "file", hint: `${item.title || "Untitled"}${item.tag ? ` · ${item.tag}` : ""}`,
      run: () => { host.go(`/${top === "notes" ? "notebook" : "snippets"}/${item.id}`); return `Opened ${item.title || "Untitled"}.`; }, read: () => body(item.body || ""),
    }));
  }
  if (top === "windows" && path.length === 1) {
    const spaces = host.workspaces();
    return host.running().map((r): Entry => {
      const app = host.apps.find((a) => a.id === r.appId); const space = spaces.find((w) => w.id === r.workspace);
      const state = r.focused ? "focused" : r.minimized ? "minimized" : "open";
      return { name: r.appId, kind: "file", hint: `${app?.label ?? r.appId} · ${state}`, run: () => { host.openApp(r.appId); return `Switched to ${app?.label ?? r.appId}.`; }, read: () => [app?.label ?? r.appId, `State: ${state}`, `Workspace: ${space?.name ?? "unknown"}`] };
    });
  }
  if (top === "workspaces" && path.length === 1) {
    return host.workspaces().map((w, i): Entry => ({ name: String(i + 1), kind: "file", hint: `${w.name} · ${w.windows} window${w.windows === 1 ? "" : "s"}${w.active ? " · current" : ""}`, run: () => { host.switchWorkspace(w.id); return `Switched to ${w.name}.`; }, read: () => [w.name, `${w.windows} window${w.windows === 1 ? "" : "s"}`, w.active ? "Current workspace." : "Not the current workspace."] }));
  }
  return null;
}

export type Found = { path: string; kind: "dir" | "file"; entry: Entry | null };

/** Looks a path up; null when it does not exist. The root has no entry. */
export function stat(ctx: Context, absolute: string): Found | null {
  const parts = segments(absolute);
  if (!parts.length) return { path: "/", kind: "dir", entry: null };
  let entry: Entry | null = null;
  for (let i = 0; i < parts.length; i++) {
    const here = children(ctx, parts.slice(0, i));
    const next: Entry | undefined = here?.find((e) => e.name === parts[i]);
    if (!next) return null;
    entry = next;
    if (next.kind === "file" && i < parts.length - 1) return null;
  }
  return { path: `/${parts.join("/")}`, kind: entry!.kind, entry };
}

export const cwdOf = (ctx: Context) => ctx.cwd ?? "/";

/** Full words for the path being typed: the typed directory part plus each matching name; directories end with a slash. */
export function pathCandidates(ctx: Context, partial: string, dirsOnly = false): string[] {
  const slash = partial.lastIndexOf("/");
  const dirPart = slash >= 0 ? partial.slice(0, slash + 1) : "";
  const namePart = partial.slice(slash + 1).toLowerCase();
  const where = resolvePath(cwdOf(ctx), dirPart || ".");
  const here = children(ctx, segments(where));
  if (!here) return [];
  const names = [...here.filter((e) => !dirsOnly || e.kind === "dir").map((e) => `${dirPart}${e.name}${e.kind === "dir" ? "/" : ""}`)];
  if (where !== "/" && (namePart === "" || namePart.startsWith("."))) names.push(`${dirPart}../`);
  return names.filter((n) => n.slice(dirPart.length).toLowerCase().startsWith(namePart));
}
