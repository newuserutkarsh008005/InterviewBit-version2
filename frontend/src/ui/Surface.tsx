import type { HTMLAttributes, Ref } from "react";
import { cx } from "./cx";

/** Depth: 1 = panel on the desktop, 2 = window, 3 = floating (menus, dialogs). */
export function Surface({ level = 1, padded, className, ref, ...rest }: HTMLAttributes<HTMLDivElement> & { level?: 1 | 2 | 3; padded?: boolean; ref?: Ref<HTMLDivElement> }) {
  return <div ref={ref} data-level={level} className={cx("os-surface", padded && "os-pad", className)} {...rest} />;
}
