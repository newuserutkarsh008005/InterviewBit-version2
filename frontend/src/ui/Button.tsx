import type { ButtonHTMLAttributes, Ref } from "react";
import { cx } from "./cx";
import { Icon, type IconName } from "./icons";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary" | "quiet" | "danger";
  icon?: IconName;
  ref?: Ref<HTMLButtonElement>;
};

export function Button({ variant = "default", icon, className, children, type = "button", ...rest }: ButtonProps) {
  return (
    <button type={type} data-variant={variant} className={cx("os-button", className)} {...rest}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

export function IconButton({ icon, label, variant = "quiet", className, type = "button", ...rest }: Omit<ButtonProps, "icon" | "children"> & { icon: IconName; label: string }) {
  return (
    <button type={type} aria-label={label} data-variant={variant} data-icon-only="true" className={cx("os-button", className)} {...rest}>
      <Icon name={icon} />
    </button>
  );
}
