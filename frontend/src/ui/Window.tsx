import { useId, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { IconButton } from "./Button";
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

export function TitleBar({ title, icon, titleId, maximized, onMinimize, onToggleMaximize, onClose, barProps }: TitleBarProps) {
  return (
    <header {...barProps} className="os-titlebar" onDoubleClick={onToggleMaximize}>
      <h2 className="os-titlebar-title" id={titleId}>
        {icon && <Icon name={icon} />}
        <span>{title}</span>
      </h2>
      <div className="os-titlebar-controls" onDoubleClick={(event) => event.stopPropagation()}>
        {onMinimize && <IconButton icon="minimize" label={`Minimize ${title}`} onClick={onMinimize} />}
        {onToggleMaximize && <IconButton icon={maximized ? "restore" : "maximize"} label={`${maximized ? "Restore" : "Maximize"} ${title}`} onClick={onToggleMaximize} />}
        {onClose && <IconButton icon="close" label={`Close ${title}`} onClick={onClose} />}
      </div>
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
