import { useCallback, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, EmptyState } from "../../ui";
import { getMode, getSkill, listModes, listPapers, startTest } from "../../services/modes.ts";
import { day, forget, minutes, useResource } from "../data.ts";
import { App, Resource, SignedIn } from "../parts.tsx";
import { useShell } from "../context.ts";
import { accuracy, bySection } from "./logic.ts";
import { Practice } from "./Practice.tsx";
import { TestResult, TestRun } from "./Test.tsx";
import "./modes.css";

/** /modes, /modes/:mode, /modes/:mode/skills/:skill, /modes/:mode/tests, /modes/:mode/sessions/:id[/result] */
export default function Modes() {
  const [mode, view, id, sub] = (useParams()["*"] ?? "").split("/").filter(Boolean);
  const title = mode ? mode.charAt(0).toUpperCase() + mode.slice(1) : "Modes";
  const crumbs = mode && <nav className="modes-crumbs" aria-label="Breadcrumb"><Link to="/modes">All modes</Link>{view && <Link to={`/modes/${mode}`}>{title}</Link>}{view === "sessions" && <Link to={`/modes/${mode}/tests`}>Tests</Link>}</nav>;
  return (
    <App name="modes" title={title} meta={mode ? undefined : "Choose what to prepare for"}>
      <SignedIn what="Your learning modes">
        {crumbs}
        {!mode ? <Picker />
          : view === "skills" && id ? <SkillPage mode={mode} skill={id} />
          : view === "tests" ? <Tests mode={mode} />
          : view === "sessions" && id && sub === "result" ? <TestResult id={id} />
          : view === "sessions" && id ? <Run mode={mode} id={id} />
          : <Home mode={mode} />}
      </SignedIn>
    </App>
  );
}

const useOwn = () => useShell().user?.id;

function Picker() {
  const user = useOwn();
  const modes = useResource(user ? `modes:${user}` : null, listModes);
  return (
    <Resource state={modes} label="modes">{(list) => (
      <ul className="modes-grid">
        <li><Link to="/questions"><strong>DSA</strong><span className="app-muted">Coding problems, interviews and contests</span></Link></li>
        {list.map((m) => (
          <li key={m.slug}><Link to={`/modes/${m.slug}`}>
            <strong>{m.name}{!m.enabled && " (not open yet)"}</strong>
            <span className="app-muted">{m.total ? `${m.attempted} of ${m.total} tried · rating ${m.rating}` : "No questions yet"}</span>
          </Link></li>
        ))}
      </ul>
    )}</Resource>
  );
}

function Home({ mode }: { mode: string }) {
  const user = useOwn();
  const data = useResource(user ? `modes:${user}:${mode}` : null, () => getMode(mode), 5_000);
  return (
    <Resource state={data} label="this mode">{(m) => (
      <>
        <div className="modes-row"><p>Rating <strong>{m.rating}</strong></p><Link className="os-button" data-variant="primary" to={`/modes/${mode}/tests`}>Mock tests and company papers</Link></div>
        {!m.skills.length && <EmptyState icon="inbox" title="No questions yet" description="Questions for this mode have not been published." />}
        {bySection(m.skills).map((group) => (
          <section key={group.section} aria-label={group.section}>
            <h2>{group.section}</h2>
            <ul className="app-rows">
              {group.skills.map((s) => <li key={s.slug}><Link to={`/modes/${mode}/skills/${s.slug}`}><span>{s.name}</span><small>{s.attempted} of {s.total} tried</small><small>{accuracy(s.correct, s.attempted)} first-try</small></Link></li>)}
            </ul>
          </section>
        ))}
      </>
    )}</Resource>
  );
}

function SkillPage({ mode, skill }: { mode: string; skill: string }) {
  const user = useOwn();
  const data = useResource(user ? `modes:${user}:${mode}:${skill}` : null, () => getSkill(mode, skill), 5 * 60_000);
  // the lists and ratings elsewhere are stale after an answer; this screen keeps its own questions
  const answered = useCallback(() => { forget(`modes:${user}:${mode}:`); forget(`modes:${user}`); }, [user, mode]);
  const [kept, setKept] = useState(data.data);
  if (data.data && data.data !== kept && data.data.slug === skill) setKept(data.data);
  return <Resource state={{ ...data, data: data.data ?? (kept?.slug === skill ? kept : undefined) }} label="this topic">{(s) => <><h2 className="modes-topic">{s.name}</h2><Practice key={s.slug} skill={s} onAnswered={answered} /></>}</Resource>;
}

function Tests({ mode }: { mode: string }) {
  const user = useOwn(), navigate = useNavigate();
  const data = useResource(user ? `modes:${user}:${mode}:tests` : null, () => listPapers(mode), 2_000);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const start = async (paper: string) => {
    setBusy(true); setError("");
    try { const session = await startTest(paper); forget(`modes:${user}:${mode}:tests`); navigate(`/modes/${mode}/sessions/${session.id}`); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <Resource state={data} label="tests">{({ openSessionId, papers }) => (
      <>
        {openSessionId && <p className="app-notice">You have a test running. <Link to={`/modes/${mode}/sessions/${openSessionId}`}>Continue it</Link></p>}
        {error && <p className="app-alert" role="alert">{error}</p>}
        {!papers.length && <EmptyState icon="inbox" title="No tests yet" description="Mock tests have not been published for this mode." />}
        {papers.map((p) => (
          <article key={p.id} className="modes-card">
            <h2>{p.title}</h2>
            {p.company && <p className="app-muted">Practice paper in the style of {p.company}</p>}
            <p className="app-muted">{p.sections.map((s) => `${s.name}: ${s.questions} questions, ${minutes(s.durationSec)}`).join(" · ")}{p.negativeMarking ? " · negative marking" : ""}</p>
            <div className="modes-row">
              <Button variant="primary" disabled={busy || Boolean(openSessionId)} onClick={() => void start(p.id)}>Start test</Button>
              {p.past.map((s) => <Link key={s.id} to={`/modes/${mode}/sessions/${s.id}/result`}>{s.finishedAt ? day(s.finishedAt) : "Past"}: {s.score}</Link>)}
            </div>
            <p className="app-muted">The timer keeps running if you close the window.</p>
          </article>
        ))}
      </>
    )}</Resource>
  );
}

function Run({ mode, id }: { mode: string; id: string }) {
  const user = useOwn(), navigate = useNavigate();
  const finished = useCallback(() => { forget(`modes:${user}`); navigate(`/modes/${mode}/sessions/${id}/result`, { replace: true }); }, [user, mode, id, navigate]);
  return <TestRun key={id} id={id} onFinished={finished} />;
}
