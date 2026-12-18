import { useCallback, useState } from "react";
import { LANGUAGES } from "../../apps/languages.ts";

export type EditorLanguage = (typeof LANGUAGES)[number]["value"];
export const isEditorLanguage = (value: unknown): value is EditorLanguage => LANGUAGES.some((l) => l.value === value);

/* How this desktop looks and how its editor behaves, one entry per account. Bump the version if the shape changes. */
export type Theme = "system" | "light" | "dark";
export type EditorPrefs = { fontSize: number; minimap: boolean; wordWrap: boolean; lineNumbers: boolean; tabSize: 2 | 4 | 8; breadcrumbs: boolean; stickyScroll: boolean; language: EditorLanguage };
export type Look = { theme: Theme; wallpaper: string; widget: boolean; diagnostics: boolean; fullscreen: boolean; editor: EditorPrefs; studio: { problem: number; panel: number; input: number; side: number; open: boolean } };

export type LookPatch = Partial<Omit<Look, "editor" | "studio">> & { editor?: Partial<EditorPrefs>; studio?: Partial<Look["studio"]> };
export const EDITOR_DEFAULTS: EditorPrefs = { fontSize: 14, minimap: true, wordWrap: false, lineNumbers: true, tabSize: 4, breadcrumbs: true, stickyScroll: true, language: "python" };
export const LOOK_DEFAULTS: Look = { theme: "dark", wallpaper: "ridgeline", widget: true, diagnostics: false, fullscreen: false, editor: EDITOR_DEFAULTS, studio: { problem: 0.38, panel: 0.3, input: 0.34, side: 0.32, open: true } };
export const FONT = { min: 10, max: 24 };
export const lookKey = (owner: string) => `ibos.look.v1:${owner}`;

const num = (value: unknown, low: number, high: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback;
const flag = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);

/** Keeps only valid values, so stale or edited storage cannot break the desktop. `knownWallpapers` guards against removed scenes. */
export function parseLook(raw: string | null, knownWallpapers: readonly string[], hasCustom = false): Look {
  let data: Record<string, any> = {};
  try { data = Object(JSON.parse(raw ?? "{}")); } catch { /* corrupt: use defaults */ }
  const editor = Object(data.editor);
  const studio = Object(data.studio);
  const wallpaper = typeof data.wallpaper === "string" && (knownWallpapers.includes(data.wallpaper) || (data.wallpaper === "custom" && hasCustom)) ? data.wallpaper : LOOK_DEFAULTS.wallpaper;
  return {
    theme: data.theme === "light" || data.theme === "system" ? data.theme : "dark",
    wallpaper,
    widget: flag(data.widget, LOOK_DEFAULTS.widget),
    diagnostics: flag(data.diagnostics, LOOK_DEFAULTS.diagnostics),
    fullscreen: flag(data.fullscreen, LOOK_DEFAULTS.fullscreen),
    editor: {
      fontSize: Math.round(num(editor.fontSize, FONT.min, FONT.max, EDITOR_DEFAULTS.fontSize)),
      minimap: flag(editor.minimap, EDITOR_DEFAULTS.minimap),
      wordWrap: flag(editor.wordWrap, EDITOR_DEFAULTS.wordWrap),
      lineNumbers: flag(editor.lineNumbers, EDITOR_DEFAULTS.lineNumbers),
      tabSize: editor.tabSize === 2 || editor.tabSize === 8 ? editor.tabSize : 4,
      breadcrumbs: flag(editor.breadcrumbs, EDITOR_DEFAULTS.breadcrumbs),
      stickyScroll: flag(editor.stickyScroll, EDITOR_DEFAULTS.stickyScroll),
      language: isEditorLanguage(editor.language) ? editor.language : EDITOR_DEFAULTS.language,
    },
    studio: { problem: num(studio.problem, 0.2, 0.6, LOOK_DEFAULTS.studio.problem), panel: num(studio.panel, 0.12, 0.7, LOOK_DEFAULTS.studio.panel), input: num(studio.input, 0.15, 0.6, LOOK_DEFAULTS.studio.input), side: num(studio.side, 0.2, 0.6, LOOK_DEFAULTS.studio.side), open: flag(studio.open, LOOK_DEFAULTS.studio.open) },
  };
}

export const resolveTheme = (theme: Theme, systemDark: boolean): "light" | "dark" => (theme === "system" ? (systemDark ? "dark" : "light") : theme);

type Source = { owner: string | null; look: Look; stored: boolean };
function read(owner: string | null, scenes: readonly string[]): Source {
  let raw: string | null = null;
  let custom = false;
  try { if (owner) { raw = localStorage.getItem(lookKey(owner)); custom = localStorage.getItem(`ibos.wallpaper.v1:${owner}`) !== null; } } catch { /* storage blocked */ }
  return { owner, look: parseLook(raw, scenes, custom), stored: raw !== null };
}

/** Look for one account; a null owner (still loading) keeps changes in memory only. */
export function useLook(owner: string | null, scenes: readonly string[]) {
  const [source, setSource] = useState(() => read(owner, scenes));
  if (source.owner !== owner) setSource(read(owner, scenes));
  const update = useCallback((patch: LookPatch) => setSource((current) => {
    const look: Look = { ...current.look, ...patch, editor: { ...current.look.editor, ...patch.editor }, studio: { ...current.look.studio, ...patch.studio } };
    try { if (current.owner) localStorage.setItem(lookKey(current.owner), JSON.stringify(look)); } catch { /* keep in memory */ }
    return { ...current, look, stored: current.stored || current.owner !== null };
  }), []);
  return [source.look, update, source.stored] as const;
}
