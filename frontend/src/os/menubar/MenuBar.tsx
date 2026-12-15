import { useSyncExternalStore } from "react";
import { Button, Menu, Popover, type MenuEntry } from "../../ui";
import { Clock } from "./Clock.tsx";
import "./menubar.css";

export type MenuGroup = { label: string; items: MenuEntry[] };

function subscribe(query: MediaQueryList) {
  return (notify: () => void) => {
    query.addEventListener("change", notify);
    return () => query.removeEventListener("change", notify);
  };
}
const narrow = window.matchMedia("(max-width: 900px)");
const subscribeNarrow = subscribe(narrow);
const phone = window.matchMedia("(max-width: 520px)");
const subscribePhone = subscribe(phone);

function useOnline() {
  return useSyncExternalStore(
    (notify) => {
      window.addEventListener("online", notify);
      window.addEventListener("offline", notify);
      return () => { window.removeEventListener("online", notify); window.removeEventListener("offline", notify); };
    },
    () => navigator.onLine,
  );
}

export function MenuBar({ system, groups, appName, status, hour24, onSignIn, workspace, onOverview, onSearch }: { system: MenuGroup; groups: MenuGroup[]; appName: string; status: string; hour24: boolean; onSignIn?: () => void; workspace: string; onOverview: () => void; onSearch: () => void }) {
  const compact = useSyncExternalStore(subscribeNarrow, () => narrow.matches);
  const small = useSyncExternalStore(subscribePhone, () => phone.matches);
  const online = useOnline();
  return (
    <header className="os-menubar">
      <nav className="os-menubar-menus" aria-label="Menu bar">
        <Menu label={small ? "IB" : system.label} items={system.items} variant="quiet" chevron={false} className="os-menubar-system" />
        <strong className="os-menubar-app">{appName}</strong>
        {compact ? (
          <Menu label="Menus" icon="more" iconOnly variant="quiet"
            items={groups.flatMap((group, i) => (i ? [{ type: "separator" as const }, ...group.items] : group.items))} />
        ) : (
          groups.map((group) => <Menu key={group.label} label={group.label} items={group.items} variant="quiet" chevron={false} />)
        )}
      </nav>
      <div className="os-menubar-status">
        <Button variant="quiet" className="os-menubar-workspace" title="Open Mission Control" onClick={onOverview}>{workspace}</Button>
        <span className="os-menubar-session" role="status">{online ? status : "Offline"}</span>
        {onSignIn && <Button variant="quiet" className="os-menubar-signin" onClick={onSignIn}>Sign in</Button>}
        <Button variant="quiet" icon="search" data-icon-only="true" aria-label="Search" title="Search (Ctrl or ⌘ K)" onClick={onSearch} />
        <Popover label="Control Center" icon="settings" iconOnly variant="quiet">
          <div className="os-pad os-stack os-menubar-panel">
            <h2 className="os-heading">Control Center</h2>
            <p className="os-small">Appearance and dock options are in System Settings.</p>
          </div>
        </Popover>
        <Popover label="Notification Center" icon="bell" iconOnly variant="quiet">
          <div className="os-pad os-stack os-menubar-panel">
            <h2 className="os-heading">Notification Center</h2>
            <p className="os-small">Notifications are not available yet.</p>
          </div>
        </Popover>
        <Clock hour24={hour24} />
      </div>
    </header>
  );
}
