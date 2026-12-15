import { useEffect, useRef } from "react";

/**
 * The desktop keeps every window mounted, and marks one that is minimized or on another workspace as `inert`.
 * Attach the returned ref to an element inside the app: `onHidden` runs the moment the window is hidden, so a hidden interview
 * stops speaking and listening. `visible()` says whether the window can take key presses now.
 */
export function useWindowHidden(onHidden: () => void, onShown?: () => void) {
  const ref = useRef<HTMLSpanElement>(null);
  const latest = useRef(onHidden); latest.current = onHidden;
  const shown = useRef(onShown); shown.current = onShown;
  useEffect(() => {
    const win = ref.current?.closest("[data-window]");
    if (!win) return;
    const observer = new MutationObserver(() => { if (win.hasAttribute("inert")) latest.current(); else shown.current?.(); });
    observer.observe(win, { attributes: true, attributeFilter: ["inert"] });
    return () => observer.disconnect();
  }, []);
  const visible = () => { const win = ref.current?.closest("[data-window]"); return !!win && !win.hasAttribute("inert") && (win.contains(document.activeElement) || document.activeElement === document.body); };
  return { ref, visible };
}
