import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { fetchQuestions, getCompany, getCompanyHistory, getReadiness, listCompanies } from "../services/learning.ts";
import { Button, EmptyState } from "../ui";
import { useShell } from "./context.ts";
import { beginInterview, day, useResource } from "./data.ts";
import { App, Difficulty, listKeys, Resource, Unavailable } from "./parts.tsx";

export default function CompanyLab() {
  const { slug } = useParams();
  const companies = useResource("companies", listCompanies, 5 * 60_000);
  return (
    <App name="company" title="Company Lab" meta="Built only from company tags on stored questions. No frequency figures or interview experiences are published.">
      <Resource state={companies} label="companies">{(rows) => rows.length === 0 ? (
        <Unavailable icon="company" title="Company preparation is not available yet" missing="No question in the bank carries a company tag, so there is nothing honest to show per company. This page fills in by itself when tagged questions are published.">
          <Link className="os-button" to="/questions">Browse the whole question bank</Link>
        </Unavailable>
      ) : (
        <div className="app-split">
          <ul className="app-list" aria-label="Companies" onKeyDown={listKeys}>{rows.map((c) => <li key={c.slug}><Link to={`/company/${c.slug}`} aria-current={c.slug === slug ? "true" : undefined}><span>{c.slug}</span><code>{c.questionCount}</code></Link></li>)}</ul>
          {slug ? <Profile key={slug} slug={slug} /> : <EmptyState icon="company" title="Choose a company" description="See how many tagged problems exist and how ready you are." />}
        </div>
      )}</Resource>
    </App>
  );
}

function Profile({ slug }: { slug: string }) {
  const { user } = useShell();
  const navigate = useNavigate();
  const profile = useResource(`company:${slug}`, () => getCompany(slug), 5 * 60_000);
  const questions = useResource(`company-questions:${slug}`, () => fetchQuestions({ company: slug, sort: "rating" }), 5 * 60_000);
  const readiness = useResource(user ? `readiness:${slug}` : null, () => getReadiness(slug), 30_000);
  const history = useResource(user ? `company-history:${slug}` : null, () => getCompanyHistory(slug), 30_000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const start = async () => {
    setBusy(true); setError("");
    try { navigate(`/interviews/${await beginInterview({ mode: "COMPANY", companySlug: slug, durationSec: 3600 })}`); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <article className="app-detail">
      <Resource state={profile} label="company">{(p) => (
        <>
          <h2>{p.slug}</h2>
          <p className="app-muted">{p.questionCount} tagged problem{p.questionCount === 1 ? "" : "s"} · {Object.entries(p.difficulties).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(", ")}</p>
          {user ? (
            <section aria-label="Readiness">
              <h3>Your readiness</h3>
              <Resource state={readiness} label="readiness">{(r) => (
                <>
                  <p><strong className="co-score">{r.score}%</strong> {r.solved} of {r.total} tagged problems solved, {r.attempted} attempted.</p>
                  <ul className="ana-bars">{r.topics.map((t) => <li key={t.topic}><span>{t.topic}</span><i style={{ width: `${t.score}%` }} /><code>{t.solved}/{t.total}</code></li>)}</ul>
                  <p className="app-muted">{r.definition}. This is a count of solved tagged problems, not a prediction of an interview result.</p>
                </>
              )}</Resource>
            </section>
          ) : <p className="app-muted">Sign in to see your readiness for {p.slug}.</p>}
          <div className="os-row"><Button variant="primary" disabled={busy || !user} onClick={() => void start()}>{busy ? "Creating…" : `Start a ${p.slug} interview`}</Button>{!user && <span className="app-muted">Sign in to start.</span>}</div>
          {error && <p className="app-alert" role="alert">{error}</p>}
          <h3>Tagged problems</h3>
          <Resource state={questions} label="problems">{(list) => (
            <ul className="app-rows" onKeyDown={listKeys}>{list.map((q) => <li key={q.slug}><Link to={`/studio/${q.slug}`}><span>{q.title}</span><Difficulty level={q.difficulty} /><small>{q.topic?.name}</small></Link></li>)}</ul>
          )}</Resource>
          {user && history.data && history.data.length > 0 && <><h3>Your {p.slug} interviews</h3><ul className="app-rows">{history.data.map((h) => <li key={h.interviewId}><Link to={`/interviews/${h.interviewId}`}><span>{day(h.createdAt)}</span><small>{h.status.toLowerCase()}</small><time>{h.solved}/{h.questions} solved</time></Link></li>)}</ul></>}
        </>
      )}</Resource>
    </article>
  );
}
