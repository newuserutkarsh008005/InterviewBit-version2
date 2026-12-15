import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { createListener, createSpeaker, IDLE, levelFromBytes, nextPhase, smooth, type Heard, type ListenError, type Listener, type Speaker } from "./engine.ts";
import { detectSpeech } from "./setup.ts";

/**
 * Speaking and listening for one interview room. `onSaid` receives what the candidate said, once, when they let go of the talk button.
 * Leaving the room (or unmounting) stops speech, listening and the microphone.
 */
export function useVoiceEngine(onSaid: (text: string) => void) {
  const support = detectSpeech(globalThis as never);
  const [state, dispatch] = useReducer(nextPhase, IDLE);
  const [heard, setHeard] = useState<Heard>({ final: "", interim: "" });
  const [level, setLevel] = useState(0);
  const [muted, setMutedState] = useState(false);
  const [problem, setProblem] = useState<ListenError | null>(null);
  const speaker = useRef<Speaker | null>(null);
  const listener = useRef<Listener | null>(null);
  const meter = useRef<{ stop: () => void } | null>(null);
  const holding = useRef(false); // the talk button is down
  const said = useRef(onSaid);
  said.current = onSaid;

  const stopMeter = useCallback(() => { meter.current?.stop(); meter.current = null; setLevel(0); }, []);

  async function startMeter() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!holding.current) { stream.getTracks().forEach((t) => t.stop()); return; } // let go while the permission prompt was open
      const Context = (globalThis as any).AudioContext ?? (globalThis as any).webkitAudioContext;
      if (!Context) { stream.getTracks().forEach((t) => t.stop()); return; }
      const context = new Context(); const analyser = context.createAnalyser(); analyser.fftSize = 256;
      context.createMediaStreamSource(stream).connect(analyser);
      const bytes = new Uint8Array(analyser.fftSize);
      let frame = 0, shown = 0, open = true;
      const tick = () => { if (!open) return; analyser.getByteTimeDomainData(bytes); shown = smooth(shown, levelFromBytes(bytes)); setLevel(shown); frame = requestAnimationFrame(tick); };
      tick();
      meter.current = { stop: () => { open = false; cancelAnimationFrame(frame); stream.getTracks().forEach((t) => t.stop()); void context.close?.(); } };
    } catch { /* no level display; recognition reports its own permission problem */ }
  }

  const getSpeaker = () => speaker.current ??= createSpeaker(window.speechSynthesis as never, (text) => new SpeechSynthesisUtterance(text) as never);
  const getListener = () => listener.current ??= createListener(((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition) as never, {
    onStart: () => { setProblem(null); setHeard({ final: "", interim: "" }); dispatch("listen-start"); },
    onText: (h) => { setHeard(h); if (h.interim || h.final) dispatch("heard"); },
    onEnd: (text) => { holding.current = false; stopMeter(); dispatch("listen-end"); if (text.trim()) said.current(text.trim()); },
    onError: (e) => { holding.current = false; setProblem(e); stopMeter(); dispatch("listen-end"); }
  });

  const speak = useCallback((text: string) => {
    if (!support.synthesis) return; // no voice here: the line stays on screen as text
    getSpeaker().speak(text, { onStart: () => dispatch("speak-start"), onEnd: () => dispatch("speak-end"), onError: () => dispatch("speak-end") });
  }, [support.synthesis]);

  /** A reply that is being written: speak each sentence as it arrives. Returns null when this browser cannot speak. */
  const speakStream = useCallback(() => {
    if (!support.synthesis) return null;
    return getSpeaker().stream({ onStart: () => dispatch("speak-start"), onEnd: () => dispatch("speak-end"), onError: () => dispatch("speak-end") });
  }, [support.synthesis]);
  const silence = useCallback(() => { speaker.current?.cancel(); dispatch("speak-end"); }, []);

  /** Press and hold. Pressing while the interviewer speaks cuts the interviewer off. */
  const startTalking = useCallback(() => {
    if (!support.recognition) return;
    speaker.current?.cancel();
    holding.current = true;
    dispatch("listen-start");
    getListener().start();
    void startMeter();
  }, [support.recognition]);
  const stopTalking = useCallback(() => { holding.current = false; listener.current?.stop(); stopMeter(); }, [stopMeter]);

  const setMuted = useCallback((value: boolean) => { setMutedState(value); getSpeaker().setMuted(value); if (value) dispatch("speak-end"); }, []);
  const stopAll = useCallback(() => { holding.current = false; speaker.current?.cancel(); listener.current?.abort(); stopMeter(); dispatch("reset"); }, [stopMeter]);
  useEffect(() => stopAll, [stopAll]);
  // Leaving the page or switching tabs must not leave the microphone on.
  useEffect(() => { const hide = () => { if (document.hidden) { holding.current = false; listener.current?.abort(); stopMeter(); dispatch("reset"); } }; document.addEventListener("visibilitychange", hide); return () => document.removeEventListener("visibilitychange", hide); }, [stopMeter]);

  /** The interviewer is working on an answer / has answered. */
  const thinking = useCallback((on: boolean) => dispatch(on ? "submit" : "reply"), []);

  return { support, thinking, phase: state.phase, interrupted: state.interrupted, heard, level, muted, problem, clearProblem: () => setProblem(null), speak, speakStream, silence, startTalking, stopTalking, setMuted, stopAll };
}
