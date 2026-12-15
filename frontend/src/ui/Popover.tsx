import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, type ButtonProps } from "./Button";
import { Icon, type IconName } from "./icons";
import { Kbd } from "./controls";
import { besideAnchor, place } from "./position";

type TriggerProps = Pick<ButtonProps, "variant" | "icon" | "className"> & {
  label: string;
  /** Show only the icon; `label` stays as the accessible name. */
  iconOnly?: boolean;
};

function usePopover(onOpen?: (panel: HTMLDivElement) => void, fixedId?: string, onOpenChange?: (open: boolean) => void) {
  const generated = useId();
  const id = fixedId ?? generated;
  const notify = useRef(onOpenChange);
  notify.current = onOpenChange;
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const node = panel.current;
    if (!node) return;
    const onToggle = (event: Event) => {
      const next = (event as ToggleEvent).newState === "open";
      setOpen(next);
      notify.current?.(next);
      if (next && trigger.current) {
        place(node, trigger.current, "below", "start");
        onOpen?.(node);
      }
    };
    node.addEventListener("toggle", onToggle);
    return () => node.removeEventListener("toggle", onToggle);
  }, [onOpen]);

  // A fixed panel would drift from its trigger, so close it when the page moves.
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event.target instanceof Node && panel.current?.contains(event.target)) return;
      panel.current?.hidePopover();
    };
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  return { id, trigger, panel, open };
}

export function Popover({ label, children, variant, icon, iconOnly, className, id: fixedId, badge, accessibleLabel, onOpenChange }: TriggerProps & { children: ReactNode; id?: string; badge?: number; accessibleLabel?: string; onOpenChange?: (open: boolean) => void }) {
  const { id, trigger, panel, open } = usePopover(undefined, fixedId, onOpenChange);
  return (
    <>
      <Button ref={trigger} variant={variant} icon={icon} className={className} popoverTarget={id} aria-haspopup="dialog" aria-expanded={open}
        aria-label={accessibleLabel ?? (iconOnly ? label : undefined)} data-icon-only={iconOnly || undefined}>{iconOnly ? null : label}{badge ? <span className="os-badge" aria-hidden="true">{badge > 99 ? "99+" : badge}</span> : null}</Button>
      <div ref={panel} id={id} popover="auto" role="dialog" aria-label={label} data-level="3" className="os-surface os-popover">{children}</div>
    </>
  );
}

export type MenuEntry =
  | { type?: "item"; label: string; icon?: IconName; shortcut?: string; danger?: boolean; disabled?: boolean; onSelect: () => void }
  | { type: "separator" }
  /** A small label above the items that follow it. Not selectable. */
  | { type: "heading"; label: string }
  /** An item that opens a nested menu. */
  | { type: "submenu"; label: string; icon?: IconName; disabled?: boolean; items: MenuEntry[] };

const ITEMS = "[role=menuitem]:not(:disabled)";
/** The items of this menu only, not those of a submenu that happens to sit inside it in the page. */
const itemsOf = (menu: HTMLElement) => Array.from(menu.querySelectorAll<HTMLElement>(ITEMS)).filter((node) => node.closest("[role=menu]") === menu);

const focusFirst = (node: HTMLElement) => itemsOf(node)[0]?.focus();

const HOVER_OPEN_MS = 120;
const HOVER_CLOSE_MS = 280;

type Sub = Extract<MenuEntry, { type: "submenu" }>;
type Opened = { index: number; how: "hover" | "click" | "key" } | null;

/** One submenu: a trigger item, and its panel in the top layer so the parent's scrolling and clipping cannot cut it off. */
function SubMenu({ item, opened, how, hoverOpen, open, keep, hideSoon, closeNow, close }: {
  item: Sub; opened: boolean; how?: "hover" | "click" | "key"; hoverOpen: () => void; open: (how: "click" | "key") => void; keep: () => void; hideSoon: () => void; closeNow: () => void; close: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = panel.current, anchor = trigger.current;
    if (!node || !anchor) return;
    if (!opened) { if (node.matches(":popover-open")) node.hidePopover(); return; }
    if (!node.matches(":popover-open")) node.showPopover();
    const spot = besideAnchor(anchor.getBoundingClientRect(), node.offsetWidth, node.offsetHeight, window.innerWidth, window.innerHeight);
    node.style.left = `${spot.left}px`; node.style.top = `${spot.top}px`;
    if (how === "key") focusFirst(node);
    // A tap or click anywhere else closes it. It is not light-dismissed, because it must stay open while the pointer crosses to it.
    const outside = (event: PointerEvent) => { if (!node.contains(event.target as Node) && !anchor.contains(event.target as Node)) closeNow(); };
    window.addEventListener("pointerdown", outside, true);
    return () => window.removeEventListener("pointerdown", outside, true);
  }, [opened, how]);

  // When the menu it belongs to closes, it goes too.
  useEffect(() => {
    const parent = panel.current?.closest<HTMLElement>("[role=menu]:not([data-sub])") ?? null;
    if (!parent) return;
    const gone = (event: Event) => { if ((event as ToggleEvent).newState === "closed") closeNow(); };
    parent.addEventListener("toggle", gone);
    return () => parent.removeEventListener("toggle", gone);
  }, []);

  const subKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" || event.key === "ArrowLeft") {
      event.preventDefault(); event.stopPropagation(); closeNow(); trigger.current?.focus();
      return;
    }
    if (event.key === "Tab") return; // the parent menu closes everything
    const nodes = itemsOf(event.currentTarget);
    const index = nodes.indexOf(document.activeElement as HTMLElement);
    const step: Record<string, number> = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: nodes.length - 1 };
    const next = step[event.key];
    if (next === undefined || !nodes.length) return;
    event.preventDefault(); event.stopPropagation();
    nodes[(next + nodes.length) % nodes.length]?.focus();
  };

  const mouse = (event: { pointerType: string }) => event.pointerType === "mouse";
  return (
    <>
      <button ref={trigger} type="button" role="menuitem" tabIndex={-1} className="os-menu-item" data-submenu="true" disabled={item.disabled}
        aria-haspopup="menu" aria-expanded={opened}
        onPointerEnter={(e) => { if (mouse(e) && !item.disabled) hoverOpen(); }} onPointerLeave={(e) => { if (mouse(e)) hideSoon(); }}
        onClick={(e) => { if (opened && how === "click") closeNow(); else open(e.detail === 0 ? "key" : "click"); }}
        onKeyDown={(e) => { if (e.key === "ArrowRight") { e.preventDefault(); e.stopPropagation(); open("key"); } }}>
        {item.icon && <Icon name={item.icon} />}
        {item.label}
      </button>
      <div ref={panel} popover="manual" role="menu" data-sub="true" aria-label={item.label} data-level="3" className="os-surface os-popover"
        onKeyDown={subKeys} onPointerEnter={(e) => { if (mouse(e)) keep(); }} onPointerLeave={(e) => { if (mouse(e)) hideSoon(); }}>
        <MenuItems items={item.items} close={() => { closeNow(); close(); }} />
      </div>
    </>
  );
}

/** Menu items with arrow-key movement. `close` dismisses the menu and restores focus. */
function MenuItems({ items, close }: { items: MenuEntry[]; close: () => void }) {
  const [opened, setOpened] = useState<Opened>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const keep = () => clearTimeout(timer.current);
  const later = (work: () => void, ms: number) => { clearTimeout(timer.current); timer.current = setTimeout(work, ms); };
  useEffect(() => () => clearTimeout(timer.current), []);
  const closeNow = () => { keep(); setOpened(null); };

  return items.map((item, index) => {
    if (item.type === "separator") return <div key={index} role="separator" className="os-menu-separator" />;
    if (item.type === "heading") return <div key={index} role="presentation" className="os-menu-heading">{item.label}</div>;
    if (item.type === "submenu") {
      return <SubMenu key={index} item={item} opened={opened?.index === index} how={opened?.index === index ? opened.how : undefined}
        hoverOpen={() => later(() => setOpened({ index, how: "hover" }), HOVER_OPEN_MS)}
        open={(how) => { keep(); setOpened({ index, how }); }} keep={keep} hideSoon={() => later(() => setOpened(null), HOVER_CLOSE_MS)} closeNow={closeNow} close={close} />;
    }
    return (
      <button key={index} type="button" role="menuitem" tabIndex={-1} className="os-menu-item" disabled={item.disabled} data-danger={item.danger || undefined}
        onPointerEnter={(e) => { if (opened && e.pointerType === "mouse") later(() => setOpened(null), HOVER_CLOSE_MS); }}
        onFocus={() => { if (opened) closeNow(); }}
        onClick={() => { close(); item.onSelect(); }}>
        {item.icon && <Icon name={item.icon} />}
        {item.label}
        {item.shortcut && <Kbd>{item.shortcut}</Kbd>}
      </button>
    );
  });
}

function menuKeys(event: KeyboardEvent<HTMLDivElement>, close: () => void) {
  if (event.key === "Escape" || event.key === "Tab") {
    event.preventDefault();
    close();
    return;
  }
  const nodes = itemsOf(event.currentTarget);
  const index = nodes.indexOf(document.activeElement as HTMLElement);
  const step: Record<string, number> = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: nodes.length - 1 };
  const next = step[event.key];
  if (next === undefined || nodes.length === 0) return;
  event.preventDefault();
  nodes[(next + nodes.length) % nodes.length]?.focus();
}

export function Menu({ label, items, variant, icon, iconOnly, className, chevron = true }: TriggerProps & { items: MenuEntry[]; chevron?: boolean }) {
  const { id, trigger, panel, open } = usePopover(focusFirst);

  const close = () => {
    panel.current?.hidePopover();
    trigger.current?.focus();
  };

  return (
    <>
      <Button ref={trigger} variant={variant} icon={icon} className={className} popoverTarget={id} aria-haspopup="menu" aria-expanded={open}
        aria-label={iconOnly ? label : undefined} data-icon-only={iconOnly || undefined}>
        {iconOnly ? null : label}
        {chevron && !iconOnly && <Icon name="chevronDown" />}
      </Button>
      <div ref={panel} id={id} popover="auto" role="menu" aria-label={label} data-level="3" className="os-surface os-popover" onKeyDown={(event) => menuKeys(event, close)}>
        <MenuItems items={items} close={close} />
      </div>
    </>
  );
}

/** A menu opened at a point, for right-click. Manual popover: auto light-dismiss would close it on the same click. */
export function ContextMenu({ label, items, at, onClose }: { label: string; items: MenuEntry[]; at: { x: number; y: number } | null; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const node = panel.current;
    if (!node || !at) return;
    previous.current = document.activeElement as HTMLElement | null;
    node.showPopover();
    node.style.left = `${Math.max(8, Math.min(at.x, window.innerWidth - node.offsetWidth - 8))}px`;
    node.style.top = `${Math.max(8, Math.min(at.y, window.innerHeight - node.offsetHeight - 8))}px`;
    focusFirst(node);
    const outside = (event: PointerEvent) => { if (!node.contains(event.target as Node)) onClose(); };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
      if (node.matches(":popover-open")) node.hidePopover();
    };
  }, [at, onClose]);

  const close = () => {
    onClose();
    previous.current?.focus();
  };

  return (
    <div ref={panel} popover="manual" role="menu" aria-label={label} data-level="3" className="os-surface os-popover" onKeyDown={(event) => menuKeys(event, close)}>
      <MenuItems items={items} close={close} />
    </div>
  );
}
