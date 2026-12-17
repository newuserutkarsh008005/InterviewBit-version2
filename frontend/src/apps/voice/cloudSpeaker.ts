import { splitForSpeech, type Speaker } from "./engine.ts";

/*
 * The interviewer's natural voice. Each sentence is turned into audio by the server while the one before it is still playing, so speech starts
 * after the first sentence only. A sentence that cannot be made is tried once more; if that fails too it is skipped, and the reply stays on
 * screen as text. The browser's own robotic voice is never mixed in, so the interviewer always sounds like one person.
 */
export type CloudDeps = {
  /** The audio for one line. Rejects when the server cannot make it. */
  fetchAudio(text: string, signal: AbortSignal): Promise<Blob>;
  /** Plays audio until it ends. `started` runs when sound begins. Rejects if it cannot play. */
  play(blob: Blob, started: () => void): { done: Promise<void>; stop(): void };
  /** A line could not be spoken and was skipped. */
  onSkip?: () => void;
  /** Wait before the second try. */
  retryDelayMs?: number;
};

type Hooks = { onStart?: () => void; onEnd?: () => void; onError?: (reason: string) => void };

/** The first sentence alone, so speech starts quickly; the rest in a few larger pieces so the voice keeps its rhythm. */
export function chunkForCloud(text: string, max = 220): string[] {
  const sentences = splitForSpeech(text, max);
  if (sentences.length <= 1) return sentences;
  const out = [sentences[0]!]; let rest = "";
  for (const sentence of sentences.slice(1)) {
    if (rest && (rest + " " + sentence).length > max) { out.push(rest); rest = sentence; } else rest = rest ? `${rest} ${sentence}` : sentence;
  }
  if (rest) out.push(rest);
  return out;
}

export function createCloudSpeaker(deps: CloudDeps): Speaker {
  let muted = false, turn = 0;
  let abort: AbortController | null = null;
  let playing: { stop(): void } | null = null;
  const halt = () => { abort?.abort(); abort = null; playing?.stop(); playing = null; };

  function begin(hooks: Hooks) {
    const mine = ++turn; halt();
    const controller = abort = new AbortController();
    const queue: Array<{ text: string; audio: Promise<Blob | null> }> = [];
    let index = 0, ended = false, running = false, started = false, finished = false;
    const start = () => { if (!started) { started = true; console.debug("[voice-lag] first sound"); hooks.onStart?.(); } };
    const finish = () => { if (mine === turn && !finished) { finished = true; if (!started) start(); hooks.onEnd?.(); } };

    async function pump() {
      if (running) return;
      running = true;
      while (mine === turn) {
        const item = queue[index];
        if (!item) { if (ended) finish(); break; }
        index++;
        const blob = await item.audio;
        if (mine !== turn) break;
        if (blob) {
          try { const p = deps.play(blob, start); playing = p; await p.done; playing = null; }
          catch { playing = null; if (mine === turn) deps.onSkip?.(); }
        } else if (mine === turn) deps.onSkip?.();
      }
      running = false;
    }

    const add = (text: string) => {
      if (!text.trim()) return;
      const once = () => deps.fetchAudio(text, controller.signal);
      const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
      const audio: Promise<Blob | null> = once().catch(async () => {
        if (controller.signal.aborted) return null;
        await wait(deps.retryDelayMs ?? 600);
        return controller.signal.aborted ? null : once().catch(() => null);
      });
      queue.push({ text, audio });
      void pump();
    };
    return {
      push(text: string) { if (mine !== turn || muted) return; for (const part of chunkForCloud(text)) add(part); },
      end() { if (mine !== turn) return; ended = true; if (!queue.length) { finish(); return; } void pump(); }
    };
  }

  return {
    get muted() { return muted; },
    setMuted(value) { muted = value; if (value) { turn++; halt(); } },
    cancel() { turn++; halt(); },
    stream(hooks = {}) { return begin(hooks); },
    speak(text, hooks = {}) {
      // Muted, or nothing to say: the interview carries on as if the line had been spoken.
      const run = begin(hooks);
      if (muted) { run.end(); return; }
      run.push(text);
      run.end();
    }
  };
}

/** Plays audio from the server with an ordinary audio element. */
export function playBlob(blob: Blob, started: () => void) {
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  let settle: () => void = () => {};
  const done = new Promise<void>((resolve, reject) => {
    settle = resolve;
    audio.onplaying = started; audio.onended = () => resolve();
    audio.onerror = () => reject(new Error("audio"));
    audio.play().catch(reject);
  }).finally(() => URL.revokeObjectURL(url));
  return { done, stop() { audio.pause(); settle(); } };
}
