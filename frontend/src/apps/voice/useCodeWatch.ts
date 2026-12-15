import { useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { DraftOwner } from "../../os/drafts/useDraft.ts";
import * as drafts from "../../os/drafts/store.ts";
import { sendCodeEvent } from "../../services/voice.ts";
import { canReportRun, newWatch, nextEvent, observe, sent, type CodeEventKind } from "./codeEvents.ts";

/** The editor's draft id for one voice interview. One per interview, so another problem's draft can never be mistaken for it. */
export const voiceDraftId = (interviewId: string) => `voice:${interviewId}`;

/**
 * Watches the code in the editor and tells the interviewer: after a pause in typing, after a run, and when the candidate seems stuck.
 * It reads the editor's saved draft, so the editor itself is untouched. A failed report is dropped: the next one carries the newer code.
 */
export function useCodeWatch(interviewId: string, starter: Record<string, string> | undefined, enabled: boolean, limit: number, onReaction: (text: string) => void) {
  const owner = useContext(DraftOwner);
  const key = drafts.draftKey(owner, voiceDraftId(interviewId));
  const draft = useSyncExternalStore(drafts.subscribe, () => drafts.readDraft(key));
  const provided = starter ? Object.keys(starter) : [];
  const language = draft.language || (["python", "javascript"].find((l) => provided.includes(l)) ?? provided[0] ?? "python");
  // The draft holds code only once the candidate has changed it; until then the starter is what the editor shows.
  const touched = draft.codes[language] !== undefined;
  const code = draft.codes[language] ?? starter?.[language] ?? "";

  const watch = useRef(newWatch());
  const inflight = useRef(false);
  const [tooLarge, setTooLarge] = useState(false);
  const react = useRef(onReaction); react.current = onReaction;

  const report = async (kind: CodeEventKind) => {
    if (inflight.current) return;
    inflight.current = true;
    const at = Date.now();
    watch.current = sent(watch.current, kind, at);
    try { const { reaction } = await sendCodeEvent(interviewId, kind, watch.current.language, watch.current.code); if (reaction) react.current(reaction); }
    catch { /* the next event carries the latest code */ }
    finally { inflight.current = false; }
  };

  useEffect(() => {
    if (!enabled || !touched) return;
    watch.current = observe(watch.current, code, language, Date.now(), limit);
    setTooLarge(watch.current.tooLarge);
  }, [enabled, touched, code, language, limit]);

  useEffect(() => {
    if (!enabled) return;
    const tick = setInterval(() => { const kind = nextEvent(watch.current, Date.now()); if (kind) void report(kind); }, 1000);
    return () => clearInterval(tick);
  }, [enabled, interviewId]);

  /** Call after the candidate runs the code, tests it or submits it. */
  const ran = () => { if (enabled && canReportRun(observe(watch.current, code, language, Date.now(), limit))) { watch.current = observe(watch.current, code, language, Date.now(), limit); void report("run"); } };
  return { ran, tooLarge, language, code };
}
