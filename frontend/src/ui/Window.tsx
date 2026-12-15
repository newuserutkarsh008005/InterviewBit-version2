import { useId, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { Icon, type IconName } from "./icons";
import { Surface } from "./Surface";
import { cx } from "./cx";

export type TitleBarProps = {
  title: string;
  icon?: IconName;
  titleId?: string;
  maximized?: boolean;
  /* A control renders only when its handler exists, so there are never dead buttons. */
  onMinimize?: () => void;
  onToggleMaximize?: () => void;
  onClose?: () => void;
  barProps?: HTMLAttributes<HTMLElement>;
};

const GLYPH = {
  close: <path d="M2.5 2.5l5 5M7.5 2.5l-5 5" />,
  minimize: <path d="M2 5h6" />,
  expand: <path className="os-light-fill" d="M2 8V3.5L6.5 8zM8 2v4.5L3.5 2z" />,
  restore: <path className="os-light-fill" d="M2 6.5h4.5V2zM8 3.5H3.5V8z" />,
};

function Light({ kind, label, onClick, glyph }: { kind: "close" | "minimize" | "zoom"; label: string; onClick?: () => void; glyph: keyof typeof GLYPH }) {
  // without a handler (a phone's windows are always full screen) the light stays as a quiet, inert dot so the bar keeps its shape
  if (!onClick) return <span className="os-light" data-kind={kind} data-off="true" aria-hidden="true" />;
  return (
    <button type="button" className="os-light" data-kind={kind} aria-label={label} title={label} onClick={onClick}>
      <svg viewBox="0 0 10 10" aria-hidden="true" focusable="false">{GLYPH[glyph]}</svg>
    </button>
  );
}

/** Traffic lights at the top left: red closes, yellow minimizes, green maximizes or restores. */
export function TitleBar({ title, icon, titleId, maximized, onMinimize, onToggleMaximize, onClose, barProps }: TitleBarProps) {
  return (
    <header {...barProps} className="os-titlebar" onDoubleClick={onToggleMaximize}>
      <div className="os-lights" role="group" aria-label={`${title} window controls`} onDoubleClick={(event) => event.stopPropagation()}>
        <Light kind="close" label={`Close ${title}`} onClick={onClose} glyph="close" />
        <Light kind="minimize" label={`Minimize ${title}`} onClick={onMinimize} glyph="minimize" />
        <Light kind="zoom" label={`${maximized ? "Restore" : "Maximize"} ${title}`} onClick={onToggleMaximize} glyph={maximized ? "restore" : "expand"} />
      </div>
      <h2 className="os-titlebar-title" id={titleId}>
        {icon && <Icon name={icon} />}
        <span>{title}</span>
      </h2>
    </header>
  );
}

type FrameProps = TitleBarProps & Omit<HTMLAttributes<HTMLDivElement>, "title"> & { inactive?: boolean; chrome?: ReactNode; ref?: Ref<HTMLDivElement> };

/** Presentation only; position, stacking and gestures belong to the window manager in os/wm. */
export function WindowFrame({ children, chrome, inactive, className, title, icon, maximized, onMinimize, onToggleMaximize, onClose, barProps, ...rest }: FrameProps) {
  const titleId = useId();
  return (
    <Surface level={2} role="region" aria-labelledby={titleId} data-inactive={inactive || undefined} className={cx("os-window", className)} {...rest}>
      <TitleBar title={title} icon={icon} titleId={titleId} maximized={maximized} onMinimize={onMinimize} onToggleMaximize={onToggleMaximize} onClose={onClose} barProps={barProps} />
      <div className="os-window-body">{children}</div>
      {chrome}
    </Surface>
  );
}
