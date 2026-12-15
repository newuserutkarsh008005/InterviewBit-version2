import { useState } from "react";
import {
  Button, Dock, EmptyState, Icon, IconButton, Kbd, Loading, Menu, Popover, SegmentedControl, Skeleton,
  Surface, Switch, TextField, Tooltip, Wallpaper, WindowFrame, iconNames, type DockItem,
} from "..";

/* Development-only component reference. Shows primitives, never product data. */

const swatches = [
  ["Background", "--os-bg", "#07090B"],
  ["Secondary", "--os-bg-2", "#11151A"],
  ["Smoked glass", "rgb(23 28 34)", "#171C22"],
  ["Silver", "--os-silver", "#C9D1D9"],
  ["Icy cyan", "--os-ice", "#8FDCEB"],
] as const;

const apps: DockItem[] = [
  { id: "workspace", label: "Workspace", icon: "workspace" },
  { id: "problems", label: "Problem Explorer", icon: "problems" },
  { id: "code", label: "Code Studio", icon: "code" },
  { id: "terminal", label: "Terminal", icon: "terminal" },
  { id: "graph", label: "Knowledge Graph", icon: "graph" },
  { id: "analytics", label: "Analytics", icon: "analytics" },
  { id: "settings", label: "System Settings", icon: "settings" },
];

export default function DesignPreview() {
  const [glass, setGlass] = useState<"glass" | "solid">("glass");
  const [scenery, setScenery] = useState<"ridgeline" | "plain">("ridgeline");
  const [maximized, setMaximized] = useState(false);
  const [open, setOpen] = useState(true);
  const [wrap, setWrap] = useState(true);
  const [active, setActive] = useState("code");
  const [running, setRunning] = useState<string[]>(["code"]);
  const [selected, setSelected] = useState("Code Studio");
  const [last, setLast] = useState("Nothing selected yet");

  return (
    <div className="os os-desktop" data-glass={glass}>
      <Wallpaper scene={scenery} />
      <div className="os-desktop-scroll">
        <div style={{ maxWidth: "70rem", margin: "0 auto", padding: "var(--os-space-6) var(--os-gutter)", display: "grid", gap: "var(--os-space-5)", gridTemplateColumns: "minmax(0, 1fr)" }}>
          <div className="os-row" style={{ justifyContent: "space-between", gap: "var(--os-space-4)" }}>
            <div>
              <h1 className="os-title-1">Obsidian Glass</h1>
              <p className="os-body">The InterviewBit OS design foundation.</p>
            </div>
            <div className="os-row">
              <SegmentedControl label="Surface style" value={glass} onChange={setGlass} options={[{ value: "glass", label: "Glass" }, { value: "solid", label: "Solid" }]} />
              <SegmentedControl label="Wallpaper" value={scenery} onChange={setScenery} options={[{ value: "ridgeline", label: "Ridgeline" }, { value: "plain", label: "Plain" }]} />
            </div>
          </div>

          {open ? (
            <div style={maximized ? { position: "fixed", inset: "var(--os-space-3)", zIndex: "var(--os-z-overlay)", display: "grid" } : undefined}>
              <WindowFrame title="Controls" icon="settings" maximized={maximized} onToggleMaximize={() => setMaximized(!maximized)} onClose={() => { setOpen(false); setMaximized(false); }}>
                <div className="os-pad os-grid">
                  <div className="os-stack">
                    <h3 className="os-heading">Buttons</h3>
                    <div className="os-row">
                      <Button variant="primary">Run code</Button>
                      <Button>Save draft</Button>
                      <Button variant="quiet">Cancel</Button>
                      <Button variant="danger">Discard</Button>
                      <Button disabled>Submit</Button>
                      <Tooltip text="Search"><IconButton icon="search" label="Search" /></Tooltip>
                    </div>
                    <h3 className="os-heading">Menus and popovers</h3>
                    <div className="os-row">
                      <Menu label="Actions" items={[
                        { label: "Open", icon: "code", shortcut: "↵", onSelect: () => setLast("Open selected") },
                        { label: "Search", icon: "search", onSelect: () => setLast("Search selected") },
                        { label: "Unavailable action", icon: "bell", disabled: true, onSelect: () => {} },
                        { type: "separator" },
                        { label: "Close", icon: "close", danger: true, onSelect: () => setLast("Close selected") },
                      ]} />
                      <Popover label="Shortcuts" variant="quiet">
                        <div className="os-pad os-stack">
                          <p className="os-small"><Kbd>Esc</Kbd> closes menus and popovers</p>
                          <p className="os-small"><Kbd>↑</Kbd> <Kbd>↓</Kbd> move through a menu</p>
                        </div>
                      </Popover>
                    </div>
                    <p className="os-caption" aria-live="polite">{last}</p>
                  </div>
                  <div className="os-stack">
                    <TextField label="Search problems" icon="search" placeholder="Title or topic" />
                    <TextField label="Invalid field" defaultValue="two sum" invalid note="Use lowercase letters and hyphens." />
                    <Switch label="Wrap long lines" checked={wrap} onChange={setWrap} />
                  </div>
                </div>
              </WindowFrame>
            </div>
          ) : (
            <Button onClick={() => setOpen(true)} style={{ justifySelf: "start" }}>Reopen window</Button>
          )}

          <div className="os-grid">
            <Surface padded className="os-stack">
              <h2 className="os-heading">Selection</h2>
              <ul className="os-list">
                {(["workspace", "code", "terminal"] as const).map((icon) => {
                  const name = apps.find((a) => a.id === icon)!.label;
                  return (
                    <li key={icon}>
                      <button type="button" className="os-option" aria-pressed={selected === name} onClick={() => setSelected(name)}>
                        <Icon name={icon} />{name}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Surface>
            <Surface padded className="os-stack">
              <h2 className="os-heading">Loading</h2>
              <Skeleton lines={4} />
              <Loading label="Loading problems" />
            </Surface>
            <Surface>
              <EmptyState title="No snippets yet" description="Save a block of code to find it here." icon="snippet" action={<Button>New snippet</Button>} />
            </Surface>
            <Surface>
              <EmptyState tone="error" icon="alert" title="Problems didn't load" description="Check your connection, then try again." action={<Button>Try again</Button>} />
            </Surface>
          </div>

          <div className="os-grid">
            <Surface padded className="os-stack">
              <h2 className="os-heading">Type</h2>
              <p className="os-title-2">Geist for the interface</p>
              <p className="os-title-3">Section title</p>
              <p className="os-body">Body text stays under 68 characters a line, so problem statements remain comfortable to read.</p>
              <p className="os-small">Secondary text</p>
              <p className="os-mono">const ids = [0, 1]; // Geist Mono</p>
            </Surface>
            <Surface padded className="os-stack">
              <h2 className="os-heading">Color</h2>
              {swatches.map(([name, token, hex]) => (
                <div className="os-row" key={name}>
                  <span aria-hidden="true" style={{ width: 28, height: 28, borderRadius: "var(--os-radius-xs)", border: "1px solid var(--os-line-strong)", background: token.startsWith("--") ? `var(${token})` : token }} />
                  <span>{name}</span><span className="os-mono os-small">{hex}</span>
                </div>
              ))}
            </Surface>
            <Surface padded className="os-stack">
              <h2 className="os-heading">Icons</h2>
              <div className="os-row" style={{ gap: "var(--os-space-4)" }}>
                {iconNames.map((name) => <Icon key={name} name={name} label={name} />)}
              </div>
            </Surface>
          </div>

        </div>
      </div>

      <div className="os-desktop-dock">
        <Dock
          items={apps.map((a) => ({ ...a, active: a.id === active, running: running.includes(a.id) }))}
          onActivate={(id) => { setActive(id); setRunning((r) => (r.includes(id) ? r : [...r, id])); }}
        />
      </div>
    </div>
  );
}
