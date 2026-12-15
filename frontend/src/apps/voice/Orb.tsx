import type { Phase } from "./engine.ts";
import { PHASE_LABEL } from "./engine.ts";

/** The interviewer: an orb that changes with what is happening, and bars that follow the candidate's voice while listening. */
export function Orb({ phase, level = 0 }: { phase: Phase; level?: number }) {
  return (
    <div className="voice-orb-wrap">
      <div className="voice-orb" data-phase={phase} style={{ ["--level" as string]: level.toFixed(3) }} role="img" aria-label={PHASE_LABEL[phase]}><span /><span /><span /></div>
      <div className="voice-wave" data-on={phase === "listening"} aria-hidden>
        {Array.from({ length: 9 }, (_, i) => <i key={i} style={{ ["--h" as string]: (0.25 + 0.75 * Math.abs(Math.sin(i * 1.7)) * Math.min(1, level * 1.4 + 0.08)).toFixed(3) }} />)}
      </div>
      <p className="voice-phase" role="status">{PHASE_LABEL[phase]}</p>
    </div>
  );
}
