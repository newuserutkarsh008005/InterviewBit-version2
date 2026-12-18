import { useEffect } from "react";

/* Full screen on opening the app. Browsers allow it only from a user action, so the request made on load is normally refused and
 * the first click does it instead. Once it has worked it is not repeated, so leaving with Esc is respected. Desktop only. */
let done = false;
const supported = () => typeof document.documentElement.requestFullscreen === "function" && matchMedia("(pointer: fine)").matches;

export function enterFullscreen(): void {
  if (!supported()) return;
  if (document.fullscreenElement) { done = true; return; }
  document.documentElement.requestFullscreen().then(() => { done = true; }, () => { /* refused: needs a click */ });
}

export function exitFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
}

/** `enabled` is the account's setting; pass false until it has loaded. */
export function useFullscreenOnOpen(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || done) return;
    enterFullscreen();
    // Not the capture phase, so the clicked control acts first (a popup or file picker needs the same click).
    window.addEventListener("click", enterFullscreen, { once: true });
    return () => window.removeEventListener("click", enterFullscreen);
  }, [enabled]);
}
