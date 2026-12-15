import { getStress, getStressConfig, type StressMeasures, type StressScore } from "../services/learning.ts";
import { minutes, useResource } from "./data.ts";
import { Resource } from "./parts.tsx";

const NAMES: Array<[keyof Pick<StressMeasures, "pressureScore" | "recoveryScore" | "clutchScore" | "panicScore">, string, string]> = [
  ["pressureScore", "Pressure", "Accepted share late in the timer"], ["recoveryScore", "Recovery", "Later accepted after a failed attempt"],
  ["clutchScore", "Clutch", "Solved in the closing stretch"], ["panicScore", "Panic", "Share of quick retries after a failure"],
];

/** A score exactly as the server computed it, with the evidence behind it. A null score is "not enough evidence", never zero. */
export function ScoreCard({ name, hint, score }: { name: string; hint: string; score: StressScore }) {
  return (
    <div className="stress-card" data-empty={score.score === null || undefined}>
      <h3>{name}</h3>
      <strong>{score.score === null ? "No evidence" : <>{score.score}<small>%</small></>}</strong>
      <p>{score.score === null ? "Nothing was submitted that this measure counts." : `${score.numerator} of ${score.denominator}`}</p>
      <small title={score.definition}>{hint}</small>
    </div>
  );
}

/** Stress measures for one finished interview, plus how each is defined. */
export function StressPanel({ interviewId }: { interviewId: string }) {
  const measures = useResource(`stress:${interviewId}`, () => getStress(interviewId), 60_000);
  const config = useResource("stress-config", getStressConfig, 10 * 60_000);
  return (
    <section aria-label="Stress measures">
      <h2>Performance under pressure</h2>
      <Resource state={measures} label="stress measures">{(m) => (
        <>
          <div className="stress-cards">{NAMES.map(([key, name, hint]) => <ScoreCard key={key} name={name} hint={hint} score={m[key]} />)}</div>
          <h3>Time management</h3>
          <p>{m.timeManagement.score === null ? "No questions to measure." : `${m.timeManagement.numerator} of ${m.timeManagement.denominator} questions received a graded submission.`}
            {m.timeManagement.timeUsedRatio !== null && ` ${minutes(m.timeManagement.timeSpentSec)} spent of ${minutes(m.timeManagement.durationSec ?? 0)} (${Math.round(m.timeManagement.timeUsedRatio * 100)}%).`}</p>
          <ul className="ana-bars" aria-label="Time per question">{m.timeManagement.perQuestion.map((q) => {
            const max = Math.max(1, ...m.timeManagement.perQuestion.map((x) => x.timeSpentSec));
            return <li key={q.position}><span>Question {q.position}</span><i style={{ width: `${(q.timeSpentSec / max) * 100}%` }} /><code>{minutes(q.timeSpentSec)} · {q.attempts} attempt{q.attempts === 1 ? "" : "s"} · {q.status.toLowerCase()}</code></li>;
          })}</ul>
          <details className="stress-defs">
            <summary>How these are calculated ({m.policyVersion})</summary>
            <dl>{[...NAMES.map(([key, name]) => [name, m[key].definition]), ["Time management", m.timeManagement.definition]].map(([name, def]) => <div key={name}><dt>{name}</dt><dd>{def}</dd></div>)}</dl>
            {config.data?.notMeasured.map((line) => <p key={line} className="app-muted">{line}</p>)}
          </details>
        </>
      )}</Resource>
    </section>
  );
}
