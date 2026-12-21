import { useSyncExternalStore } from "react";
import { Button, Menu, type MenuEntry } from "../../ui";
import { ControlCenter } from "../control/ControlCenter.tsx";
import { NotificationCenter } from "../notify/NotificationCenter.tsx";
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

export function MenuBar({ system, groups, appName, status, hour24, onSignIn, workspace, onOverview, onSearch, focusMode, onExitFocus, oppeFeatured, onOpenOppe }: { focusMode: boolean; onExitFocus: () => void; system: MenuGroup; groups: MenuGroup[]; appName: string; status: string; hour24: boolean; onSignIn?: () => void; workspace: string; onOverview: () => void; onSearch: () => void; oppeFeatured?: boolean; onOpenOppe: () => void }) {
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
            items={groups.map((group): MenuEntry => ({ type: "submenu", label: group.label, items: group.items }))} />
        ) : (
          groups.map((group) => <Menu key={group.label} label={group.label} items={group.items} variant="quiet" chevron={false} />)
        )}
      </nav>
      <div className="os-menubar-status">
        <Button variant="quiet" className="os-menubar-workspace" title="Open Mission Control" onClick={onOverview}>{workspace}</Button>
        <span className="os-menubar-session" role="status">{online ? status : "Offline"}</span>
        {onSignIn && <Button variant="quiet" className="os-menubar-signin" onClick={onSignIn}>Sign in</Button>}
        <Button variant="quiet" icon="search" data-icon-only="true" aria-label="Search" title="Search (Ctrl or ⌘ K)" onClick={onSearch} />
        {focusMode && <Button variant="quiet" className="os-menubar-focus" title="Focus mode is on. Select to turn it off." onClick={onExitFocus}>Focus</Button>}
        <ControlCenter />
        <NotificationCenter />
        <Clock hour24={hour24} />
        {oppeFeatured && <Button variant="quiet" className="os-menubar-oppe" onClick={onOpenOppe}><span className="os-menubar-oppe-label"><span aria-hidden="true">✦</span> Python OPPE</span></Button>}
      </div>
    </header>
  );
}
