import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, type ButtonProps } from "./Button";
import { Icon, type IconName } from "./icons";
import { Kbd } from "./controls";
import { place } from "./position";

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
  | { type: "separator" };

const focusFirst = (node: HTMLDivElement) => node.querySelector<HTMLElement>("[role=menuitem]:not(:disabled)")?.focus();

/** Menu items with arrow-key movement. `close` dismisses the menu and restores focus. */
function MenuItems({ items, close }: { items: MenuEntry[]; close: () => void }) {
  return items.map((item, index) =>
    item.type === "separator" ? (
      <div key={index} role="separator" className="os-menu-separator" />
    ) : (
      <button key={index} type="button" role="menuitem" tabIndex={-1} className="os-menu-item" disabled={item.disabled} data-danger={item.danger || undefined}
        onClick={() => { close(); item.onSelect(); }}>
        {item.icon && <Icon name={item.icon} />}
        {item.label}
        {item.shortcut && <Kbd>{item.shortcut}</Kbd>}
      </button>
    ),
  );
}

function menuKeys(event: KeyboardEvent<HTMLDivElement>, close: () => void) {
  if (event.key === "Escape" || event.key === "Tab") {
    event.preventDefault();
    close();
    return;
  }
  const nodes = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)"));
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
