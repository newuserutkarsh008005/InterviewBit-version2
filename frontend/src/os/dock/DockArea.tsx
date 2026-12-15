import { useCallback, useEffect, useRef, useState } from "react";
import { ContextMenu, Dock, Kbd, SegmentedControl, Switch, type DockItem, type DockSide, type MenuEntry } from "../../ui";
import { useShell } from "../../apps/context.ts";
import { APPS, visibleApps } from "../desktop/apps.ts";
import { Dialog } from "../desktop/Dialog.tsx";
import { moveItem } from "../../ui/dockMath.ts";
import type { Action, State, Win } from "../wm/state.ts";
import { DOCK_DEFAULTS, MAGNIFICATION_MAX, SIZE, type DockSettings } from "./settings.ts";
import "./dock.css";

const OVERVIEW = "overview";
const SEARCH = "search";
const PHONE_SLOTS = 4;

type Props = {
  settings: DockSettings;
  update: (patch: Partial<DockSettings>) => void;
  /** The side in use, which is always the bottom on phones. */
  side: DockSide;
  state: State;
  focused: Win | undefined;
  mobile: boolean;
  openApp: (id: string) => void;
  act: (action: Action) => void;
  openOverview: () => void;
  openSearch: () => void;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
};

export function DockArea({ settings, update, side, state, focused, mobile, openApp, act, openOverview, openSearch, settingsOpen, setSettingsOpen }: Props) {
  const [menu, setMenu] = useState<{ id: string | null; x: number; y: number } | null>(null);
  const [shown, setShown] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const leaving = useRef<number>(undefined);
  const mousePressed = useRef(false);
  const closeMenu = useCallback(() => setMenu(null), []);

  const reveal = () => { window.clearTimeout(leaving.current); setShown(true); };
  const hideSoon = () => {
    window.clearTimeout(leaving.current);
    leaving.current = window.setTimeout(() => setShown(false), 500);
  };
  useEffect(() => () => window.clearTimeout(leaving.current), []);
  // touch has no hover to leave, so a press elsewhere puts the dock away
  useEffect(() => {
    if (!settings.autoHide || !shown) return;
    const outside = (event: PointerEvent) => { if (!area.current?.contains(event.target as Node)) setShown(false); };
    window.addEventListener("pointerdown", outside, true);
    return () => window.removeEventListener("pointerdown", outside, true);
  }, [settings.autoHide, shown]);

  // pinned apps plus whatever is running; everything else is found through search
  const offered = visibleApps(useShell().user);
  let apps = settings.order.map((id) => APPS.find((app) => app.id === id)!).filter((app) => offered.includes(app) && (settings.pinned.includes(app.id) || state.windows.some((w) => w.appId === app.id)));
  if (mobile && apps.length > PHONE_SLOTS) {
    const front = apps.find((app) => app.id === focused?.appId);
    const first = apps.slice(0, PHONE_SLOTS);
    apps = front && !first.includes(front) ? [...first.slice(0, -1), front] : first;
  }
  const ids = apps.map((app) => app.id);
  /** Puts a new order of the visible icons back into the full list, leaving hidden apps where they were. */
  const reorder = (visible: string[]) => {
    const queue = [...visible];
    update({ order: settings.order.map((id) => (visible.includes(id) ? queue.shift()! : id)) });
  };
  const items: DockItem[] = [
    ...apps.map((app) => {
      const win = state.windows.find((w) => w.appId === app.id);
      return { id: app.id, label: app.label, icon: app.icon, shortcut: mobile || !app.key ? undefined : `Ctrl Alt ⇧ ${app.key}`, running: !!win, minimized: !!win?.minimized, active: !!win && win.id === focused?.id };
    }),
    { id: SEARCH, label: "All apps and search", icon: "search", shortcut: mobile ? undefined : "Ctrl K", fixed: true },
    { id: OVERVIEW, label: "Mission Control", icon: "overview", shortcut: mobile ? undefined : "Ctrl Alt ↑", fixed: true },
  ];

  const general: MenuEntry[] = [
    { label: settings.autoHide ? "Keep dock visible" : "Hide dock automatically", onSelect: () => update({ autoHide: !settings.autoHide }) },
    { label: "Dock settings", icon: "settings", onSelect: () => setSettingsOpen(true) },
  ];

  const entries = (): MenuEntry[] => {
    if (menu?.id === OVERVIEW) return [{ label: "Open Mission Control", icon: "overview", onSelect: openOverview }, { type: "separator" }, ...general];
    const index = ids.indexOf(menu?.id ?? "");
    if (index < 0) return general;
    const app = apps[index]!;
    const win = state.windows.find((w) => w.appId === app.id);
    const shift = (by: number) => reorder(moveItem(ids, index, index + by));
    const pinned = settings.pinned.includes(app.id);
    const vertical = side !== "bottom";
    return [
      { label: win ? `Show ${app.label}` : `Open ${app.label}`, icon: app.icon, onSelect: () => openApp(app.id) },
      { label: "Hide window", icon: "minimize", disabled: !win || win.minimized, onSelect: () => act({ type: "minimize", id: win!.id }) },
      { label: "Close window", icon: "close", disabled: !win, onSelect: () => act({ type: "close", id: win!.id }) },
      { type: "separator" },
      { label: vertical ? "Move up in dock" : "Move left in dock", disabled: index === 0, onSelect: () => shift(-1) },
      { label: vertical ? "Move down in dock" : "Move right in dock", disabled: index === apps.length - 1, onSelect: () => shift(1) },
      { label: pinned ? "Remove from dock" : "Keep in dock", onSelect: () => update({ pinned: pinned ? settings.pinned.filter((id) => id !== app.id) : [...settings.pinned, app.id] }) },
      { type: "separator" },
      ...general,
    ];
  };

  // The menu and dialog sit outside the strip, which ignores the pointer while auto-hidden.
  return (
    <>
    <div ref={area} className="os-desktop-dock" data-side={side} data-autohide={settings.autoHide || undefined} data-shown={shown || menu ? "true" : undefined}
      onPointerEnter={(e) => { if (e.pointerType === "mouse") reveal(); }} onPointerLeave={(e) => { if (e.pointerType === "mouse") hideSoon(); }}>
      {settings.autoHide && <button type="button" className="os-dock-handle" aria-label={shown ? "Hide dock" : "Show dock"} aria-expanded={shown}
        onPointerDown={(e) => { mousePressed.current = e.pointerType === "mouse"; }}
        // hovering already revealed it for a mouse, so a mouse click must not put it straight back
        onClick={(e) => (shown && !(mousePressed.current && e.detail) ? setShown(false) : reveal())} />}
      <Dock items={items} side={side} size={settings.size} magnification={settings.magnification}
        onActivate={(id) => { if (id === OVERVIEW) openOverview(); else if (id === SEARCH) openSearch(); else openApp(id); if (mobile) setShown(false); }}
        onMenu={(id, at) => setMenu({ id, ...at })}
        onReorder={reorder} />
    </div>
      <ContextMenu label="Dock" at={menu} onClose={closeMenu} items={entries()} />
      <Dialog title="Dock settings" open={settingsOpen} onClose={() => setSettingsOpen(false)}
        actions={<div className="os-row">
          <button type="button" className="os-button" data-variant="primary" onClick={() => setSettingsOpen(false)}>Done</button>
          <button type="button" className="os-button" data-variant="quiet" onClick={() => update({ ...DOCK_DEFAULTS, order: APPS.map((app) => app.id) })}>Reset</button>
        </div>}>
        {mobile
          ? <p className="os-small">The dock stays at the bottom on small screens.</p>
          : <SegmentedControl label="Position" value={settings.side} onChange={(next) => update({ side: next })} options={[{ value: "left", label: "Left" }, { value: "bottom", label: "Bottom" }, { value: "right", label: "Right" }]} />}
        <label className="os-slider">Size
          <input type="range" min={SIZE.min} max={SIZE.max} step={2} value={settings.size} onChange={(e) => update({ size: Number(e.target.value) })} />
        </label>
        {!mobile && (
          <label className="os-slider">Magnification
            <input type="range" min={0} max={MAGNIFICATION_MAX} step={0.05} value={settings.magnification} onChange={(e) => update({ magnification: Number(e.target.value) })} />
          </label>
        )}
        <Switch label="Hide automatically" checked={settings.autoHide} onChange={(autoHide) => update({ autoHide })} />
        {!mobile && <p className="os-caption">Right-click the dock for options. <Kbd>Shift</Kbd> <Kbd>F10</Kbd> opens them from the keyboard.</p>}
      </Dialog>
    </>
  );
}
