import { useCallback, useEffect, useRef, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { magnify, moveItem, nearestIndex } from "./dockMath";
import { Icon, type IconName } from "./icons";
import { Tooltip } from "./Tooltip";

export type DockItem = {
  id: string;
  label: string;
  icon: IconName;
  running?: boolean;
  active?: boolean;
  minimized?: boolean;
  shortcut?: string;
  /** Stays at the end and cannot be dragged. */
  fixed?: boolean;
};

export type DockSide = "bottom" | "left" | "right";

type Props = {
  items: DockItem[];
  onActivate: (id: string) => void;
  label?: string;
  side?: DockSide;
  size?: number;
  /** Extra scale under the pointer; 0 turns magnification off. */
  magnification?: number;
  /** Right-click, long press or Shift+F10. `id` is null for the dock itself. */
  onMenu?: (id: string | null, at: { x: number; y: number }) => void;
  onReorder?: (ids: string[]) => void;
};

const LONG_PRESS = 500;

/** Magnification, reordering and state indicators. What is running is decided by the caller. */
export function Dock({ items, onActivate, label = "Applications", side = "bottom", size, magnification = 0.35, onMenu, onReorder }: Props) {
  const nav = useRef<HTMLElement>(null);
  const suppressClick = useRef(false);
  const press = useRef<number>(undefined);
  const hoverFrame = useRef<number>(undefined);
  const hoverPoint = useRef({ x: 0, y: 0 });
  const vertical = side !== "bottom";

  const slots = () => Array.from(nav.current?.querySelectorAll<HTMLElement>(".os-dock-slot") ?? []);
  // offset* ignore transforms, so these are the resting positions even while magnified
  const centres = (nodes: HTMLElement[]) => {
    const box = nav.current!.getBoundingClientRect();
    return nodes.map((node) => (vertical ? box.top + node.offsetTop + node.offsetHeight / 2 : box.left + node.offsetLeft + node.offsetWidth / 2));
  };
  const rest = useCallback(() => {
    for (const node of slots()) node.style.transform = "";
    nav.current?.style.setProperty("--spread", "0px");
  }, []);
  useEffect(rest, [side, size, magnification, items.map((item) => item.id).join()]);
  useEffect(() => () => window.clearTimeout(press.current), []);

  const trackHover = useCallback((event: globalThis.PointerEvent) => {
    if (event.pointerType !== "mouse") return;
    const node = nav.current;
    if (!node || !magnification || matchMedia("(prefers-reduced-motion: reduce)").matches || event.buttons) {
      window.removeEventListener("pointermove", trackHover);
      if (hoverFrame.current !== undefined) window.cancelAnimationFrame(hoverFrame.current);
      rest();
      return;
    }
    const box = node.getBoundingClientRect();
    const itemSize = slots()[0]?.offsetWidth ?? 44;
    const padding = itemSize * magnification + 12;
    const spread = Math.max(24, itemSize * magnification * Math.min(items.length, 12) * 0.3);
    const within = vertical
      ? event.clientY >= box.top - spread && event.clientY <= box.bottom + spread && event.clientX >= box.left - padding && event.clientX <= box.right + padding
      : event.clientX >= box.left - spread && event.clientX <= box.right + spread && event.clientY >= box.top - padding && event.clientY <= box.bottom + padding;
    if (!within) {
      window.removeEventListener("pointermove", trackHover);
      rest();
      return;
    }
    hoverPoint.current = { x: event.clientX, y: event.clientY };
    if (hoverFrame.current !== undefined) return;
    hoverFrame.current = window.requestAnimationFrame(() => {
      hoverFrame.current = undefined;
      const nodes = slots();
      const { scales, shifts, total } = magnify(centres(nodes), vertical ? hoverPoint.current.y : hoverPoint.current.x, itemSize, magnification);
      nodes.forEach((item, index) => { item.style.transform = `translate${vertical ? "Y" : "X"}(${shifts[index]}px) scale(${scales[index]})`; });
      nav.current?.style.setProperty("--spread", `${total}px`);
    });
  }, [centres, items.length, magnification, rest, vertical]);
  useEffect(() => () => { window.removeEventListener("pointermove", trackHover); if (hoverFrame.current !== undefined) window.cancelAnimationFrame(hoverFrame.current); }, [trackHover]);

  const down = (id: string, fixed: boolean | undefined) => (event: PointerEvent<HTMLButtonElement>) => {
    suppressClick.current = false;
    if (event.button !== 0) return;
    const button = event.currentTarget;
    const { clientX, clientY, pointerId } = event;
    const movable = slots().filter((node) => !node.querySelector("[data-fixed]"));
    const from = movable.findIndex((node) => node.contains(button));
    let dragging = false;
    let to = from;
    let resting: number[] = [];

    if (event.pointerType !== "mouse" && onMenu) {
      press.current = window.setTimeout(() => { suppressClick.current = true; onMenu(id, { x: clientX, y: clientY }); end(); }, LONG_PRESS);
    }
    const move = (e: globalThis.PointerEvent) => {
      const delta = vertical ? e.clientY - clientY : e.clientX - clientX;
      if (!dragging) {
        if (Math.hypot(e.clientX - clientX, e.clientY - clientY) < 8) return;
        window.clearTimeout(press.current);
        if (!onReorder || fixed) return;
        dragging = true;
        rest();
        resting = centres(movable);
        button.setPointerCapture(pointerId);
        nav.current!.dataset.dragging = "true";
      }
      to = nearestIndex(resting, resting[from]! + delta);
      const order = moveItem(movable.map((_, i) => i), from, to);
      movable.forEach((node, i) => {
        const offset = i === from ? delta : resting[order.indexOf(i)]! - resting[i]!;
        node.style.transform = `translate${vertical ? "Y" : "X"}(${offset}px)${i === from ? " scale(1.1)" : ""}`;
      });
    };
    const up = (e: globalThis.PointerEvent) => {
      const ids = movable.map((node) => node.querySelector<HTMLElement>("[data-dock-id]")!.dataset.dockId!);
      const moved = dragging && e.type === "pointerup";
      if (dragging) suppressClick.current = true;
      end();
      if (moved && to !== from) onReorder!(moveItem(ids, from, to));
    };
    function end() {
      window.clearTimeout(press.current);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (dragging) { delete nav.current?.dataset.dragging; rest(); }
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const menu = (id: string | null) => (event: MouseEvent<HTMLElement>) => {
    if (!onMenu) return;
    event.preventDefault();
    event.stopPropagation();
    window.clearTimeout(press.current);
    // a long press already opened it; Android also fires contextmenu
    if (suppressClick.current) return;
    if (!event.clientX && !event.clientY) {
      const box = event.currentTarget.getBoundingClientRect();
      return onMenu(id, { x: box.left, y: box.top });
    }
    onMenu(id, { x: event.clientX, y: event.clientY });
  };

  return (
    <nav ref={nav} aria-label={label} className="os-dock" data-side={side} style={size ? ({ "--os-dock-icon": `${size}px` } as CSSProperties) : undefined}
      onPointerEnter={(event) => { if (event.pointerType === "mouse" && magnification && !matchMedia("(prefers-reduced-motion: reduce)").matches) { window.addEventListener("pointermove", trackHover); trackHover(event.nativeEvent); } }} onContextMenu={menu(null)}>
      {items.map((item) => (
        <Tooltip key={item.id} text={item.shortcut ? `${item.label}  ${item.shortcut}` : item.label} side={side === "bottom" ? "above" : side === "left" ? "right" : "left"} className="os-dock-slot">
          <button type="button" className="os-dock-item" data-dock-id={item.id} data-fixed={item.fixed || undefined}
            aria-label={[item.label, item.running && "running", item.minimized && "minimized"].filter(Boolean).join(", ")}
            aria-current={item.active || undefined} data-running={item.running || undefined} data-minimized={item.minimized || undefined}
            onPointerDown={down(item.id, item.fixed)}
            onContextMenu={menu(item.id)}
            onKeyDown={(event) => {
              if (!onMenu || !(event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) return;
              event.preventDefault();
              const box = event.currentTarget.getBoundingClientRect();
              onMenu(item.id, { x: box.left, y: box.top });
            }}
            onClick={(event) => { if (suppressClick.current) { suppressClick.current = false; event.preventDefault(); return; } onActivate(item.id); }}>
            <Icon name={item.icon} />
          </button>
        </Tooltip>
      ))}
    </nav>
  );
}
