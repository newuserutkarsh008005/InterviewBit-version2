import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import * as store from "./store.ts";

/** Whose drafts editors read and write: a user id, or "guest". */
export const DraftOwner = createContext("guest");

/** The draft for one question or interview question. `id` is undefined until that has loaded. */
export function useDraft(id: string | undefined, label: string, defaultLanguage = "python") {
  const owner = useContext(DraftOwner);
  const key = id ? store.draftKey(owner, id) : undefined;
  const draft = useSyncExternalStore(store.subscribe, () => (key ? store.readDraft(key) : store.EMPTY_DRAFT));
  useEffect(() => { if (id) store.adoptGuestDraft(owner, id); }, [owner, id]);
  const language = draft.language || defaultLanguage;
  return {
    ready: key !== undefined,
    /** Changes with account, question and language. Keying the editor on it keeps undo from crossing between them. */
    buffer: `${key}:${language}`,
    language,
    stdin: draft.stdin,
    /** Languages with a saved draft, and whether that draft differs from what was last submitted. */
    files: Object.keys(draft.codes),
    changedSince: (language: string) => draft.codes[language] !== undefined && draft.codes[language] !== draft.submitted[language],
    /** The draft, or the starter when there is none. Nothing ever writes the starter back. */
    codeFor: (starter: string) => draft.codes[language] ?? starter,
    setCode: (code: string, starter: string) => { if (key) store.setCode(key, label, language, code, starter); },
    setLanguage: (language: string) => { if (key) store.setLanguage(key, label, language); },
    setStdin: (stdin: string) => { if (key) store.setStdin(key, label, stdin); },
    /** Captured at submit time, so typing while the request is in flight still counts as unsubmitted. */
    markSubmitted: (language: string, code: string) => { if (key) store.markSubmitted(key, language, code); },
  };
}

/** Browser-level protection, and whether storage is failing. */
export function useDraftGuard(): boolean {
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => { if (store.wouldLoseWork()) event.preventDefault(); };
    const storage = (event: StorageEvent) => store.onStorage(event.key);
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("storage", storage);
    return () => { window.removeEventListener("beforeunload", beforeUnload); window.removeEventListener("storage", storage); };
  }, []);
  return useSyncExternalStore(store.subscribe, store.wouldLoseWork);
}
