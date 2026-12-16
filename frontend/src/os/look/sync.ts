import { useEffect, useRef, useState } from "react";
import { api, csrfToken } from "../../api.ts";
import type { User } from "../session/session.ts";
import { isEditorLanguage, type Look, type LookPatch } from "./look.ts";

export type SyncState = "off" | "synced" | "unavailable";
type Server = { theme?: string; editorFontSize?: number; language?: string };

/** The part of the look the account API can hold. */
export const toServer = (look: Look) => ({ theme: look.theme, editorFontSize: look.editor.fontSize, language: look.editor.language });

/*
 * This browser's choices are the source of truth and are pushed to the account when they change.
 * The account's values are read only on a browser that has never stored a look, since the server
 * returns defaults for anything unset and would otherwise overwrite real choices.
 */
export function useServerPrefs(user: User | null, look: Look, stored: boolean, update: (patch: LookPatch) => void): SyncState {
  const [state, setState] = useState<SyncState>("off");
  const ready = useRef<string | null>(null);

  useEffect(() => {
    ready.current = null;
    if (!user) return void setState("off");
    let live = true;
    api<Server>("/users/me/preferences").then((server) => {
      if (!live) return;
      if (!stored) {
        update({
          // the server cannot tell "unset" from "system", so only an explicit choice is adopted
          ...(server.theme === "light" || server.theme === "dark" ? { theme: server.theme } : {}),
          editor: { ...(typeof server.editorFontSize === "number" ? { fontSize: server.editorFontSize } : {}), ...(isEditorLanguage(server.language) && server.language !== "python" ? { language: server.language } : {}) },
        });
      }
      ready.current = user.id;
      setState("synced");
    }, () => { if (live) setState("unavailable"); });
    return () => { live = false; };
  }, [user?.id]);

  const body = JSON.stringify(toServer(look));
  const last = useRef(body);
  useEffect(() => {
    if (ready.current !== user?.id || body === last.current) { if (ready.current === user?.id) last.current = body; return; }
    const timer = window.setTimeout(async () => {
      try {
        await api("/users/me/preferences", { method: "PATCH", headers: { "x-csrf-token": await csrfToken() }, body });
        last.current = body;
        setState("synced");
      } catch { setState("unavailable"); }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [body, state]);

  return state;
}
