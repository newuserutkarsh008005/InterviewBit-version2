import { useCallback, useEffect, useState } from "react";
import { SESSION_ENDED } from "../../api.ts";
import { resolveSession, type Session } from "./session.ts";

export function useSession() {
  const [session, setSession] = useState<Session | { status: "loading" }>({ status: "loading" });
  const reload = useCallback(() => resolveSession().then(setSession), []);
  useEffect(() => {
    void reload();
    const ended = () => setSession({ status: "signedOut" });
    window.addEventListener(SESSION_ENDED, ended);
    return () => window.removeEventListener(SESSION_ENDED, ended);
  }, [reload]);
  return { session, setSession, reload };
}
