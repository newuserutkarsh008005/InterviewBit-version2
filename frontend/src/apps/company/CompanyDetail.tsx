import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { fetchQuestions, getCompany, getCompanyHistory, getReadiness } from "../../services/learning.ts";
import { Button, Icon } from "../../ui";
import { useShell } from "../context.ts";
import { beginInterview, day, useResource } from "../data.ts";
import { Difficulty, listKeys, Resource } from "../parts.tsx";
import { difficultyMix, displayName, filterQuestions, nextToPractice, stateOf, topicName, type SolveStatus, type StatusFilter } from "./model.ts";
import { loadPracticeStatus } from "./status.ts";

const STATE_LABEL = { solved: "Solved", attempted: "Attempted", new: "Not started", unknown: "" } as const;

/** One company's page: summary, readiness, the two main actions, the tagged problems and past interviews. */
export function CompanyDetail({ slug, fallbackName }: { slug: string; fallbackName?: string }) {
  const { user } = useShell();
  const navigate = useNavigate();
  const profile = useResource(`company:${slug}`, () => getCompany(slug), 5 * 60_000);
  const questions = useResource(`company-questions:${slug}`, () => fetchQuestions({ company: slug, sort: "rating" }), 5 * 60_000);
  const readiness = useResource(user ? `readiness:${slug}` : null, () => getReadiness(slug), 30_000);
  const history = useResource(user ? `company-history:${slug}` : null, () => getCompanyHistory(slug), 30_000);
  const progress = useResource(user ? `practice-status:${user.id}` : null, loadPracticeStatus, 60_000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [level, setLevel] = useState("all");
  const [state, setState] = useState<StatusFilter>("all");
  const status: SolveStatus | undefined = user ? progress.data : undefined;

  const start = async () => {
    setBusy(true); setError("");
    try { navigate(`/interviews/${await beginInterview({ mode: "COMPANY", companySlug: slug, durationSec: 3600 })}`); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <article className="co-detail" aria-live="polite">
      <Resource state={profile} label="company">{(p) => {
        const name = displayName(p.name ?? fallbackName, p.slug);
        const target = questions.data ? nextToPractice(questions.data, status) : undefined;
        return (
          <>
            <header className="co-hero">
              <Link className="co-back" to="/company"><span aria-hidden="true">←</span> All companies</Link>
              <div className="co-hero-main">
                <h2>{name}</h2>
                <p className="co-meta">
                  <span className="co-badge" data-large>{p.questionCount}</span> tagged problem{p.questionCount === 1 ? "" : "s"}
                  {difficultyMix(p.difficulties).map((d) => <span key={d.level} className="co-chip" data-level={d.level.toLowerCase()}>{d.count} {d.level.toLowerCase()}</span>)}
                </p>
              </div>
              <div className="co-actions">
                <Button variant="primary" disabled={busy || !user} onClick={() => void start()} icon="tutor">{busy ? "Creating…" : "Start interview"}</Button>
                {target
                  ? <Link className="os-button" data-variant="default" to={`/studio/${target.slug}`}><Icon name="code" />Practice questions</Link>
                  : <Button disabled icon="code">Practice questions</Button>}
              </div>
              {!user && <p className="app-muted">Sign in to start a {name} interview and to see your readiness.</p>}
              {user && <p className="co-hint">A {name} interview is 60 minutes of this company’s tagged problems. Practice opens {target ? (stateOf(status, target.slug) === "solved" ? "the first problem" : "your next unsolved problem") : "the problem list"} in Code Studio.</p>}
              {error && <p className="app-alert" role="alert">{error}</p>}
            </header>

            {user && (
              <section className="co-card" aria-label="Readiness">
                <Resource state={readiness} label="readiness">{(r) => (
                  <>
                    <div className="co-readiness">
                      <div className="co-ring" role="img" aria-label={`Readiness ${r.score} percent`} style={{ ["--pct" as string]: `${r.score}%` }}><strong>{r.score}<small>%</small></strong></div>
                      <div className="co-stats">
                        <h3>Readiness</h3>
                        <dl>
                          <div><dt>Solved</dt><dd>{r.solved}</dd></div>
                          <div><dt>Attempted</dt><dd>{r.attempted}</dd></div>
                          <div><dt>Tagged</dt><dd>{r.total}</dd></div>
                        </dl>
                      </div>
                    </div>
                    {r.topics.length > 0 && (
                      <>
                        <h4>By topic</h4>
                        <ul className="co-topics">
                          {r.topics.map((t) => (
                            <li key={t.topic}>
                              <span>{topicName(p.topics, t.topic)}</span>
                              <div className="co-bar" role="img" aria-label={`${t.solved} of ${t.total} solved`}><i style={{ width: `${t.score}%` }} /></div>
                              <code>{t.solved}/{t.total}</code>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                    <p className="app-muted">{r.definition}. This is a count of solved tagged problems, not a prediction of an interview result.</p>
                  </>
                )}</Resource>
              </section>
            )}

            <section className="co-card" aria-label="Tagged problems">
              <div className="co-list-head">
                <h3>Tagged problems</h3>
                <div className="co-filters">
                  <label className="app-select">Difficulty<select value={level} onChange={(e) => setLevel(e.target.value)}><option value="all">Any</option>{difficultyMix(p.difficulties).map((d) => <option key={d.level} value={d.level}>{d.level.charAt(0) + d.level.slice(1).toLowerCase()}</option>)}</select></label>
                  {user && <label className="app-select">Progress<select value={state} onChange={(e) => setState(e.target.value as StatusFilter)}><option value="all">Any</option><option value="solved">Solved</option><option value="attempted">Attempted</option><option value="new">Not started</option></select></label>}
                </div>
              </div>
              <Resource state={questions} label="problems">{(list) => {
                const items = filterQuestions(list, level, state, status);
                return (
                  <>
                    <p className="app-muted" role="status">{items.length} of {list.length} problems{user && status && !status.complete ? ` · progress is from your ${status.read} most recent graded submissions, so older work may show as unknown` : ""}</p>
                    {items.length === 0 ? <p className="app-muted">No problem matches these filters.</p> : (
                      <ul className="app-rows co-questions" onKeyDown={listKeys}>
                        {items.map((q) => {
                          const s = user ? stateOf(status, q.slug) : "unknown";
                          return (
                            <li key={q.slug}>
                              <Link to={`/studio/${q.slug}`}>
                                <span className="co-qtitle">{q.title}<small>{q.topic?.name}</small></span>
                                <Difficulty level={q.difficulty} />
                                {user ? <em className="co-state" data-state={s}>{STATE_LABEL[s]}</em> : <span />}
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </>
                );
              }}</Resource>
            </section>

            {user && history.data && history.data.length > 0 && (
              <section className="co-card" aria-label="Your interviews">
                <h3>Your {name} interviews</h3>
                <ul className="app-rows">{history.data.map((h) => <li key={h.interviewId}><Link to={`/interviews/${h.interviewId}`}><span>{day(h.createdAt)}</span><small>{h.status.toLowerCase()}</small><time>{h.solved}/{h.questions} solved</time></Link></li>)}</ul>
              </section>
            )}
          </>
        );
      }}</Resource>
    </article>
  );
}
