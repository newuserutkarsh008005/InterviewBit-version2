import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { createListener, createSpeaker, IDLE, levelFromBytes, nextPhase, shouldListen, smooth, worthSending, type Heard, type ListenError, type Listener, type Speaker } from "./engine.ts";
import { detectSpeech } from "./setup.ts";
import { createCloudSpeaker, playBlob } from "./cloudSpeaker.ts";
import { useResource } from "../data.ts";
import { speakLine, voiceConfig } from "../../services/voice.ts";

/**
 * Speaking and listening for one interview room. Hands-free by default: the microphone opens on the candidate's turn, closes by itself while the
 * interviewer speaks or thinks, and `onSaid` receives the answer once the candidate has been quiet for `patience` milliseconds. A mute toggle
 * replaces push-to-talk. If the browser cannot keep listening, hold-to-talk comes back as the fallback.
 * Leaving the room (or unmounting) stops speech, listening and the microphone.
 */
export function useVoiceEngine(onSaid: (text: string) => void, interviewId?: string) {
  const config = useResource("voice-config", voiceConfig, 60_000);
  const cloud = useRef(false); cloud.current = !!(interviewId && config.data?.tts?.enabled);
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
  const manual = useRef(false); // listening because of a hold-to-talk press, not by itself
  const patience = useRef(1100); // quiet time that ends an answer; the room lengthens it while the candidate codes
  const silenceTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [micOn, setMicOn] = useState(true);
  const [halted, setHalted] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [aiTurn, setAiTurn] = useState(false);
  const [wake, setWake] = useState(0);
  const [hidden, setHidden] = useState(() => typeof document !== "undefined" && document.hidden);
    const handsFree = support.recognition && !fallback;
  const said = useRef(onSaid);
  said.current = onSaid;

  const stopMeter = useCallback(() => { meter.current?.stop(); meter.current = null; setLevel(0); }, []);

  async function startMeter() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!holding.current) { stream.getTracks().forEach((t) => t.stop()); return; } // closed while the permission prompt was open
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

  const getSpeaker = () => speaker.current ??= (() => {
    const browser = createSpeaker(window.speechSynthesis as never, (text) => new SpeechSynthesisUtterance(text) as never);
    // The natural voice when the server offers it; otherwise the browser's own voice for the whole interview, never a mix of the two.
    return cloud.current ? createCloudSpeaker({ play: playBlob, fetchAudio: (text, signal) => speakLine(interviewId!, text, signal), onSkip: () => setProblem({ kind: "other", message: "The interviewer's voice is not available right now. Read the reply on screen." }) }) : browser;
  })();
  const armSilence = (settled = false) => {
    clearTimeout(silenceTimer.current);
    if (manual.current) return; // a held button ends the answer itself
    // The browser has finished a phrase and nothing more is being recognised: in conversation, send after a short beat instead of the full patience.
    const wait = settled && patience.current < 2000 ? Math.min(patience.current, 450) : patience.current;
    silenceTimer.current = setTimeout(() => listener.current?.stop(), wait);
  };
  const getListener = () => listener.current ??= createListener(((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition) as never, {
    onStart: () => { setProblem(null); setHeard({ final: "", interim: "" }); dispatch("listen-start"); },
    onText: (h) => { setHeard(h); if (h.interim || h.final) { dispatch("heard"); armSilence(!!h.final && !h.interim); } },
    onEnd: (text) => {
      clearTimeout(silenceTimer.current); const wasManual = manual.current;
      holding.current = false; manual.current = false; stopMeter(); dispatch("listen-end");
      if (worthSending(text)) said.current(text.trim());
      else if (!wasManual) setTimeout(() => setWake((n) => n + 1), 150); // nothing said: keep the microphone open for the turn
    },
    onError: (e) => {
      clearTimeout(silenceTimer.current); holding.current = false; manual.current = false; stopMeter(); dispatch("listen-end");
      if (e.kind === "silence") { setTimeout(() => setWake((n) => n + 1), 150); return; } // the browser gave up waiting: ask again
      setProblem(e);
      if (e.kind === "permission" || e.kind === "no-microphone") setMicOn(false); else setFallback(true); // otherwise fall back to hold-to-talk instead of looping
    }
  });

  const speak = useCallback((text: string) => {
    if (!support.synthesis) return; // no voice here: the line stays on screen as text
    setAiTurn(true); // the microphone stays closed from now until the interviewer has finished
    const done = () => { dispatch("speak-end"); setAiTurn(false); };
    getSpeaker().speak(text, { onStart: () => dispatch("speak-start"), onEnd: done, onError: done });
  }, [support.synthesis]);

  /** A reply that is being written: speak each sentence as it arrives. Returns null when this browser cannot speak. */
  const speakStream = useCallback(() => {
    if (!support.synthesis) return null;
    setAiTurn(true);
    const done = () => { dispatch("speak-end"); setAiTurn(false); };
    return getSpeaker().stream({ onStart: () => dispatch("speak-start"), onEnd: done, onError: done });
  }, [support.synthesis]);
  const silence = useCallback(() => { speaker.current?.cancel(); dispatch("speak-end"); setAiTurn(false); }, []);

  /** Press and hold. Pressing while the interviewer speaks cuts the interviewer off. */
  const startTalking = useCallback(() => {
    if (!support.recognition) return;
    speaker.current?.cancel(); setAiTurn(false);
    holding.current = true; manual.current = true; clearTimeout(silenceTimer.current);
    dispatch("listen-start");
    getListener().start();
    void startMeter();
  }, [support.recognition]);
  /** Release the held button, or "send now" while hands-free. */
  const stopTalking = useCallback(() => { holding.current = false; listener.current?.stop(); stopMeter(); }, [stopMeter]);

  /** Hands-free: open the microphone on the candidate's turn, close it when the interviewer talks or it is muted. */
  useEffect(() => {
    const want = shouldListen({ handsFree, micOn, halted, aiTurn, phase: state.phase, hidden });
    const active = listener.current?.active ?? false;
    if (!want) {
      if (active && !manual.current) { clearTimeout(silenceTimer.current); listener.current?.abort(); stopMeter(); holding.current = false; dispatch("listen-end"); }
      return;
    }
    if (active) return;
    const t = setTimeout(() => { // a beat after the interviewer stops, so the tail of its voice is not heard as an answer
      if (listener.current?.active) return;
      holding.current = true; manual.current = false; getListener().start(); void startMeter();
    }, 200);
    return () => clearTimeout(t);
  }, [handsFree, micOn, halted, aiTurn, state.phase, hidden, wake]);

  const toggleMic = useCallback(() => { setProblem(null); if (halted) { setHalted(false); setMicOn(true); } else setMicOn((on) => !on); }, [halted]);

  const setMuted = useCallback((value: boolean) => { setMutedState(value); getSpeaker().setMuted(value); if (value) { dispatch("speak-end"); setAiTurn(false); } }, []);
  const stopAll = useCallback(() => { clearTimeout(silenceTimer.current); holding.current = false; manual.current = false; speaker.current?.cancel(); listener.current?.abort(); stopMeter(); setAiTurn(false); setHalted(true); dispatch("reset"); }, [stopMeter]);
  /** The window is back after being hidden: listening may carry on. */
  const resume = useCallback(() => setHalted(false), []);
  useEffect(() => stopAll, [stopAll]);
  // Leaving the page or switching tabs must not leave the microphone on.
  useEffect(() => { const hide = () => { setHidden(document.hidden); if (document.hidden) { clearTimeout(silenceTimer.current); holding.current = false; manual.current = false; listener.current?.abort(); stopMeter(); dispatch("reset"); } }; document.addEventListener("visibilitychange", hide); return () => document.removeEventListener("visibilitychange", hide); }, [stopMeter]);

  /** The interviewer is working on an answer / has answered. */
  const thinking = useCallback((on: boolean) => dispatch(on ? "submit" : "reply"), []);

  return { support, handsFree, micOn, toggleMic, fallback, patience, resume, thinking, phase: state.phase, interrupted: state.interrupted, heard, level, muted, problem, clearProblem: () => setProblem(null), speak, speakStream, silence, startTalking, stopTalking, setMuted, stopAll };
}
