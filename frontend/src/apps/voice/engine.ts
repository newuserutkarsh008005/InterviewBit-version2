/*
 * The browser side of a voice interview: listening (speech recognition), speaking (speech synthesis) and the state the
 * interviewer is in. Audio never leaves the browser's own speech services; only the recognised text is sent on.
 * Everything takes the browser objects as arguments so the rules can be tested without a microphone.
 */

/* ---------- state: what the interviewer is doing ---------- */
export type Phase = "idle" | "speaking" | "listening" | "thinking";
export type PhaseEvent = "speak-start" | "speak-end" | "listen-start" | "listen-end" | "heard" | "submit" | "reply" | "reset";
export type PhaseState = { phase: Phase; /** The candidate started talking while the interviewer was speaking. */ interrupted: boolean };
export const IDLE: PhaseState = { phase: "idle", interrupted: false };

export function nextPhase(state: PhaseState, event: PhaseEvent): PhaseState {
  switch (event) {
    case "speak-start": return state.phase === "listening" ? state : { phase: "speaking", interrupted: false };
    case "speak-end": return state.phase === "speaking" ? IDLE : state;
    // Speech heard (or the talk button pressed) while the interviewer speaks: the candidate wins and the interviewer stops.
    case "heard":
    case "listen-start": return { phase: "listening", interrupted: state.phase === "speaking" || state.interrupted };
    case "listen-end": return state.phase === "listening" ? { phase: "idle", interrupted: false } : state;
    case "submit": return { phase: "thinking", interrupted: false };
    case "reply": return state.phase === "thinking" ? IDLE : state;
    case "reset": return IDLE;
  }
}
/**
 * Hands-free: the microphone is open exactly when it is the candidate's turn. It closes while the interviewer speaks or thinks (so the
 * interviewer never hears itself through the speakers), while the candidate has muted it, and while the window is hidden or stopped.
 */
export const shouldListen = (s: { handsFree: boolean; micOn: boolean; halted: boolean; aiTurn: boolean; phase: Phase; hidden: boolean }) =>
  s.handsFree && s.micOn && !s.halted && !s.aiTurn && !s.hidden && (s.phase === "idle" || s.phase === "listening");

/** Short noises and one-word coughs are not an answer. */
export const worthSending = (text: string) => text.trim().replace(/[^\p{L}\p{N}]/gu, "").length >= 2;

/** Speech synthesis must be cut off exactly when the candidate takes the turn. */
export const shouldStopSpeaking = (before: PhaseState, after: PhaseState) => before.phase === "speaking" && after.phase === "listening";

export const PHASE_LABEL: Record<Phase, string> = { idle: "Waiting for you", speaking: "Interviewer is speaking", listening: "Listening", thinking: "Interviewer is thinking" };

/* ---------- speaking ---------- */
/** Long text is spoken in sentences: some browsers cut off a single long utterance after about fifteen seconds. */
export function splitForSpeech(text: string, max = 200): string[] {
  const sentences = text.replace(/\s+/g, " ").trim().match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [];
  const out: string[] = [];
  for (const sentence of sentences.map((s) => s.trim()).filter(Boolean)) {
    if (sentence.length <= max) { out.push(sentence); continue; }
    let rest = sentence;
    while (rest.length > max) {
      const at = Math.max(rest.lastIndexOf(",", max), rest.lastIndexOf(" ", max));
      const cut = at > max / 2 ? at + 1 : max;
      out.push(rest.slice(0, cut).trim()); rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

type Utterance = { text: string; lang: string; rate: number; voice?: unknown; onstart: (() => void) | null; onend: (() => void) | null; onerror: ((e: { error?: string }) => void) | null };
export type SynthHost = { speak(u: Utterance): void; cancel(): void; getVoices?(): Array<{ lang: string; name: string; default?: boolean }> };

export type Speaker = { speak(text: string, hooks?: { onStart?: () => void; onEnd?: () => void; onError?: (reason: string) => void }): void; cancel(): void; setMuted(muted: boolean): void; readonly muted: boolean;
  /** A line that arrives in pieces: `push` each sentence as it is ready, `end` when there are no more. Speech starts with the first piece. */
  stream(hooks?: { onStart?: () => void; onEnd?: () => void; onError?: (reason: string) => void }): { push(text: string): void; end(): void } };

export function createSpeaker(synth: SynthHost, make: (text: string) => Utterance, options: { lang?: string; rate?: number } = {}): Speaker {
  let muted = false;
  let turn = 0; // callbacks from a cancelled run must not touch the next one
  const lang = options.lang ?? "en-IN";
  const same = (v: { lang: string }) => v.lang.replace("_", "-") === lang;
  // Browsers list many voices and the default is often the flattest one. Prefer the natural, neural or premium ones for the language.
  const pick = () => {
    const voices = synth.getVoices?.() ?? [];
    const norm = (v: { lang: string }) => v.lang.replace("_", "-");
    const quality = (v: { name: string; lang: string; default?: boolean }) =>
      (norm(v) === lang ? 40 : norm(v).startsWith(lang.slice(0, 2)) ? 20 : 0) + (norm(v) === "en-GB" ? 5 : 0)
      + (/natural|neural|premium|enhanced|online/i.test(v.name) ? 30 : 0) + (/google/i.test(v.name) ? 15 : 0)
      + (/compact|espeak|novelty|whisper|bad news|bells|boing|cellos|zarvox|trinoids/i.test(v.name) ? -50 : 0) + (v.default ? 1 : 0);
    const best = [...voices].filter((v) => norm(v).startsWith(lang.slice(0, 2))).sort((a, b) => quality(b) - quality(a))[0];
    return best ?? voices.find((v) => v.default) ?? voices[0];
  };
  return {
    get muted() { return muted; },
    setMuted(value) { muted = value; if (value) { turn++; synth.cancel(); } },
    cancel() { turn++; synth.cancel(); },
    stream(hooks = {}) {
      const mine = ++turn;
      synth.cancel();
      let started = false, ended = false, queued = 0, spoken = 0;
      const finish = () => { if (mine === turn && ended && spoken >= queued) hooks.onEnd?.(); };
      const begin = () => { if (!started) { started = true; hooks.onStart?.(); } };
      return {
        push(text) {
          if (mine !== turn || muted) return;
          const voice = pick();
          for (const part of splitForSpeech(text)) {
            const u = make(part);
            u.lang = lang; u.rate = options.rate ?? 1; if (voice) u.voice = voice;
            queued++;
            u.onstart = () => { if (mine === turn) begin(); };
            u.onend = () => { spoken++; finish(); };
            u.onerror = (e) => {
              if (mine !== turn || e.error === "interrupted" || e.error === "canceled") return;
              turn++; hooks.onError?.(e.error ?? "failed");
            };
            synth.speak(u);
          }
        },
        end() {
          if (mine !== turn) return;
          ended = true;
          // Muted, or nothing was said: carry on as if the line had been spoken, so the interview never waits for sound that will not come.
          if (!queued) { begin(); hooks.onEnd?.(); return; }
          finish();
        }
      };
    },
    speak(text, hooks = {}) {
      const mine = ++turn;
      synth.cancel();
      const parts = splitForSpeech(text);
      // Muted, or nothing to say: the interview carries on as if the line had been spoken, so it never waits for sound that will not come.
      if (muted || !parts.length) { hooks.onStart?.(); hooks.onEnd?.(); return; }
      const voice = pick();
      parts.forEach((part, index) => {
        const u = make(part);
        u.lang = lang; u.rate = options.rate ?? 1; if (voice) u.voice = voice;
        if (index === 0) u.onstart = () => { if (mine === turn) hooks.onStart?.(); };
        if (index === parts.length - 1) u.onend = () => { if (mine === turn) hooks.onEnd?.(); };
        u.onerror = (e) => {
          if (mine !== turn || e.error === "interrupted" || e.error === "canceled") return;
          turn++; hooks.onError?.(e.error ?? "failed");
        };
        synth.speak(u);
      });
    }
  };
}

/* ---------- listening ---------- */
export type ListenError = { kind: "permission" | "no-microphone" | "network" | "silence" | "unsupported" | "other"; message: string };

export function listenError(code: string): ListenError | null {
  switch (code) {
    case "not-allowed": case "service-not-allowed": return { kind: "permission", message: "The microphone is blocked. Allow it in the browser's site settings, or type your answer." };
    case "audio-capture": return { kind: "no-microphone", message: "No microphone was found. Type your answer instead." };
    case "network": return { kind: "network", message: "The browser's speech service could not be reached. Type your answer, or try again." };
    case "no-speech": return { kind: "silence", message: "I did not hear anything. Speak when you are ready, or type your answer." };
    case "language-not-supported": return { kind: "unsupported", message: "This browser cannot recognise that language. Type your answer." };
    case "aborted": return null; // we asked it to stop
    default: return { kind: "other", message: "Listening stopped unexpectedly. Try again, or type your answer." };
  }
}

export type Heard = { final: string; interim: string };
type Result = { isFinal: boolean; 0: { transcript: string } };
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<Result> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onstart: (() => void) | null; onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
};
export type Listener = { start(): void; stop(): void; abort(): void; readonly active: boolean };

/** Hold-to-talk: `start()` while the button is down, `stop()` on release. `onEnd` gets everything said, once, after the browser has finished. */
export function createListener(Recognition: new () => Recognition, hooks: { onText?: (heard: Heard) => void; onStart?: () => void; onEnd?: (said: string) => void; onError?: (error: ListenError) => void }, lang = "en-IN"): Listener {
  let active = false;
  let recognition: Recognition | null = null;
  let finals: string[] = [];
  let interim = "";
  return {
    get active() { return active; },
    start() {
      if (active) return;
      finals = []; interim = "";
      const r = new Recognition();
      recognition = r; r.lang = lang; r.continuous = true; r.interimResults = true;
      r.onstart = () => { active = true; hooks.onStart?.(); };
      r.onresult = (event) => {
        interim = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const piece = event.results[i]![0].transcript;
          if (event.results[i]!.isFinal) finals[i] = piece.trim(); else interim += piece;
        }
        hooks.onText?.({ final: finals.filter(Boolean).join(" "), interim: interim.trim() });
      };
      r.onerror = (event) => { const e = listenError(event.error); if (e) hooks.onError?.(e); };
      r.onend = () => {
        if (recognition !== r) return;
        active = false; recognition = null;
        // Words still being recognised when the button was released count: they are the end of the sentence.
        const said = [...finals.filter(Boolean), interim.trim()].filter(Boolean).join(" ");
        finals = []; interim = "";
        hooks.onEnd?.(said);
      };
      try { r.start(); } catch { recognition = null; hooks.onError?.({ kind: "other", message: "Listening could not start. Try again, or type your answer." }); }
    },
    stop() { recognition?.stop(); },
    abort() { const r = recognition; recognition = null; active = false; finals = []; interim = ""; r?.abort(); }
  };
}

/* ---------- loudness, for the waveform ---------- */
/** 0 (silent) to 1 (loud) from time-domain bytes, where 128 is silence. */
export function levelFromBytes(bytes: ArrayLike<number>): number {
  if (!bytes.length) return 0;
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) { const v = (bytes[i]! - 128) / 128; sum += v * v; }
  return Math.min(1, Math.sqrt(sum / bytes.length) * 3);
}

/** Smoothing so the bars rise quickly and fall slowly instead of flickering. */
export const smooth = (previous: number, next: number) => (next > previous ? next : previous * 0.82 + next * 0.18);
