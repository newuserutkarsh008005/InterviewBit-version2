import { useShell } from "../../apps/context.ts";
import { Button, Icon, Popover, SCENES, SegmentedControl, type IconName } from "../../ui";
import { SIZE } from "../dock/settings.ts";
import type { Theme } from "../look/look.ts";
import { setNotifyPrefs, useNotifications } from "../notify/store.ts";
import "./control.css";

export const CONTROL_ID = "os-control-center";

function Tile({ label, on, onChange, icon, note }: { label: string; on: boolean; onChange: (next: boolean) => void; icon: IconName; note?: string }) {
  return (
    <button type="button" className="cc-tile" aria-pressed={on} onClick={() => onChange(!on)}>
      <span className="cc-tile-name">{label}</span>
      <span className="cc-tile-state">{note ?? (on ? "On" : "Off")}</span>
      <span className="cc-icon"><Icon name={icon} /></span>
    </button>
  );
}

/** Quick controls. They change exactly the same settings as System Settings and the terminal, so all three always agree. */
export function ControlCenter() {
  const { owner, prefs, updatePrefs, look, updateLook, dock, updateDock, mobile, host, theme } = useShell();
  const notes = useNotifications(owner);
  const scenes = SCENES;
  const at = scenes.findIndex((s) => s.id === look.wallpaper);
  const step = (by: number) => updateLook({ wallpaper: scenes[(Math.max(0, at) + by + scenes.length) % scenes.length]!.id });
  const scene = scenes[at];
  return (
    <Popover id={CONTROL_ID} label="Control Center" icon="sliders" iconOnly variant="quiet">
      <div className="os-pad os-stack os-menubar-panel cc">
        <h2 className="os-heading">Control Center</h2>
        <SegmentedControl<Theme> label="Theme" value={look.theme} onChange={(t) => updateLook({ theme: t })}
          options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System" }]} />
        <p className="os-small" data-testid="cc-theme-now">In effect: {theme}</p>
        <div className="cc-wallpaper">
          <Button variant="quiet" aria-label="Previous wallpaper" onClick={() => step(-1)}>‹</Button>
          <span role="status" aria-label="Wallpaper">{look.wallpaper === "custom" ? "Your picture" : scene?.label ?? look.wallpaper}</span>
          <Button variant="quiet" aria-label="Next wallpaper" onClick={() => step(1)}>›</Button>
        </div>
        <div className="cc-tiles">
          <Tile label="Focus mode" icon="focus" on={prefs.focusMode} onChange={(focusMode) => updatePrefs({ focusMode })} />
          <Tile label="Diagnostics" icon="monitor" on={look.diagnostics} onChange={(diagnostics) => updateLook({ diagnostics })} />
          <Tile label="Hide dock" icon="overview" on={dock.autoHide} onChange={(autoHide) => updateDock({ autoHide })} note={dock.autoHide ? "Hidden" : prefs.focusMode && !mobile ? "Off (focus hides it)" : "Off"} />
          <Tile label="Glass" icon="maximize" on={prefs.glass === "glass"} onChange={(on) => updatePrefs({ glass: on ? "glass" : "solid" })} note={prefs.glass === "glass" ? "Glass" : "Solid"} />
          <Tile label="Widget" icon="workspace" on={look.widget} onChange={(widget) => updateLook({ widget })} />
          <Tile label="Quiet" icon="bell" on={notes.prefs.quiet} onChange={(quiet) => setNotifyPrefs(owner, { quiet })} note={notes.prefs.quiet ? "No pop-ups" : "Pop-ups on"} />
          <Tile label="24-hour clock" icon="settings" on={prefs.clock24} onChange={(clock24) => updatePrefs({ clock24 })} />
        </div>
        <SegmentedControl<"bottom" | "left" | "right"> label="Dock position" value={mobile ? "bottom" : dock.side} onChange={(side) => updateDock({ side })}
          options={[{ value: "bottom", label: "Bottom" }, { value: "left", label: "Left" }, { value: "right", label: "Right" }]} />
        {mobile && <p className="os-small">The dock stays at the bottom on a phone.</p>}
        <label className="cc-slider">Dock size<input type="range" min={SIZE.min} max={SIZE.max} step={2} value={dock.size} onChange={(e) => updateDock({ size: Number(e.target.value) })} /><output>{dock.size}px</output></label>
        <div className="cc-links">
          <Button onClick={() => host.missionControl()}>Mission Control</Button>
          <Button onClick={() => host.openApp("terminal")}>Terminal</Button>
          <Button onClick={() => host.openSettings()}>All settings</Button>
          <Button onClick={() => host.openShortcuts()}>Shortcuts</Button>
        </div>
      </div>
    </Popover>
  );
}
