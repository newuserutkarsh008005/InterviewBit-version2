import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { createPracticeSession, endPracticeSession, getMetadata, getPracticeSession, getTopics, listPracticeSessions, nextPractice, practiceStatistics, practiceSubmissions, practiceSubmit, type PracticeSession, type QuestionFilters, type Submission } from "../services/learning.ts";
import { reasonParts } from "../services/intelligence.ts";
import { Button, EmptyState, Loading } from "../ui";
import { day, useQuestion, useResource, useViewState } from "./data.ts";
import { forget } from "./data.ts";
import { App, Difficulty, listKeys, Resource, SignedIn, SignedInUnless, verdictLabel } from "./parts.tsx";
import { ProblemPane, inputHintOf, Workspace } from "./ProblemPane.tsx";
import { Recommendations } from "./Recommendations.tsx";
import { Workbench, type Runner } from "./Workbench.tsx";

export default function Practice() {
  const { id, topic } = useParams();
  return id ? <Session key={id} id={id} /> : <Home seedTopic={topic} />;
}

const describe = (filters: QuestionFilters | null) => {
  const parts = Object.entries(filters ?? {}).filter(([, v]) => v).map(([k, v]) => `${k}: ${String(v).toLowerCase()}`);
  return parts.length ? parts.join(", ") : "whole bank";
};

function Home({ seedTopic }: { seedTopic?: string }) {
  const navigate = useNavigate();
  const [filters, setFilters] = useViewState<QuestionFilters>("practice-filters", {});
  const effective = seedTopic && !filters.topic ? { ...filters, topic: seedTopic } : filters;
  const topics = useResource("topics", getTopics, 10 * 60_000);
  const meta = useResource("metadata", getMetadata, 10 * 60_000);
  const sessions = useResource("practice-sessions", listPracticeSessions, 15_000);
  const stats = useResource("practice-stats", practiceStatistics, 30_000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const topic = (Array.isArray(topics.data) ? topics.data : []).find((t) => t.slug === effective.topic);
  const start = async () => {
    setBusy(true); setError("");
    try { const created = await createPracticeSession(effective); forget("practice-sessions"); navigate(`/adaptive/session/${created.id}`); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const open = sessions.data?.items.find((s) => s.status === "ACTIVE");
  return (
    <App name="adaptive" title="Adaptive Practice" meta="Unrated practice on problems chosen for you. Nothing here changes your interview rating.">
      <SignedIn what="Practice sessions">
        <div className="lab">
          {open && <p className="app-notice">You have an active session ({describe(open.filters)}). <Link to={`/adaptive/session/${open.id}`}>Continue it</Link></p>}
          <fieldset className="prac-form">
            <legend>New session</legend>
            <label className="app-select">Topic<select value={effective.topic ?? ""} onChange={(e) => setFilters({ ...filters, topic: e.target.value || undefined, subtopic: undefined, pattern: undefined })}><option value="">Any</option>{(Array.isArray(topics.data) ? topics.data : []).map((t) => <option key={t.slug} value={t.slug}>{t.name} ({t.count})</option>)}</select></label>
            <label className="app-select">Subtopic<select value={effective.subtopic ?? ""} disabled={!topic} onChange={(e) => setFilters({ ...effective, subtopic: e.target.value || undefined })}><option value="">Any</option>{topic?.subtopics.map((s) => <option key={s.slug} value={s.slug}>{s.name} ({s.count})</option>)}</select></label>
            <label className="app-select">Pattern<select value={effective.pattern ?? ""} onChange={(e) => setFilters({ ...effective, pattern: e.target.value || undefined })}><option value="">Any</option>{(topic ? topic.patterns : (Array.isArray(topics.data) ? topics.data : []).flatMap((t) => t.patterns)).map((p) => <option key={p.slug} value={p.slug}>{p.name} ({p.count})</option>)}</select></label>
            <label className="app-select">Difficulty<select value={effective.difficulty ?? ""} onChange={(e) => setFilters({ ...effective, difficulty: (e.target.value || undefined) as QuestionFilters["difficulty"] })}><option value="">Any</option><option value="EASY">Easy</option><option value="MEDIUM">Medium</option><option value="HARD">Hard</option></select></label>
            {!!meta.data?.companies?.length && <label className="app-select">Company<select value={effective.company ?? ""} onChange={(e) => setFilters({ ...effective, company: e.target.value || undefined })}><option value="">Any</option>{meta.data.companies.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>}
            <Button variant="primary" disabled={busy} onClick={() => void start()}>{busy ? "Creating…" : "Start practice session"}</Button>
          </fieldset>
          <details className="prac-recs"><summary>Recommended for you</summary><Recommendations limitRevision={3} /></details>
          {error && <p className="app-alert" role="alert">{error}</p>}
          {stats.data && (
            <dl className="dash-figures">
              <div><dt>Problems attempted</dt><dd>{stats.data.questionsAttempted}</dd></div>
              <div><dt>Solved</dt><dd>{stats.data.questionsSolved}</dd></div>
              <div><dt>Graded submissions</dt><dd>{stats.data.officialSubmissions}</dd></div>
              <div><dt>Acceptance</dt><dd>{stats.data.accuracy === null ? "None yet" : `${Math.round(stats.data.accuracy * 100)}%`}</dd></div>
            </dl>
          )}
          <p className="app-muted">Need a timed, rated session? Open <Link to="/interview">Interview</Link>.</p>
          <h2>Previous sessions</h2>
          <Resource state={sessions} label="sessions">{(page) => page.items.length === 0 ? <p className="app-muted">No practice sessions yet.</p> : (
            <ul className="app-rows" onKeyDown={listKeys}>{page.items.map((s) => <li key={s.id}><Link to={`/adaptive/session/${s.id}`}><span>{describe(s.filters)}</span><small>{s.status.toLowerCase()}</small><time dateTime={s.createdAt}>{day(s.createdAt)}</time></Link></li>)}</ul>
          )}</Resource>
        </div>
      </SignedIn>
    </App>
  );
}

type SessionView = { slug: string; visited: string[]; confirmEnd: boolean };

function Session({ id }: { id: string }) {
  const [view, setView] = useViewState<SessionView>(`practice:${id}`, { slug: "", visited: [], confirmEnd: false });
  const session = useResource(`psession:${id}`, () => getPracticeSession(id), 0);
  const filters = session.data?.filters ?? {};
  const recs = useResource(session.data?.status === "ACTIVE" ? `psession-recs:${id}` : null, () => nextPractice(filters, 10), 0);
  const queue = recs.data?.questions ?? [];
  const slugs = [...new Set([...view.visited, ...queue.map((q) => q.slug)])];
  const current = view.slug || slugs[0] || "";
  // the problem on screen stays in the session's list even after solving it drops it from the recommendations
  useEffect(() => { if (current && !view.visited.includes(current)) setView({ ...view, slug: current, visited: [...view.visited, current] }); }, [current, view.visited.length]);
  const question = useQuestion(current || null);
  const subs = session.data?.submissions ?? [];
  const outcomeOf = (slug: string) => {
    const rows = subs.filter((s) => s.questionSlug === slug && s.kind === "SUBMIT" && s.status === "COMPLETED");
    return rows.some((s) => s.verdict === "ACCEPTED") ? "solved" : rows.length ? "attempted" : "new";
  };
  const go = (slug: string) => setView({ ...view, slug, visited: view.visited.includes(slug) ? view.visited : [...view.visited, slug], confirmEnd: false });
  const move = (by: number) => { const at = slugs.indexOf(current); const next = slugs[at + by]; if (next) go(next); };
  const [ending, setEnding] = useState("");
  const end = async () => {
    try { await endPracticeSession(id); forget("practice-sessions"); session.reload(); setView({ ...view, confirmEnd: false }); } catch (e) { setEnding((e as Error).message); }
  };
  const active = session.data?.status === "ACTIVE";
  const solvedCount = slugs.filter((s) => outcomeOf(s) === "solved").length;

  const runner: Runner = {
    tests: ({ language, sourceCode, key }) => practiceSubmit(current, id, { language, sourceCode, kind: "RUN", idempotencyKey: key }),
    submit: ({ language, sourceCode, key }) => practiceSubmit(current, id, { language, sourceCode, kind: "SUBMIT", idempotencyKey: key }),
  };

  return (
    <App name="adaptive" title="Practice session" meta={session.data ? `${describe(session.data.filters)} · ${session.data.status.toLowerCase()}` : undefined}
      actions={<><Link className="os-button" data-variant="quiet" to="/adaptive">All sessions</Link>{active && (view.confirmEnd
        ? <><Button variant="danger" onClick={() => void end()}>End session</Button><Button variant="quiet" onClick={() => setView({ ...view, confirmEnd: false })}>Keep going</Button></>
        : <Button onClick={() => setView({ ...view, confirmEnd: true })}>Finish session</Button>)}</>}>
      <SignedInUnless keep={session.data !== undefined} what="Practice sessions">
        <Resource state={session} label="session">{(data) => (
          <>
            {ending && <p className="app-alert" role="alert">{ending}</p>}
            {!active ? <Summary session={data} /> : (
              <>
                <div className="prac-bar">
                  <Button variant="quiet" onClick={() => move(-1)} disabled={slugs.indexOf(current) <= 0} aria-label="Previous problem">‹ Previous</Button>
                  <ol className="prac-pills" aria-label="Problems in this session" onKeyDown={listKeys}>{slugs.map((slug, i) => (
                    <li key={slug}><button type="button" aria-current={slug === current ? "true" : undefined} data-outcome={outcomeOf(slug)} onClick={() => go(slug)} title={queue.find((q) => q.slug === slug)?.title ?? slug}>{i + 1}</button></li>
                  ))}</ol>
                  <Button variant="quiet" onClick={() => move(1)} disabled={slugs.indexOf(current) >= slugs.length - 1} aria-label="Next problem">Next ›</Button>
                  <span className="app-muted" role="status">{solvedCount} of {slugs.length} solved</span>
                </div>
                {!current ? (recs.loading || recs.data === undefined ? <Loading label="Choosing problems" /> : recs.error ? <EmptyState tone="error" icon="alert" title="Could not choose problems" description={recs.error} action={<Button onClick={recs.reload}>Try again</Button>} /> : <EmptyState icon="inbox" title="No unsolved problems match" description="You have solved everything these filters match, or the bank has nothing for them." action={<Link className="os-button" to="/adaptive">Change filters</Link>} />) : (
                  <Workspace problem={!question.data ? <Loading label="Loading problem" /> : <>
                    <p className="app-muted"><Difficulty level={question.data.difficulty} /> {question.data.topic?.name}{queue.find((q) => q.slug === current) ? ` · why this problem: ${reasonText(queue.find((q) => q.slug === current)!.reason)}` : ""}</p>
                    <ProblemPane question={question.data} />
                  </>}>
                    <Workbench key={current} draftId={question.data ? `practice:${current}` : undefined} draftLabel={question.data?.title ?? ""} title={question.data?.title ?? "Problem"} starterCode={question.data?.starterCode} inputHint={inputHintOf(question.data)}
                      runner={runner} judgedOnly onDone={(kind) => { if (kind === "submit") { session.reload(); recs.reload(); } }}
                      history={{ key: `${id}:${current}`, load: async () => (await practiceSubmissions({ questionSlug: current, sessionId: id })).items }} />
                  </Workspace>
                )}
              </>
            )}
          </>
        )}</Resource>
      </SignedInUnless>
    </App>
  );
}

const reasonText = (reason: unknown) => {
  const parts = reasonParts(reason).map((p) => p.charAt(0).toLowerCase() + p.slice(1));
  return parts.length ? parts.join("; ") : "closest to your current level";
};

function Summary({ session }: { session: PracticeSession }) {
  const subs = session.submissions ?? [];
  const graded = subs.filter((s) => s.kind === "SUBMIT" && s.status === "COMPLETED");
  const bySlug = new Map<string, Submission[]>();
  for (const s of graded) bySlug.set(s.questionSlug ?? "", [...(bySlug.get(s.questionSlug ?? "") ?? []), s]);
  const solved = [...bySlug.values()].filter((rows) => rows.some((s) => s.verdict === "ACCEPTED")).length;
  return (
    <section className="prac-summary" aria-label="Session summary">
      <h2>Session ended {session.endedAt ? day(session.endedAt) : ""}</h2>
      <dl className="dash-figures">
        <div><dt>Problems tried</dt><dd>{bySlug.size}</dd></div><div><dt>Solved</dt><dd>{solved}</dd></div>
        <div><dt>Graded submissions</dt><dd>{graded.length}</dd></div><div><dt>Runs</dt><dd>{subs.filter((s) => s.kind === "RUN").length}</dd></div>
      </dl>
      {bySlug.size === 0 ? <p className="app-muted">No graded submissions were made in this session.</p> : (
        <ul className="app-rows">{[...bySlug].map(([slug, rows]) => <li key={slug}><Link to={`/studio/${slug}`}><span>{slug}</span><small>{rows.length} submission{rows.length > 1 ? "s" : ""} · latest {verdictLabel(rows[0]!.verdict)}</small><time>{rows.some((s) => s.verdict === "ACCEPTED") ? "solved" : "unsolved"}</time></Link></li>)}</ul>
      )}
      <Link className="os-button" data-variant="primary" to="/adaptive">Start another session</Link>
    </section>
  );
}
