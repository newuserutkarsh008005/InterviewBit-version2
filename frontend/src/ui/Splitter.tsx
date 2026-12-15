import { useRef, type KeyboardEvent, type PointerEvent, type RefObject } from "react";

export const clampRatio = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Where a pointer at `pos` falls within a box starting at `start` and `size` long; `fromEnd` measures from the far edge. */
export function ratioAt(pos: number, start: number, size: number, fromEnd: boolean) {
  const raw = size > 0 ? (pos - start) / size : 0;
  return fromEnd ? 1 - raw : raw;
}

/**
 * A draggable, keyboard-operable divider. `value` is the share of the container taken by the pane the
 * divider sizes: the left pane for a vertical bar, the bottom pane (`fromEnd`) for a horizontal one.
 */
export function Splitter({ orientation, value, onChange, min = 0.15, max = 0.75, label, containerRef, fromEnd = false }: {
  orientation: "vertical" | "horizontal"; value: number; onChange: (next: number) => void; min?: number; max?: number; label: string;
  containerRef: RefObject<HTMLElement | null>; fromEnd?: boolean;
}) {
  const dragging = useRef(false);
  const vertical = orientation === "vertical";
  const move = (event: PointerEvent) => {
    const box = containerRef.current?.getBoundingClientRect();
    if (!dragging.current || !box) return;
    onChange(clampRatio(ratioAt(vertical ? event.clientX : event.clientY, vertical ? box.left : box.top, vertical ? box.width : box.height, fromEnd), min, max));
  };
  const key = (event: KeyboardEvent) => {
    // the arrow names the direction the divider moves, so for a far-edge pane it grows the pane by moving toward the middle
    const grow = vertical ? (fromEnd ? "ArrowLeft" : "ArrowRight") : fromEnd ? "ArrowUp" : "ArrowDown";
    const shrink = vertical ? (fromEnd ? "ArrowRight" : "ArrowLeft") : fromEnd ? "ArrowDown" : "ArrowUp";
    const step = event.shiftKey ? 0.1 : 0.03;
    if (event.key === grow) onChange(clampRatio(value + step, min, max));
    else if (event.key === shrink) onChange(clampRatio(value - step, min, max));
    else if (event.key === "Home") onChange(min);
    else if (event.key === "End") onChange(max);
    else return;
    event.preventDefault();
  };
  return (
    <div role="separator" tabIndex={0} aria-label={label} aria-orientation={orientation} aria-valuemin={Math.round(min * 100)} aria-valuemax={Math.round(max * 100)} aria-valuenow={Math.round(value * 100)}
      className="os-splitter" data-orientation={orientation}
      onPointerDown={(event) => { dragging.current = true; event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMove={move} onPointerUp={() => { dragging.current = false; }} onPointerCancel={() => { dragging.current = false; }} onKeyDown={key}
      onDoubleClick={() => onChange(clampRatio(vertical ? 0.4 : 0.3, min, max))} />
  );
}
