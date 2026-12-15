import { useState } from "react";
import { Button } from "../../../ui";
import { fetchQuestions } from "../../../services/learning.ts";
import { movePick, picksProblem, type Pick } from "../logic.ts";
import { SearchBox } from "./Filters.tsx";
import { useLoad } from "./useLoad.ts";

/** Choose, order and score the problems of a contest. Search uses the public question list, so only problems people can see are offered. */
export function ProblemEditor({ picks, onChange, titles = {} }: { picks: Pick[]; onChange: (next: Pick[]) => void; titles?: Record<string, string> }) {
  const [needle, setNeedle] = useState("");
  const results = useLoad(needle.trim().length >= 2 ? () => fetchQuestions({ search: needle.trim() }) : null, [needle]);
  const problem = picksProblem(picks);
  const taken = new Set(picks.map((p) => p.questionSlug));
  const names = { ...titles, ...Object.fromEntries((results.data ?? []).map((q) => [q.slug, q.title])) };

  return (
    <div className="adm-section">
      <ol className="app-rows" aria-label="Contest problems">
        {picks.map((p, i) => (
          <li key={p.questionSlug}><div>
            <span>{i + 1}. {names[p.questionSlug] ?? p.questionSlug}<br /><small>{p.questionSlug}</small></span>
            <label className="app-select">Points<input type="number" min={1} max={1000} value={p.points} style={{ width: "5.5rem" }} onChange={(e) => onChange(picks.map((x, j) => (j === i ? { ...x, points: Number(e.target.value) } : x)))} /></label>
            <span className="adm-row">
              <Button variant="quiet" aria-label={`Move ${p.questionSlug} up`} disabled={i === 0} onClick={() => onChange(movePick(picks, i, -1))}>↑</Button>
              <Button variant="quiet" aria-label={`Move ${p.questionSlug} down`} disabled={i === picks.length - 1} onClick={() => onChange(movePick(picks, i, 1))}>↓</Button>
              <Button variant="quiet" aria-label={`Remove ${p.questionSlug}`} onClick={() => onChange(picks.filter((_, j) => j !== i))}>Remove</Button>
            </span>
          </div></li>
        ))}
      </ol>
      {picks.length === 0 && <p className="app-muted">No problems yet.</p>}
      {problem && picks.length > 0 && <p className="adm-note" role="status">{problem}</p>}
      <SearchBox value={needle} onChange={setNeedle} placeholder="Search problems to add (2+ letters)" />
      {results.failure && <p className="app-muted">{results.failure.message}</p>}
      {results.data && (results.data.length === 0 ? <p className="app-muted">No problem matches.</p> : (
        <ul className="app-rows" aria-label="Search results">{results.data.slice(0, 8).map((q) => (
          <li key={q.slug}><div><span>{q.title}<br /><small>{q.slug}</small></span><span className="adm-badge">{String(q.difficulty).toLowerCase()}</span>
            <Button disabled={taken.has(q.slug) || picks.length >= 20} onClick={() => onChange([...picks, { questionSlug: q.slug, points: 100 }])}>{taken.has(q.slug) ? "Added" : "Add"}</Button></div></li>
        ))}</ul>
      ))}
    </div>
  );
}
