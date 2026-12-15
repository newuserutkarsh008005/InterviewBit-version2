/* Every global shortcut in one table: the key handler matches against it, and the help dialog and palette print it. */
export type Shortcut = { id: string; keys: string[]; label: string; code: string; ctrl: boolean; alt: boolean; shift: boolean };

const mod = (id: string, code: string, label: string, keys: string[], opts: Partial<Pick<Shortcut, "ctrl" | "alt" | "shift">> = {}): Shortcut =>
  ({ id, code, label, keys, ctrl: opts.ctrl ?? true, alt: opts.alt ?? false, shift: opts.shift ?? false });

export const SHORTCUTS: ReadonlyArray<Shortcut> = [
  mod("palette", "KeyK", "Search and run commands", ["Ctrl", "K"]),
  mod("terminal", "Backquote", "Open the terminal", ["Ctrl", "`"]),
  mod("notifications", "KeyN", "Notification Center", ["Ctrl", "Alt", "N"], { alt: true }),
  mod("control", "KeyC", "Control Center", ["Ctrl", "Alt", "C"], { alt: true }),
  mod("focus", "KeyF", "Toggle focus mode", ["Ctrl", "Alt", "F"], { alt: true }),
  mod("shortcuts", "Slash", "Show shortcuts", ["Ctrl", "Alt", "/"], { alt: true }),
  mod("overview", "ArrowUp", "Mission Control", ["Ctrl", "Alt", "↑"], { alt: true }),
];

export type KeyLike = { code: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; getModifierState?: (key: string) => boolean };

/** Ctrl and ⌘ are interchangeable. AltGr (reported as Ctrl+Alt on many keyboards) never matches, since it types characters. */
export function matchShortcut(event: KeyLike): Shortcut | undefined {
  if (event.getModifierState?.("AltGraph")) return undefined;
  const primary = event.ctrlKey || event.metaKey;
  return SHORTCUTS.find((s) => s.code === event.code && s.ctrl === primary && s.alt === event.altKey && s.shift === event.shiftKey);
}

/** Extra shortcuts that are handled elsewhere but belong in the list. */
export const OTHER_SHORTCUTS: ReadonlyArray<{ keys: string[]; label: string }> = [
  { keys: ["Ctrl", "Alt", "← →"], label: "Previous or next workspace" },
  { keys: ["Ctrl", "Alt", "1–9"], label: "Switch to workspace" },
  { keys: ["Ctrl", "Alt", "↓"], label: "Minimize the window" },
  { keys: ["Ctrl", "Alt", "Shift", "1–9"], label: "Open an app" },
  { keys: ["Tab"], label: "Terminal: complete a command" },
  { keys: ["↑", "↓"], label: "Terminal: earlier commands" },
  { keys: ["Ctrl", "L"], label: "Terminal: clear the screen" },
];
