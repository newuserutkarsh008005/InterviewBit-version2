import { cloneElement, useEffect, useId, useRef, type ReactElement } from "react";
import { place } from "./position";

/** Hover (after a short delay) or keyboard focus. The child must be focusable. */
export function Tooltip({ text, side = "above", children, className }: { text: string; side?: "above" | "below" | "left" | "right"; children: ReactElement<{ "aria-describedby"?: string }>; className?: string }) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const timer = useRef<number>(undefined);

  const hide = () => {
    window.clearTimeout(timer.current);
    if (tip.current?.matches(":popover-open")) tip.current.hidePopover();
  };
  const show = (delay: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (!tip.current || !anchor.current || tip.current.matches(":popover-open")) return;
      tip.current.showPopover();
      place(tip.current, anchor.current, side, "center");
    }, delay);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") hide(); };
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", hide, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", hide, true);
      window.clearTimeout(timer.current);
    };
  }, []);

  return (
    <span ref={anchor} className={className} style={{ display: "inline-flex" }}
      onPointerEnter={(event) => { if (event.pointerType === "mouse") show(400); }}
      onPointerLeave={hide} onPointerDown={hide}
      onFocus={(event) => { if (event.target.matches(":focus-visible")) show(0); }}
      onBlur={hide}>
      {cloneElement(children, { "aria-describedby": id })}
      <span ref={tip} id={id} role="tooltip" popover="manual" className="os-tooltip">{text}</span>
    </span>
  );
}
