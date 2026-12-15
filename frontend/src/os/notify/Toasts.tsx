import { useShell } from "../../apps/context.ts";
import { Button } from "../../ui";
import { dropToast, readNote, useNotifications } from "./store.ts";

/** Brief pop-ups for new device notifications. They are announced politely and never take focus. */
export function Toasts() {
  const { owner, host, prefs } = useShell();
  const { toasts } = useNotifications(owner);
  if (!toasts.length || prefs.focusMode) return null;
  return (
    <div className="os-toasts" role="status" aria-live="polite" aria-label="New notifications">
      {toasts.map((t) => (
        <div key={t.id} className="os-surface os-toast" data-level="3" data-tone={t.level}>
          <div><strong>{t.title}</strong>{t.body && <p>{t.body}</p>}<small>This device</small></div>
          <div className="os-row">
            {(t.path || t.appId) && <Button variant="quiet" onClick={() => { readNote(owner, t.id); dropToast(owner, t.id); if (t.path) host.go(t.path); else host.openApp(t.appId!); }}>Open</Button>}
            <Button variant="quiet" aria-label={`Dismiss "${t.title}"`} onClick={() => dropToast(owner, t.id)}>✕</Button>
          </div>
        </div>
      ))}
    </div>
  );
}
