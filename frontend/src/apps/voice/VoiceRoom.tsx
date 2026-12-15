import { useEffect, useState } from "react";
import { Button } from "../../ui";
import { finishVoiceInterview, voiceError, type VoiceConfig, type VoiceLevel } from "../../services/voice.ts";
import { clock, STAGE_LABEL, stageStates, type Room } from "./conversation.ts";
import { CodingRoom } from "./CodingRoom.tsx";
import { Orb } from "./Orb.tsx";
import { AnswerControls, EndBar, Transcript } from "./RoomParts.tsx";
import { isTalkKey, isTypingTarget } from "./keys.ts";
import { useRoom } from "./useRoom.ts";
import { useWindowHidden } from "./useWindowHidden.ts";

/** The live interview. Talking happens here; once the server moves to the coding stage the same conversation continues beside the editor. */
export function VoiceRoom({ id, initial, role, level, startedAt, limits, speakFirst, onLeave, onFinished }: {
  id: string; initial: Room; role: string; level: VoiceLevel; startedAt: string; limits: VoiceConfig["limits"]; speakFirst?: boolean;
  onLeave: () => void; onFinished: (report: Record<string, unknown>) => void;
}) {
  const live = useRoom(id, initial, { speakFirst });
  const { room, voice, trouble, send, retry, dismissMove, busy } = live;
  const [now, setNow] = useState(Date.now());
  // A minimized window, or one on another workspace, must not keep speaking or listening.
  const window_ = useWindowHidden(() => voice.stopAll(), () => voice.resume());
  const talking = room.stage !== "CODING" && !busy;
  // Space is push-to-talk when nothing is being typed in. In the coding room the editor owns the keyboard, so it is off there.
  useEffect(() => {
    if (!talking || voice.handsFree) return; // hands-free has no talk key; Space only talks in the hold-to-talk fallback
    const down = (e: KeyboardEvent) => { if (isTalkKey(e) && !isTypingTarget(e.target as HTMLElement) && window_.visible()) { e.preventDefault(); voice.startTalking(); } };
    const up = (e: KeyboardEvent) => { if (e.key === " " && !isTypingTarget(e.target as HTMLElement)) voice.stopTalking(); };
    document.addEventListener("keydown", down); document.addEventListener("keyup", up);
    return () => { document.removeEventListener("keydown", down); document.removeEventListener("keyup", up); };
  }, [talking, voice.handsFree]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const finish = async () => {
    try { onFinished((await finishVoiceInterview(id)).report); } catch (e) { throw new Error(voiceError(e)); }
  };
  const lastAi = [...room.turns].reverse().find((t) => t.speaker === "AI")?.text;
  const timer = clock(startedAt, now);

  if (room.stage === "CODING" && room.question) {
    return <><span ref={window_.ref} hidden /><CodingRoom id={id} live={live} role={role} level={level} timer={timer} limits={limits} lastAi={lastAi} finish={finish} onLeave={onLeave} /></>;
  }
  return (
    <div className="voice-room">
      <span ref={window_.ref} hidden />
      <header className="voice-room-head">
        <div><strong>{role}</strong> <span className="app-muted">{level}</span></div>
        <span className="voice-timer" aria-label="Time in interview">{timer}</span>
      </header>
      <ol className="voice-stages" aria-label="Interview stages">
        {stageStates(room.stage).map((s) => <li key={s.stage} data-state={s.state} aria-current={s.state === "current" ? "step" : undefined}>{s.label}</li>)}
      </ol>
      {room.moved && <p className="app-notice" role="status">Next stage: {STAGE_LABEL[room.moved]}. <Button variant="quiet" onClick={dismissMove}>Dismiss</Button></p>}
      <Orb phase={voice.phase} level={voice.level} />
      <Transcript room={room} voice={voice} trouble={trouble} busy={busy} />
      <AnswerControls voice={voice} lastAi={lastAi} busy={busy} answerLimit={limits.answerCharacters} trouble={trouble} retry={retry} pending={!!room.pending} send={send} />
      <EndBar ready={room.readyToFinish} busy={busy} voice={voice} finish={finish} onLeave={onLeave} />
    </div>
  );
}
