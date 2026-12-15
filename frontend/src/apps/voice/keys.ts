/** True when the key press is going into something the person is typing in, so a shortcut must leave it alone. */
export function isTypingTarget(target: { tagName?: string; isContentEditable?: boolean; closest?: (selector: string) => unknown } | null | undefined): boolean {
  if (!target) return false;
  const tag = (target.tagName ?? "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON" || tag === "A") return true;
  if (target.isContentEditable) return true;
  // The code editor is a div tree, not an input.
  return !!target.closest?.(".monaco-editor, [contenteditable=\"true\"], [role=\"textbox\"], [role=\"dialog\"], [role=\"menu\"]");
}

/** Space, pressed once and not held down or combined with a modifier, starts talking. */
export const isTalkKey = (event: { key: string; repeat?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean }) =>
  event.key === " " && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
