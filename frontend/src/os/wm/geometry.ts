export type Size = { w: number; h: number };
export type Rect = { x: number; y: number; w: number; h: number };
export type Snap = "left" | "right" | "tl" | "tr" | "bl" | "br";
export type Mode = "normal" | "maximized" | Snap;
export type Edge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const MIN: Size = { w: 320, h: 220 };
export const EDGES: Edge[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

/** Fit a floating rectangle entirely inside the desktop. */
export function clampRect(rect: Rect, bounds: Size): Rect {
  const w = clamp(rect.w, Math.min(MIN.w, bounds.w), bounds.w);
  const h = clamp(rect.h, Math.min(MIN.h, bounds.h), bounds.h);
  return { x: clamp(rect.x, 0, bounds.w - w), y: clamp(rect.y, 0, bounds.h - h), w, h };
}

/** Where a window is drawn. Its stored rect is untouched by maximize and snap, so it restores exactly. */
export function displayRect(mode: Mode, rect: Rect, bounds: Size): Rect {
  if (mode === "normal") return clampRect(rect, bounds);
  if (mode === "maximized") return { x: 0, y: 0, ...bounds };
  const w = Math.round(bounds.w / 2);
  const h = Math.round(bounds.h / 2);
  const right = mode === "right" || mode === "tr" || mode === "br";
  const bottom = mode === "bl" || mode === "br";
  const full = mode === "left" || mode === "right";
  return { x: right ? w : 0, y: bottom ? h : 0, w: right ? bounds.w - w : w, h: full ? bounds.h : bottom ? bounds.h - h : h };
}

export function resizeRect(start: Rect, edge: Edge, dx: number, dy: number, bounds: Size): Rect {
  let left = start.x, top = start.y, right = start.x + start.w, bottom = start.y + start.h;
  if (edge.includes("w")) left = clamp(left + dx, 0, right - MIN.w);
  if (edge.includes("e")) right = clamp(right + dx, left + MIN.w, bounds.w);
  if (edge.includes("n")) top = clamp(top + dy, 0, bottom - MIN.h);
  if (edge.includes("s")) bottom = clamp(bottom + dy, top + MIN.h, bounds.h);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** Which snap a drag would produce with the pointer at (px, py): sides for halves, corners for quarters, top to maximize. */
export function snapZone(px: number, py: number, bounds: Size): Mode | null {
  const edge = 16, corner = 96;
  const left = px <= edge, right = px >= bounds.w - edge, top = py <= edge, bottom = py >= bounds.h - edge;
  if (left || right) {
    if (py <= corner) return left ? "tl" : "tr";
    if (py >= bounds.h - corner) return left ? "bl" : "br";
    return left ? "left" : "right";
  }
  if (top || bottom) {
    if (px <= corner) return top ? "tl" : "bl";
    if (px >= bounds.w - corner) return top ? "tr" : "br";
    return top ? "maximized" : null;
  }
  return null;
}

/** Centred, cascading so a new window does not hide the previous one. */
export function defaultRect(slot: number, bounds: Size): Rect {
  const w = Math.min(960, Math.round(bounds.w * 0.78));
  const h = Math.min(640, Math.round(bounds.h * 0.88));
  const step = (slot % 5) * 32 - 48;
  return clampRect({ x: Math.round((bounds.w - w) / 2) + step, y: Math.round((bounds.h - h) / 2) + step, w, h }, bounds);
}
