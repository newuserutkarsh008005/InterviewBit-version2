import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { WindowFrame } from "../../ui";
import type { IconName } from "../../ui/icons";
import { displayRect, EDGES, resizeRect, snapZone, type Edge, type Mode, type Rect, type Size } from "./geometry.ts";
import type { Action, Win } from "./state.ts";
import { genieFrames, GENIE_MS } from "./genie.ts";
import "./wm.css";

type Props = {
  win: Win;
  title: string;
  icon: IconName;
  bounds: Size;
  focused: boolean;
  /** On another workspace. It stays mounted so its contents keep their state. */
  away: boolean;
  mobile: boolean;
  preview: RefObject<HTMLDivElement | null>;
  act: (action: Action) => void;
  onDismiss: (action: "close" | "minimize") => void;
  children: ReactNode;
};

const place = (node: HTMLElement, rect: Rect) =>
  Object.assign(node.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });

/** Follow a pointer until release. Geometry is written to the DOM directly, so nothing re-renders mid-gesture. */
function gesture(event: PointerEvent<HTMLElement>, onMove: (dx: number, dy: number, e: globalThis.PointerEvent) => void, onEnd: (cancelled: boolean) => void) {
  const handle = event.currentTarget;
  const { clientX, clientY, pointerId } = event;
  handle.setPointerCapture(pointerId);
  const move = (e: globalThis.PointerEvent) => onMove(e.clientX - clientX, e.clientY - clientY, e);
  const end = (e: globalThis.PointerEvent) => {
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", end);
    handle.removeEventListener("pointercancel", end);
    onEnd(e.type === "pointercancel");
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
}

export function ManagedWindow({ win, title, icon, bounds, focused, away, mobile, preview, act, onDismiss, children }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const rect = displayRect(mobile ? "maximized" : win.mode, win.rect, bounds);

  const showPreview = (mode: Mode | null) => {
    const node = preview.current;
    if (!node) return;
    node.hidden = !mode;
    if (mode) place(node, displayRect(mode, win.rect, bounds));
  };

  const startDrag = (event: PointerEvent<HTMLElement>) => {
    const node = frame.current;
    if (mobile || !node || event.button !== 0 || (event.target as Element).closest("button")) return;
    const origin = node.parentElement!.getBoundingClientRect();
    const grabX = event.clientX - origin.left;
    let from = rect;
    let live: Rect | null = null;
    let zone: Mode | null = null;
    gesture(event, (dx, dy, e) => {
      if (!live) {
        if (Math.hypot(dx, dy) < 5) return;
        node.dataset.dragging = "true";
        if (win.mode !== "normal") {
          // pull a maximized or snapped window back to its own size, keeping it under the pointer
          const floating = displayRect("normal", win.rect, bounds);
          from = { ...floating, x: grabX - floating.w * ((grabX - rect.x) / rect.w), y: rect.y };
        }
      }
      live = displayRect("normal", { ...from, x: from.x + dx, y: from.y + dy }, bounds);
      place(node, live);
      zone = snapZone(e.clientX - origin.left, e.clientY - origin.top, bounds);
      showPreview(zone);
    }, (cancelled) => {
      delete node.dataset.dragging;
      showPreview(null);
      if (!live) return;
      if (cancelled) return void place(node, rect);
      // write the final geometry too: React skips the update if it matches what it last rendered
      place(node, zone ? displayRect(zone, win.rect, bounds) : live);
      // snapping keeps the pre-drag rect as the size to restore to
      act(zone ? { type: "setMode", id: win.id, mode: zone } : { type: "setRect", id: win.id, rect: live });
    });
  };

  const startResize = (edge: Edge) => (event: PointerEvent<HTMLElement>) => {
    const node = frame.current;
    if (!node || event.button !== 0) return;
    event.preventDefault();
    let live: Rect | null = null;
    node.dataset.dragging = "true";
    gesture(event, (dx, dy) => { live = resizeRect(rect, edge, dx, dy, bounds); place(node, live); }, (cancelled) => {
      delete node.dataset.dragging;
      if (!live) return;
      if (cancelled) return void place(node, rect);
      act({ type: "setRect", id: win.id, rect: live });
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (mobile || event.target !== event.currentTarget || event.ctrlKey || event.altKey || event.metaKey) return;
    const step: Record<string, [number, number]> = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] };
    const by = step[event.key];
    if (event.key === "Enter") act({ type: "toggleMaximize", id: win.id });
    else if (by) {
      const next = event.shiftKey ? resizeRect(rect, "se", by[0], by[1], bounds) : displayRect("normal", { ...rect, x: rect.x + by[0], y: rect.y + by[1] }, bounds);
      act({ type: "setRect", id: win.id, rect: next });
    } else return;
    event.preventDefault();
  };

  // The window collapses into its Dock icon like the macOS genie, and comes back out of it the same way.
  const wasMinimized = useRef(win.minimized);
  useLayoutEffect(() => {
    const node = frame.current;
    const before = wasMinimized.current;
    wasMinimized.current = win.minimized;
    if (!node || before === win.minimized || away || typeof node.animate !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const stage = node.parentElement!.getBoundingClientRect();
    const icon = document.querySelector<HTMLElement>(`[data-dock-id="${win.appId}"]`)?.getBoundingClientRect();
    const x = (icon ? icon.left + icon.width / 2 : stage.left + stage.width / 2) - stage.left - node.offsetLeft;
    const y = (icon ? icon.top + icon.height / 2 : stage.bottom) - stage.top - node.offsetTop;
    const frames = genieFrames(node.offsetWidth, node.offsetHeight, x, y);
    const run = node.animate(frames, { duration: GENIE_MS, direction: win.minimized ? "normal" : "reverse", easing: "linear", fill: "both" });
    // once it ends the stylesheet holds the final look; leaving the animation holding it would block drags and resizes
    run.finished.then(() => run.cancel(), () => {});
    return () => run.cancel();
  }, [win.minimized, win.appId, away]);

  const hidden = away || win.minimized;
  const take = () => { if (!focused && !hidden) act({ type: "focus", id: win.id }); };

  return (
    <WindowFrame
      ref={frame} title={title} icon={icon} className="os-managed" inactive={!focused}
      data-window={win.id} data-app={win.appId} data-minimized={win.minimized || undefined} data-away={away || undefined} inert={hidden}
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex: win.z }}
      onPointerDownCapture={take} onFocusCapture={take}
      maximized={win.mode === "maximized"}
      onMinimize={() => onDismiss("minimize")}
      onToggleMaximize={mobile ? undefined : () => act({ type: "toggleMaximize", id: win.id })}
      onClose={() => onDismiss("close")}
      barProps={{ tabIndex: 0, onPointerDown: startDrag, onKeyDown, "aria-label": mobile ? `${title} window` : `${title} window. Arrow keys move, Shift and arrows resize, Enter maximizes.` }}
      chrome={!mobile && win.mode !== "maximized" && EDGES.map((edge) => <div key={edge} className="os-resize" data-edge={edge} onPointerDown={startResize(edge)} />)}
    >
      {children}
    </WindowFrame>
  );
}
