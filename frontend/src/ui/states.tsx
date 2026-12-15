import type { ReactNode } from "react";
import { Icon, type IconName } from "./icons";

export function Loading({ label = "Loading" }: { label?: string }) {
  return <div className="os-loading" role="status"><span className="os-spinner" aria-hidden="true" />{label}</div>;
}

export function Skeleton({ lines = 3, label = "Loading" }: { lines?: number; label?: string }) {
  return (
    <div className="os-stack" role="status" style={{ width: "100%" }}>
      <span className="os-sr-only">{label}</span>
      {Array.from({ length: lines }, (_, i) => <span key={i} className="os-skeleton" aria-hidden="true" style={{ width: `${100 - (i % 3) * 18}%` }} />)}
    </div>
  );
}

/** Say what happened and what to do next; `action` is the way out. */
export function EmptyState({ title, description, icon = "inbox", action, tone }: { title: string; description: string; icon?: IconName; action?: ReactNode; tone?: "error" }) {
  return (
    <div className="os-empty" data-tone={tone} role={tone === "error" ? "alert" : undefined}>
      <Icon name={icon} />
      <h3 className="os-heading">{title}</h3>
      <p className="os-small">{description}</p>
      {action}
    </div>
  );
}
