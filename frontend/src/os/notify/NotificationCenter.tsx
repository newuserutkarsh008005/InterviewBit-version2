import { useEffect, useMemo, useState } from "react";
import { useShell } from "../../apps/context.ts";
import { useResource } from "../../apps/data.ts";
import { deleteServerNote, getServerInbox, readAllServerNotes, readServerNote } from "../../services/notifications.ts";
import { Button, EmptyState, Popover, SegmentedControl, Switch } from "../../ui";
import { ago, CATEGORIES, serverTarget, type LocalNote, type ServerNote } from "./model.ts";
import { clearNotes, dismissNote, readAllNotes, readNote, setNotifyPrefs, useNotifications } from "./store.ts";
import "./notify.css";

export const NOTIFICATIONS_ID = "os-notifications";
type Filter = "all" | "unread" | "account" | "device";
type Row = { key: string; origin: "device" | "account"; title: string; body: string; at: number; read: boolean; level: string; open: (() => void) | null; markRead: () => void; remove: () => void };

export function NotificationCenter() {
  const { owner, user, host } = useShell();
  const local = useNotifications(owner);
  const wantsAccount = !!user && local.prefs.account;
  const server = useResource(wantsAccount ? "notifications:server" : null, getServerInbox, 30_000);
  const [filter, setFilter] = useState<Filter>("all");
  const [confirmClear, setConfirmClear] = useState(false);
  const [problem, setProblem] = useState("");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(t); }, []);

  const unreadLocal = local.notes.filter((n) => !n.read).length;
  const unreadServer = wantsAccount ? (server.data?.unread ?? 0) : 0;
  const unreadTotal = unreadLocal + unreadServer;

  const accountAction = async (work: () => Promise<unknown>) => {
    setProblem("");
    try { await work(); server.reload(); } catch (e) { setProblem((e as Error).message); }
  };

  const rows: Row[] = useMemo(() => {
    const device = local.notes.map((n: LocalNote): Row => ({
      key: `d:${n.id}`, origin: "device", title: n.title, body: n.body, at: n.at, read: n.read, level: n.level,
      open: n.path ? () => { readNote(owner, n.id); host.go(n.path!); } : n.appId ? () => { readNote(owner, n.id); host.openApp(n.appId!); } : null,
      markRead: () => readNote(owner, n.id), remove: () => dismissNote(owner, n.id),
    }));
    const account = wantsAccount ? (server.data?.items ?? []).map((n: ServerNote): Row => {
      const target = serverTarget(n);
      return {
        key: `a:${n.id}`, origin: "account", title: n.title, body: n.body, at: Date.parse(n.createdAt) || 0, read: n.read, level: "info",
        open: target ? () => { if (!n.read) void accountAction(() => readServerNote(n.id)); host.go(target.path); } : null,
        markRead: () => void accountAction(() => readServerNote(n.id)), remove: () => void accountAction(() => deleteServerNote(n.id)),
      };
    }) : [];
    return [...device, ...account].sort((a, b) => b.at - a.at);
  }, [local.notes, server.data, wantsAccount, owner, host]);

  const shown = rows.filter((r) => filter === "all" || (filter === "unread" ? !r.read : r.origin === filter));
  const markAll = () => { readAllNotes(owner); if (wantsAccount && unreadServer) void accountAction(readAllServerNotes); };
  const accountNote = !user ? "Sign in to see notifications stored on your account."
    : !local.prefs.account ? "Account notifications are switched off in the preferences below."
    : server.error && !server.data ? `Account notifications could not be loaded: ${server.error}` : "";

  return (
    <Popover id={NOTIFICATIONS_ID} label="Notification Center" accessibleLabel={unreadTotal ? `Notification Center, ${unreadTotal} unread` : "Notification Center"} icon="bell" iconOnly variant="quiet" badge={unreadTotal}
      onOpenChange={(open) => { if (open) { setNow(Date.now()); if (wantsAccount) server.reload(); } else setConfirmClear(false); }}>
      <div className="os-pad os-stack os-menubar-panel nc">
        <header className="nc-head">
          <h2 className="os-heading">Notifications</h2>
          <Button variant="quiet" disabled={!unreadTotal} onClick={markAll}>Mark all read</Button>
        </header>
        <SegmentedControl<Filter> label="Show" value={filter} onChange={setFilter}
          options={[{ value: "all", label: "All" }, { value: "unread", label: `Unread${unreadTotal ? ` ${unreadTotal}` : ""}` }, { value: "account", label: "Account" }, { value: "device", label: "This device" }]} />
        {accountNote && filter !== "device" && <p className="os-small nc-note" role="status">{accountNote}{server.error && wantsAccount && !server.data && <> <Button variant="quiet" onClick={server.reload}>Try again</Button></>}</p>}
        {problem && <p className="os-small nc-note" role="alert">{problem}</p>}
        {shown.length === 0 ? (
          <EmptyState icon="bell" title={filter === "unread" ? "Nothing unread" : "No notifications"} description={filter === "account" ? "Account notifications appear here when the server sends them." : "Things that happen in your apps will appear here."} />
        ) : (
          <ul className="nc-list" aria-label="Notifications">
            {shown.map((r) => (
              <li key={r.key} data-unread={!r.read || undefined} data-origin={r.origin} data-level={r.level}>
                <span className="nc-dot" aria-hidden="true" />
                <div className="nc-main">
                  <strong>{r.open ? <button type="button" className="nc-open" onClick={r.open}>{r.title}</button> : r.title}{!r.read && <span className="os-sr-only"> (unread)</span>}</strong>
                  {r.body && <p>{r.body}</p>}
                  <small><span className="nc-origin">{r.origin === "device" ? "This device" : "Account"}</span> · {ago(r.at, now)}</small>
                </div>
                <div className="nc-actions">
                  {!r.read && <Button variant="quiet" onClick={r.markRead} aria-label={`Mark "${r.title}" read`}>Read</Button>}
                  <Button variant="quiet" onClick={r.remove} aria-label={`Dismiss "${r.title}"`}>Dismiss</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <details className="nc-prefs">
          <summary>Preferences</summary>
          <div className="os-stack">
            <Switch label="Show account notifications" checked={local.prefs.account} onChange={(account) => setNotifyPrefs(owner, { account })} />
            <Switch label="Show pop-ups for new notifications" checked={local.prefs.toasts} onChange={(toasts) => setNotifyPrefs(owner, { toasts })} />
            <Switch label="Quiet: no pop-ups, still listed" checked={local.prefs.quiet} onChange={(quiet) => setNotifyPrefs(owner, { quiet })} />
            <p className="os-small">Keep these kinds of notification on this device:</p>
            {CATEGORIES.map((c) => <Switch key={c.id} label={`${c.label}: ${c.about}`} checked={local.prefs.categories[c.id]} onChange={(on) => setNotifyPrefs(owner, { categories: { [c.id]: on } })} />)}
            {confirmClear
              ? <p className="os-row"><Button variant="danger" onClick={() => { clearNotes(owner); setConfirmClear(false); }}>Delete {local.notes.length} from this device</Button><Button variant="quiet" onClick={() => setConfirmClear(false)}>Keep them</Button></p>
              : <Button disabled={!local.notes.length} onClick={() => setConfirmClear(true)}>Clear this device's notifications…</Button>}
          </div>
        </details>
        <p className="os-small nc-foot">“This device” notifications are made by the apps here and kept only in this browser. “Account” ones are stored by the server.</p>
      </div>
    </Popover>
  );
}
