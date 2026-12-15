import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { createPracticeSession, getInsights, getTopics } from "../services/learning.ts";
import { getPath, getRecommendations, getRevision, markRevised, reasonParts, type PathStep } from "../services/intelligence.ts";
import { Button } from "../ui";
import { forget, useResource } from "./data.ts";
import { Difficulty, Resource } from "./parts.tsx";
import { nameMap } from "./skills.ts";

/** Next steps the server chose, each with the server's own reason. Nothing here ranks or scores anything. */
export function Recommendations({ limitRevision = 5 }: { limitRevision?: number }) {
  const navigate = useNavigate();
  const recs = useResource("recommendations", getRecommendations, 60_000);
  const insights = useResource("insights", getInsights, 60_000);
  const tree = useResource("topics", getTopics, 10 * 60_000);
  const revision = useResource("revision", getRevision, 60_000);
  const path = useResource("learning-path", getPath, 60_000);
  const [allSteps, setAllSteps] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const revised = async (slug: string) => {
    setBusy(`rev:${slug}`); setError("");
    try { await markRevised(slug); forget("revision"); revision.reload(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(""); }
  };
  const name = nameMap(tree.data ?? []);
  const session = async (level: string, slug: string) => {
    setBusy(`${level}:${slug}`); setError("");
    try { const created = await createPracticeSession(level === "pattern" ? { pattern: slug } : { topic: slug }); forget("practice-sessions"); navigate(`/adaptive/session/${created.id}`); }
    catch (e) { setError((e as Error).message); setBusy(""); }
  };
  return (
    <div className="recs">
      {error && <p className="app-alert" role="alert">{error}</p>}
      <Resource state={recs} label="recommendations">{(r) => (
        <>
          <section aria-labelledby="rec-focus">
            <h2 id="rec-focus">Where the server says to focus</h2>
            {r.focusAreas.length === 0
              ? <p className="app-muted">No topic or pattern is below the weakness line yet. A weakness needs evidence: attempted questions that mostly went unsolved.</p>
              : <ul className="app-rows">{r.focusAreas.map((f) => (
                <li key={`${f.level}:${f.name}`}><div><span>{name(f.name)} <small>{f.level}</small></span><small>{f.evidence}</small>
                  <Button variant="quiet" disabled={!!busy} onClick={() => void session(f.level, f.name)}>{busy === `${f.level}:${f.name}` ? "Creating…" : "Practise it"}</Button></div></li>
              ))}</ul>}
          </section>
          <section aria-labelledby="rec-next">
            <h2 id="rec-next">Recommended problems</h2>
            <p className="app-muted">Order: problems you have not seen, then those in weak areas, then closest to your target rating of {r.targetRating} ({r.policy}). The reason under each problem is the server's own.</p>
            {r.questions.length === 0 ? <p className="app-muted">Nothing to recommend: every problem in the bank is solved.</p> : (
              <>
                <p className="app-muted">Difficulty of this set: {(["EASY", "MEDIUM", "HARD"] as const).map((d) => `${r.questions.filter((q) => q.difficulty === d).length} ${d.toLowerCase()}`).join(", ")}.</p>
                <ol className="recs-list">{r.questions.map((q) => (
                  <li key={q.slug}>
                    <div><Link to={`/studio/${q.slug}`}>{q.title}</Link> <Difficulty level={q.difficulty} /><small>{q.topic?.name} · rated {q.rating}</small></div>
                    <ul className="recs-why" aria-label={`Why ${q.title}`}>{reasonParts(q.reason, r.targetRating).map((p) => <li key={p}>{p}</li>)}</ul>
                  </li>
                ))}</ol>
              </>
            )}
          </section>
        </>
      )}</Resource>
      <section aria-labelledby="rec-path">
        <h2 id="rec-path">Learning path</h2>
        <Resource state={path} label="learning path">{(p) => p.steps.length === 0
          ? <p className="app-muted">Nothing left on the path: every pattern in the bank is fully solved.</p>
          : (
            <>
              <p className="app-muted">{p.order} ({p.policy}). Each step lists the next problems the server would pick for that pattern.</p>
              <ol className="recs-path">{(allSteps ? p.steps : p.steps.slice(0, 5)).map((step: PathStep) => (
                <li key={step.pattern.slug} data-status={step.status}>
                  <div className="recs-path-head"><strong>{step.pattern.name}</strong> <span className="recs-status" data-status={step.status}>{step.status === "weak" ? "needs work" : step.status === "new" ? "not tried" : "in progress"}</span><small>{step.evidence} · {step.remaining} unsolved</small></div>
                  <ul className="recs-next">{step.nextQuestions.map((q) => <li key={q.slug}><Link to={`/studio/${q.slug}`}>{q.title}</Link> <Difficulty level={q.difficulty} />{q.rating !== null && <small> rated {q.rating}</small>}</li>)}</ul>
                  <Button variant="quiet" disabled={!!busy} onClick={() => void session("pattern", step.pattern.slug)}>{busy === `pattern:${step.pattern.slug}` ? "Creating…" : "Practise this pattern"}</Button>
                </li>
              ))}</ol>
              {p.steps.length > 5 && <Button variant="quiet" onClick={() => setAllSteps(!allSteps)}>{allSteps ? "Show fewer steps" : `Show all ${p.steps.length} steps`}</Button>}
            </>
          )}</Resource>
      </section>
      <section aria-labelledby="rec-revision">
        <h2 id="rec-revision">Revision</h2>
        <Resource state={revision} label="revision queue">{(r) => (
          <>
            <p className="app-muted">A solved problem comes due again {r.intervalsDays.join(", ")} days after you last solved or revised it ({r.policy}). The intervals are fixed; there is no forgetting model.</p>
            {r.due.length === 0 ? <p className="app-muted">Nothing is due for revision.</p> : (
              <ul className="app-rows" aria-label="Due for revision">{r.due.slice(0, limitRevision).map((d) => (
                <li key={d.slug}><div><Link to={`/studio/${d.slug}`}>{d.title}</Link><small>{d.overdueDays > 0 ? `${d.overdueDays} day${d.overdueDays === 1 ? "" : "s"} overdue` : "due today"} · revised {d.revisions} time{d.revisions === 1 ? "" : "s"}</small>
                  <Button variant="quiet" disabled={!!busy} onClick={() => void revised(d.slug)}>{busy === `rev:${d.slug}` ? "Saving…" : "Mark as revised"}</Button></div></li>
              ))}</ul>
            )}
            {r.due.length > limitRevision && <p className="app-muted">{r.due.length - limitRevision} more due.</p>}
            {r.upcoming.length > 0 && <p className="app-muted">Next due: {r.upcoming[0]!.title} on {new Date(r.upcoming[0]!.dueAt).toLocaleDateString()}.</p>}
          </>
        )}</Resource>
        <Resource state={insights} label="weak areas">{(i) => i.revision.length === 0 ? null : (
          <>
            <h3>Areas with unsolved attempts</h3>
            <p className="app-muted">Topics and patterns with at least one attempted question you have not solved, lowest solve rate first.</p>
            <ul className="app-rows">{i.revision.slice(0, limitRevision).map((g) => (
              <li key={`${g.level}:${g.name}`}><div><span>{name(g.name)} <small>{g.level}</small></span><small>{g.solved} of {g.attempted} solved</small>
                <Button variant="quiet" disabled={!!busy} onClick={() => void session(g.level, g.name)}>{busy === `${g.level}:${g.name}` ? "Creating…" : "Start revision session"}</Button></div></li>
            ))}</ul>
          </>
        )}</Resource>
      </section>
    </div>
  );
}
