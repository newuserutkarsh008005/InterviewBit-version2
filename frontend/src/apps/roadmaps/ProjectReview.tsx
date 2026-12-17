import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../../api.ts";
import { Button } from "../../ui";
import { getSubmission, listSubmissions, submitProject, type Submission, type Submissions } from "../../services/roadmaps.ts";
import { checkRepo, verdict } from "./logic.ts";
import { ProjectInterview } from "./ProjectInterview.tsx";

const POLL_MS = 3000;

/** Hand in a public GitHub repository for one project, and read the AI's marks against its rubric. Feedback only: nothing here opens a stage. */
export function ProjectReview({ slug, task }: { slug: string; task: string }) {
  const [data, setData] = useState<Submissions | null>(null);
  const [repo, setRepo] = useState("");
  const [site, setSite] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const load = () => listSubmissions(slug, task).then((d) => { if (alive.current) setData(d); }).catch(() => undefined);
  useEffect(() => { void load(); }, [slug, task]);

  // while a review runs, ask again every few seconds
  const running = data?.submissions.find((s) => s.status === "reviewing");
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => { getSubmission(running.id).then((s) => { if (alive.current && s.status !== "reviewing") void load(); }).catch(() => undefined); }, POLL_MS);
    return () => clearInterval(timer);
  }, [running?.id]);

  async function send(event: FormEvent) {
    event.preventDefault();
    const bad = checkRepo(repo);
    if (bad) return setProblem(bad);
    setProblem(""); setBusy(true);
    try { await submitProject(slug, task, repo.trim(), site.trim() || undefined); setRepo(""); setSite(""); await load(); }
    catch (error) { setProblem(error instanceof ApiError ? error.message : "Could not hand in the project. Try again."); }
    finally { if (alive.current) setBusy(false); }
  }

  if (!data) return null;
  const latest = data.submissions[0];
  return (
    <div className="rm-pr">
      {!data.available ? <p className="app-muted">AI project reviews are not switched on yet.</p> : running ? (
        <p role="status" className="rm-reviewing"><span className="rm-spin" aria-hidden="true" /> Reading your repository and marking it. This takes under a minute.</p>
      ) : (
        <form onSubmit={send} noValidate>
          <label className="rm-field">Public GitHub repository
            <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="https://github.com/you/project" maxLength={200} inputMode="url" autoComplete="off" spellCheck={false} />
          </label>
          <label className="rm-field">Live address <span className="app-muted">(optional)</span>
            <input value={site} onChange={(e) => setSite(e.target.value)} placeholder="https://you.github.io/project" maxLength={300} inputMode="url" autoComplete="off" spellCheck={false} />
          </label>
          {problem && <p className="app-alert" role="alert">{problem}</p>}
          <Button variant="primary" type="submit" disabled={busy || !repo.trim()}>{latest ? "Review again" : "Get AI review"}</Button>
          <p className="app-muted">Marks are feedback to help you improve. They never open a stage. One review per project a day, {data.limit} a day in all.</p>
        </form>
      )}
      {latest && latest.status !== "reviewing" && <Result sub={latest} />}
      {latest?.status === "done" && <ProjectInterview submissionId={latest.id} />}
    </div>
  );
}

function Result({ sub }: { sub: Submission }) {
  if (sub.status === "failed") return <p className="app-alert" role="alert">{sub.error ?? "The review could not be completed."}</p>;
  const total = sub.total ?? 0;
  return (
    <div className="rm-result-card" aria-live="polite">
      <div className="rm-score"><strong>{total}</strong><span>/100</span> <span className="app-muted">{verdict(total)}</span></div>
      {sub.summary && <p>{sub.summary}</p>}
      <ul className="rm-criteria">{sub.criteria?.map((c) => (
        <li key={c.criterion}>
          <div className="rm-crit-head"><span>{c.criterion}</span><span>{c.score}/{c.points}</span></div>
          <div className="rm-bar" role="img" aria-label={`${c.score} of ${c.points}`}><i style={{ width: `${c.points ? (c.score / c.points) * 100 : 0}%` }} /></div>
          <p className="app-muted">{c.reason}{c.file && <> <code>{c.file}</code></>}</p>
        </li>))}</ul>
      <p className="app-muted"><a href={sub.repoUrl} target="_blank" rel="noopener noreferrer">{sub.repoUrl.replace("https://", "")}</a></p>
    </div>
  );
}
