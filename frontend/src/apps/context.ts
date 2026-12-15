import { createContext, useContext } from "react";
import type { DockSettings } from "../os/dock/settings.ts";
import type { Look, LookPatch } from "../os/look/look.ts";
import type { SyncState } from "../os/look/sync.ts";
import type { Preferences } from "../os/session/preferences.ts";
import type { Session, User } from "../os/session/session.ts";
import type { State } from "../os/wm/state.ts";
import type { Host } from "../os/commands/host.ts";
import type { NoteInput } from "../os/notify/model.ts";

/** What apps may ask of the desktop around them. */
export type Shell = {
  owner: string;
  session: Session | { status: "loading" };
  user: User | null;
  mobile: boolean;
  prefs: Preferences;
  updatePrefs: (patch: Partial<Preferences>) => void;
  /** The theme in effect, after resolving "system". */
  theme: "light" | "dark";
  look: Look;
  updateLook: (patch: LookPatch) => void;
  /** Whether this account's theme, editor font size and language are being kept on the server. */
  sync: SyncState;
  updateUser: (patch: Partial<User>) => void;
  dock: DockSettings;
  updateDock: (patch: Partial<DockSettings>) => void;
  openDockSettings: () => void;
  windows: State;
  /** The command interface to the desktop, shared by the terminal, the palette and the menus. */
  host: Host;
  /** Adds a notification to this device's list. Returns nothing: the user may have switched that kind off. */
  notify: (input: NoteInput) => void;
  signIn: () => void;
  signOut: () => void;
  /** After the server has already ended this session. */
  sessionEnded: () => void;
};

export const ShellContext = createContext<Shell | null>(null);

export function useShell(): Shell {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error("Apps must be rendered inside the desktop");
  return shell;
}
