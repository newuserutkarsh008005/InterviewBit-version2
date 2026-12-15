import type { EventInput } from "./schema.ts";
import { routeTemplate } from "./schema.ts";

export type WatchedWindow = { id: string; appId: string; path: string };

/** Turns changes in the open windows into events: an app opened, a page viewed, an app closed with how long it was open. */
export function createWatcher() {
  const known = new Map<string, { appId: string; path: string; openedAt: number }>();
  return function update(windows: ReadonlyArray<WatchedWindow>, now: number): EventInput[] {
    const out: EventInput[] = [];
    const present = new Set<string>();
    for (const w of windows) {
      present.add(w.id);
      const before = known.get(w.id);
      if (!before) {
        known.set(w.id, { appId: w.appId, path: w.path, openedAt: now });
        out.push({ type: "app_open", app: w.appId }, { type: "page_view", route: routeTemplate(w.path) });
      } else if (before.path !== w.path) {
        before.path = w.path;
        // Moving within an app to a page with the same template (another problem, say) is still a page view.
        out.push({ type: "page_view", route: routeTemplate(w.path) });
      }
    }
    for (const [id, w] of known) if (!present.has(id)) { known.delete(id); out.push({ type: "app_close", app: w.appId, durationMs: Math.max(0, now - w.openedAt) }); }
    return out;
  };
}
