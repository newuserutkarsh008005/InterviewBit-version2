import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { streamVoiceTurn } from "../../services/voice.ts";
import { classifyFailure, MAX_AUTO_RETRIES, newTurnId, retryDelayMs, roomReducer, type Room } from "./conversation.ts";
import { useVoiceEngine } from "./useVoiceEngine.ts";

export type Trouble = { message: string; retry: "auto" | "manual" | "never"; waiting: boolean };

/**
 * One live room: sends answers, retries the same answer with the same id when the network or the provider fails,
 * and speaks each reply. The server owns the stage and the conversation; this only reflects it.
 */
export function useRoom(id: string, initial: Room, options: { speakFirst?: boolean } = {}) {
  const [room, dispatch] = useReducer(roomReducer, initial);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const sending = useRef(false);
  const alive = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const submit = useRef<(text: string) => void>(() => {});
  const voice = useVoiceEngine((text) => submit.current(text), id);
  // Thinking aloud while coding has long pauses, so the answer is not cut off as quickly as in conversation.
  voice.patience.current = room.stage === "CODING" ? 3200 : 1100;

  const deliver = useCallback(async (turn: { clientTurnId: string; text: string }, attempt: number) => {
    if (sending.current) return;
    sending.current = true; setTrouble(null); voice.thinking(true);
    const t0 = performance.now(); // where the wait goes: first sentence from the server, then first sound
    const mark = (what: string) => console.debug(`[voice-lag] ${what} +${Math.round(performance.now() - t0)}ms`);
    // Each sentence is spoken as it arrives, so the interviewer starts talking before the whole reply has been written.
    const speech: { current: ReturnType<typeof voice.speakStream> } = { current: null };
    let heard = false;
    try {
      const reply = await streamVoiceTurn(id, turn.clientTurnId, turn.text, (sentence) => {
        if (!alive.current) return;
        if (!heard) { heard = true; mark("first sentence"); voice.thinking(false); speech.current = voice.speakStream(); }
        speech.current?.push(sentence);
      });
      if (!alive.current) return;
      mark("reply complete");
      voice.thinking(false);
      speech.current?.end();
      sending.current = false;
      dispatch({ type: "reply", reply, spoken: !!speech.current });
      return;
    } catch (error) {
      if (!alive.current) return;
      if (heard) voice.silence(); // a half-spoken reply is thrown away; the retry speaks the whole one
      const failure = classifyFailure(error);
      dispatch({ type: "failed" }); voice.thinking(false);
      sending.current = false;
      if (failure.retry === "auto" && attempt < MAX_AUTO_RETRIES) {
        setTrouble({ ...failure, waiting: true });
        timer.current = setTimeout(() => void deliver(turn, attempt + 1), retryDelayMs(attempt));
        return;
      }
      setTrouble({ ...failure, waiting: false });
    }
    sending.current = false;
  }, [id]);

  const send = useCallback((text: string) => {
    if (!text.trim() || sending.current) return;
    const turn = { clientTurnId: newTurnId(), text: text.trim() };
    dispatch({ type: "send", ...turn });
    void deliver(turn, 0);
  }, [deliver]);
  submit.current = send;

  /** After "try again": the same answer, the same id. */
  const retry = useCallback(() => { clearTimeout(timer.current); sending.current = false; if (room.pending) void deliver(room.pending, 0); }, [deliver, room.pending]);

  useEffect(() => {
    if (!room.unspoken) return;
    voice.speak(room.unspoken); dispatch({ type: "spoken" });
  }, [room.unspoken]);
  useEffect(() => {
    if (options.speakFirst) { const last = initial.turns.at(-1); if (last?.speaker === "AI") voice.speak(last.text); }
  }, []);
  useEffect(() => { alive.current = true; return () => { alive.current = false; clearTimeout(timer.current); }; }, []);

  const addReaction = useCallback((text: string) => dispatch({ type: "reaction", text }), []);

  return { room, voice, trouble, send, retry, addReaction, dismissMove: () => dispatch({ type: "seen-move" }), busy: !!room.pending };
}
