export type BootKind = "first" | "returning" | "none";

/** Minimum time on screen in ms. The boot screen also waits for the session to resolve. */
export const BOOT_DURATION: Record<BootKind, number> = { first: 3800, returning: 1400, none: 0 };

/** A refresh or a return from sign-in in the same tab does not boot again. */
export function bootKind({ visited, bootedThisTab, reducedMotion }: { visited: boolean; bootedThisTab: boolean; reducedMotion: boolean }): BootKind {
  if (reducedMotion || bootedThisTab) return "none";
  return visited ? "returning" : "first";
}

/** The start-up log. Each line appears once its share of the boot time has passed. */
export const BOOT_STEPS = [
  "Initializing window manager",
  "Mounting workspaces",
  "Restoring local drafts",
  "Loading wallpapers and themes",
  "Connecting to the service",
  "Desktop ready",
] as const;

/** How many log lines are visible, and how far the bar has filled, `elapsed` ms into a boot of `total` ms. */
export function bootProgress(elapsed: number, total: number, steps = BOOT_STEPS.length) {
  const fraction = total <= 0 ? 1 : Math.min(1, Math.max(0, elapsed / total));
  return { fraction, lines: Math.min(steps, Math.ceil(fraction * steps)) };
}

/** A column of falling bits: where its head is at `time`, given a start offset and speed. */
export function rainHead(rows: number, offset: number, speed: number, time: number) {
  return Math.floor(((time * speed) / 1000 + offset) % (rows + 12)) - 6;
}
