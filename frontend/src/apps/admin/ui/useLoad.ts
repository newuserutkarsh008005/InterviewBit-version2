import { useCallback, useEffect, useRef, useState } from "react";
import { classify, type Failure } from "../../../services/admin.ts";

export type Loaded<T> = { data: T | undefined; failure: Failure | undefined; loading: boolean; reload: () => void };

/**
 * Runs `load` whenever `deps` change and keeps the answer, the failure and the loading flag. A slow earlier answer never replaces a later one.
 * Pass null to do nothing (for a screen waiting on a selection). Nothing is cached, so every visit asks the server.
 */
export function useLoad<T>(load: (() => Promise<T>) | null, deps: ReadonlyArray<unknown>): Loaded<T> {
  const [state, setState] = useState<{ data?: T; failure?: Failure; loading: boolean }>({ loading: load !== null });
  const turn = useRef(0);
  const loader = useRef(load);
  loader.current = load;

  const run = useCallback(() => {
    const fn = loader.current;
    const mine = ++turn.current;
    if (!fn) { setState({ loading: false }); return; }
    setState((s) => ({ data: s.data, loading: true }));
    fn().then(
      (data) => { if (mine === turn.current) setState({ data, loading: false }); },
      (error) => { if (mine === turn.current) setState({ failure: classify(error), loading: false }); },
    );
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { run(); return () => { turn.current++; }; }, [load === null, ...deps]);
  return { data: state.data, failure: state.failure, loading: state.loading, reload: run };
}
