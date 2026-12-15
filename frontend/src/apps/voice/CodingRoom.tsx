import { useEffect, useMemo, useState } from "react";
import { toQuestion } from "../normalize.ts";
import { inputHintOf, ProblemPane, Workspace } from "../ProblemPane.tsx";
import { Workbench } from "../Workbench.tsx";
import { send as post } from "../data.ts";
import { practiceSubmit, type Outcome } from "../../services/learning.ts";
import type { VoiceConfig, VoiceLevel } from "../../services/voice.ts";
import { STAGE_LABEL, stageStates } from "./conversation.ts";
import { Orb } from "./Orb.tsx";
import { AnswerControls, EndBar, Transcript } from "./RoomParts.tsx";
import type { useRoom } from "./useRoom.ts";
import { useCodeWatch, voiceDraftId } from "./useCodeWatch.ts";

/**
 * Code Studio's editor with the interviewer in a side panel. "Run tests" is stored as a practice run, and Submit as a graded
 * submission, because the report's coding evidence is read from those records.
 */
function voiceRunner(slug: string) {
  return {
    program: ({ language, sourceCode, stdin }: { language: string; sourceCode: string; stdin: string }) => post<Outcome>("/execution/run", { language, sourceCode, stdin }),
    tests: ({ language, sourceCode, key }: { language: string; sourceCode: string; key: string }) => practiceSubmit(slug, undefined, { language, sourceCode, kind: "RUN", idempotencyKey: key }),
    submit: ({ language, sourceCode, key }: { language: string; sourceCode: string; key: string }) => practiceSubmit(slug, undefined, { language, sourceCode, kind: "SUBMIT", idempotencyKey: key })
  };
}

export function CodingRoom({ id, live, role, level, timer, limits, lastAi, finish, onLeave }: {
  id: string; live: ReturnType<typeof useRoom>; role: string; level: VoiceLevel; timer: string; limits: VoiceConfig["limits"]; lastAi: string | undefined;
  finish: () => Promise<void>; onLeave: () => void;
}) {
  const { room, voice, trouble, send, retry, busy, addReaction } = live;
  const raw = room.question!;
  const question = useMemo(() => toQuestion(raw), [raw]);
  const runner = useMemo(() => voiceRunner(String(raw.slug)), [raw.slug]);
  const [bubble, setBubble] = useState("");
  const watch = useCodeWatch(id, question.starterCode, true, limits.sourceCodeCharacters, (text) => { addReaction(text); setBubble(text); });
  useEffect(() => { if (!bubble) return; const t = setTimeout(() => setBubble(""), 12_000); return () => clearTimeout(t); }, [bubble]);

  return (
    <div className="voice-coding">
      <aside className="voice-side" aria-label="Interviewer">
        <header className="voice-room-head"><div><strong>{role}</strong> <span className="app-muted">{level}</span></div><span className="voice-timer" aria-label="Time in interview">{timer}</span></header>
        <ol className="voice-stages" aria-label="Interview stages">{stageStates(room.stage).map((s) => <li key={s.stage} data-state={s.state} aria-current={s.state === "current" ? "step" : undefined}>{s.label}</li>)}</ol>
        <div className="voice-orb-small"><Orb phase={voice.phase} level={voice.level} /></div>
        {bubble && <p className="voice-bubble" role="status"><strong>Interviewer:</strong> {bubble}</p>}
        <Transcript room={room} voice={voice} trouble={trouble} busy={busy} last={6} />
        <AnswerControls compact voice={voice} lastAi={lastAi} busy={busy} answerLimit={limits.answerCharacters} trouble={trouble} retry={retry} pending={!!room.pending} send={send} />
        {watch.tooLarge && <p className="app-notice" role="status">Your code is longer than the {limits.sourceCodeCharacters.toLocaleString()}-character limit, so the interviewer can no longer see changes.</p>}
        <EndBar ready={room.readyToFinish} busy={busy} voice={voice} finish={finish} onLeave={onLeave} />
      </aside>
      <section className="voice-code" aria-label={`Coding: ${STAGE_LABEL[room.stage]}`}>
        <Workspace problem={<ProblemPane question={question} />}>
          <Workbench draftId={voiceDraftId(id)} draftLabel={question.title} title={question.title} starterCode={question.starterCode} inputHint={inputHintOf(question)} runner={runner} judgedOnly
            onDone={() => watch.ran()} />
        </Workspace>
      </section>
    </div>
  );
}
