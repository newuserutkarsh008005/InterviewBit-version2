import { useCallback, useEffect, useRef, useState } from "react";
import { appForPath } from "../desktop/apps.ts";
import { emptyState, reduce, type Action, type State } from "./state.ts";
import { loadLayout, saveLayout } from "./storage.ts";

const appIdFor = (path: string) => appForPath(path)?.id;

/**
 * The single owner of window and workspace state. `owner` is the account the layout belongs to
 * ("guest" when signed out); null keeps it in memory only. `dispatch` returns the new state at once.
 */
export function useWindowManager(owner: string | null) {
  const [snapshot, setSnapshot] = useState<{ owner: string | null; state: State } | null>(null);
  const current = useRef<{ owner: string | null; state: State }>({ owner: null, state: emptyState() });

  useEffect(() => {
    current.current = { owner, state: owner ? loadLayout(owner, appIdFor) : emptyState() };
    setSnapshot(current.current);
  }, [owner]);

  const dispatch = useCallback((action: Action) => {
    const previous = current.current;
    const state = reduce(previous.state, action);
    if (state !== previous.state) {
      current.current = { owner: previous.owner, state };
      setSnapshot(current.current);
      if (previous.owner) saveLayout(previous.owner, state);
    }
    return state;
  }, []);

  /** The latest state, even between renders: commands that act and then read need this. */
  const get = useCallback(() => current.current.state, []);
  return { state: snapshot?.state ?? current.current.state, loaded: snapshot !== null && snapshot.owner === owner, dispatch, get };
}
