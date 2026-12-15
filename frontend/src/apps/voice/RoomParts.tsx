import { useEffect, useRef, useState } from "react";
import { Button } from "../../ui";
import type { Room } from "./conversation.ts";
import type { Trouble } from "./useRoom.ts";
import type { useVoiceEngine } from "./useVoiceEngine.ts";

type Voice = ReturnType<typeof useVoiceEngine>;

export function Transcript({ room, voice, trouble, busy, last }: { room: Room; voice: Voice; trouble: Trouble | null; busy: boolean; last?: number }) {
  const end = useRef<HTMLDivElement>(null);
  const holding = voice.phase === "listening";
  useEffect(() => { end.current?.scrollIntoView?.({ block: "nearest" }); }, [room.turns.length, busy]);
  const turns = last ? room.turns.slice(-last) : room.turns;
  return (
    <div className="voice-log" role="log" aria-label="Conversation" aria-live="polite">
      {turns.map((t) => (
        <article key={`${t.position}-${t.speaker}`} data-who={t.speaker === "AI" ? "ai" : "you"}>
          <header>{t.speaker === "AI" ? "Interviewer" : "You"}</header><p>{t.text}</p>
        </article>
      ))}
      {holding && (voice.heard.final || voice.heard.interim) && <article data-who="you" data-live="true"><header>You (speaking)</header><p>{voice.heard.final} <em>{voice.heard.interim}</em></p></article>}
      {busy && !trouble && <p className="app-muted" role="status">The interviewer is thinking…</p>}
      <div ref={end} />
    </div>
  );
}

/** Hold to talk, mute, repeat, and a typed answer. The same controls in the full room and in the coding side panel. */
export function AnswerControls({ voice, lastAi, busy, answerLimit, trouble, retry, pending, compact, send }: {
  voice: Voice; lastAi: string | undefined; busy: boolean; answerLimit: number; trouble: Trouble | null; retry: () => void; pending: boolean; compact?: boolean; send: (text: string) => void;
}) {
  const [typed, setTyped] = useState("");
  const holding = voice.phase === "listening";
  const canListen = voice.support.recognition;
  const submitTyped = () => { if (typed.trim() && !busy) { send(typed); setTyped(""); } };
  return (
    <>
      {trouble && <p className="app-alert" role="alert">{trouble.message} {trouble.waiting ? "Trying again…" : trouble.retry !== "never" && pending && <Button onClick={retry}>Send again</Button>}</p>}
      {voice.problem && <p className="app-alert" role="alert">{voice.problem.message} <Button variant="quiet" onClick={voice.clearProblem}>Dismiss</Button></p>}
      <div className="voice-controls">
        {canListen && voice.handsFree && (
          <button type="button" className="os-button" data-variant={voice.micOn ? "primary" : "default"} data-held={holding} aria-pressed={voice.micOn} onClick={voice.toggleMic}>
            {!voice.micOn ? "Microphone muted · tap to unmute" : holding ? "Listening · tap to mute" : voice.phase === "speaking" ? "Paused while the interviewer speaks" : voice.phase === "thinking" ? "Microphone on" : "Microphone on · tap to mute"}
          </button>
        )}
        {canListen && !voice.handsFree && (
          <button type="button" className="os-button" data-variant="primary" data-held={holding} aria-pressed={holding} disabled={busy}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); voice.startTalking(); }}
            onPointerUp={voice.stopTalking} onPointerCancel={voice.stopTalking}
            onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); voice.startTalking(); } }}
            onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") voice.stopTalking(); }} onBlur={voice.stopTalking}>
            {holding ? "Listening… release to send" : compact ? "Hold to talk" : "Hold to talk (or hold Space)"}
          </button>
        )}
        {canListen && voice.handsFree && holding && <Button variant="quiet" onClick={voice.stopTalking}>Send now</Button>}
        <Button variant="quiet" onClick={() => voice.setMuted(!voice.muted)} aria-pressed={voice.muted}>{voice.muted ? "Interviewer voice: off" : "Interviewer voice: on"}</Button>
        {voice.phase === "speaking" && <Button variant="quiet" onClick={voice.silence}>Skip</Button>}
        {lastAi && voice.support.synthesis && !voice.muted && !compact && <Button variant="quiet" onClick={() => voice.speak(lastAi)} disabled={busy}>Repeat question</Button>}
      </div>
      {!canListen && <p className="app-notice" role="status">This browser cannot listen. Type your answers (Chrome, Edge or Safari can listen).</p>}
      <form className="voice-type-row" onSubmit={(e) => { e.preventDefault(); submitTyped(); }}>
        <label className="os-sr-only" htmlFor={`voice-answer${compact ? "-c" : ""}`}>Type your answer</label>
        <textarea id={`voice-answer${compact ? "-c" : ""}`} rows={2} value={typed} maxLength={answerLimit} disabled={busy} placeholder="Or type your answer"
          onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submitTyped(); } }} />
        <Button type="submit" variant="primary" disabled={busy || !typed.trim()}>Send</Button>
      </form>
    </>
  );
}

/** End, finish and leave. Ending asks first; finishing asks the server for the report and clears the microphone and speech. */
export function EndBar({ ready, busy, voice, finish, onLeave }: { ready: boolean; busy: boolean; voice: Voice; finish: () => Promise<void>; onLeave: () => void }) {
  const [step, setStep] = useState<"" | "confirm" | "working">("");
  const [problem, setProblem] = useState("");
  async function go() {
    setStep("working"); setProblem(""); voice.stopAll();
    try { await finish(); } catch (e) { setProblem((e as Error).message); setStep(""); }
  }
  return (
    <footer className="voice-room-foot">
      {problem && <p className="app-alert" role="alert">{problem}</p>}
      {step === "confirm"
        ? <span className="os-row"><span>End now and get your report?</span><Button variant="primary" onClick={() => void go()}>Yes, end it</Button><Button variant="quiet" onClick={() => setStep("")}>Keep going</Button></span>
        : <span className="os-row">
            <Button variant={ready ? "primary" : "default"} onClick={() => setStep("confirm")} disabled={step === "working" || busy}>{step === "working" ? "Preparing report…" : ready ? "Finish and get report" : "End interview"}</Button>
            <Button variant="quiet" onClick={() => { voice.stopAll(); onLeave(); }}>Leave, resume later</Button>
          </span>}
    </footer>
  );
}
