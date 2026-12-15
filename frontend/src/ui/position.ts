const GAP = 6;
const EDGE = 8;

/** Place a top-layer element next to its anchor, flipping and clamping to stay on screen. */
export function place(floating: HTMLElement, anchor: HTMLElement, prefer: "below" | "above" | "left" | "right", align: "start" | "center") {
  const a = anchor.getBoundingClientRect();
  // offset sizes ignore the entrance transform
  const width = floating.offsetWidth;
  const height = floating.offsetHeight;
  if (prefer === "left" || prefer === "right") {
    const x = prefer === "right" ? a.right + GAP : a.left - GAP - width;
    floating.style.top = `${Math.max(EDGE, Math.min(a.top + a.height / 2 - height / 2, window.innerHeight - height - EDGE))}px`;
    floating.style.left = `${Math.max(EDGE, Math.min(x, window.innerWidth - width - EDGE))}px`;
    return;
  }
  const fitsBelow = a.bottom + GAP + height <= window.innerHeight - EDGE;
  const fitsAbove = a.top - GAP - height >= EDGE;
  const below = prefer === "below" ? fitsBelow || !fitsAbove : !fitsAbove && fitsBelow;
  const top = below ? a.bottom + GAP : a.top - GAP - height;
  const left = align === "center" ? a.left + a.width / 2 - width / 2 : a.left;
  floating.style.top = `${Math.max(EDGE, Math.min(top, window.innerHeight - height - EDGE))}px`;
  floating.style.left = `${Math.max(EDGE, Math.min(left, window.innerWidth - width - EDGE))}px`;
}

/**
 * Where a submenu goes: beside the item it belongs to, on the right if it fits, otherwise on the left, otherwise pushed inside the
 * screen. Its first item lines up with the trigger, and it never leaves the viewport.
 */
export function besideAnchor(anchor: { left: number; right: number; top: number }, width: number, height: number, viewportWidth: number, viewportHeight: number, gap = 2, edge = EDGE) {
  const right = anchor.right + gap;
  const left = anchor.left - gap - width;
  const x = right + width <= viewportWidth - edge ? right : left >= edge ? left : viewportWidth - width - edge;
  const y = Math.min(anchor.top - 4, viewportHeight - height - edge);
  return { left: Math.max(edge, x), top: Math.max(edge, y) };
}
