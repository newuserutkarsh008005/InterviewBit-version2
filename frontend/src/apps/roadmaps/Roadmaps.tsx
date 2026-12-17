import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Button, EmptyState, Icon } from "../../ui";
import { useResource } from "../data.ts";
import { App, Resource, SignedIn } from "../parts.tsx";
import { enroll, getRoadmap, getStage, listRoadmaps, startJumpTest, startStageTest, submitTest, type StageDetail, type TestResult, type TestRun } from "../../services/roadmaps.ts";
import { nextStage, STATUS_TEXT, summary, waitText } from "./logic.ts";
import { RoadmapGraph } from "./RoadmapGraph.tsx";
import { ResourceLink } from "./ResourceLink.tsx";
import { TopicList } from "./TopicList.tsx";
import { ProjectReview } from "./ProjectReview.tsx";
import "./roadmaps.css";

const base = "/roadmaps";

export default function Roadmaps() {
  const { slug, stage } = useParams();
  return (
    <App name="roadmaps" title="Roadmaps" meta="Guided paths with a short test at every stage. Pass a stage's test to open the next one.">
      <SignedIn what="your roadmaps">
        {!slug ? <List /> : !stage ? <Map slug={slug} /> : <Stage slug={slug} stage={stage} />}
      </SignedIn>
    </App>
  );
}

function List() {
  const state = useResource("roadmaps", listRoadmaps, 10_000);
  return (
    <Resource state={state} label="roadmaps">
      {(items) => items.length === 0
        ? <EmptyState icon="inbox" title="No roadmaps yet" description="Roadmaps appear here once they are added." />
        : <ul className="rm-grid">{items.map((r) => (
            <li key={r.slug}><Link to={`${base}/${r.slug}`} className="rm-card">
              <strong>{r.title}</strong><span className="app-muted">{r.summary}</span>
              <span className="app-muted">{r.stages} stages{r.enrolled ? ` · ${r.passed} passed` : " · not started"}</span>
            </Link></li>))}</ul>}
    </Resource>
  );
}

function Map({ slug }: { slug: string }) {
  const state = useResource(`roadmap:${slug}`, () => getRoadmap(slug), 5_000);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const start = async () => { setBusy(true); setProblem(""); try { await enroll(slug); state.reload(); } catch (e) { setProblem((e as Error).message); } finally { setBusy(false); } };
  return (
    <Resource state={state} label="this roadmap">
      {(map) => {
        const { total, passed } = summary(map);
        const next = nextStage(map);
        return (
          <>
            <nav className="rm-crumbs"><Link to={base}>All roadmaps</Link></nav>
            <div className="rm-row">
              <h2>{map.title}</h2>
              <span className="app-muted" role="status">{passed} of {total} stages passed</span>
              {!map.enrolled ? <Button variant="primary" disabled={busy} onClick={() => void start()}>Start this roadmap</Button>
                : next && <Link className="os-button" data-variant="primary" to={`${base}/${slug}/${next.slug}`}>Continue: {next.title}</Link>}
            </div>
            {problem && <p className="app-alert" role="alert">{problem}</p>}
            <RoadmapGraph map={map} slug={slug} />
            <ul className="rm-legend" aria-label="What the colours mean">
              {(["passed", "open", "skipped", "locked"] as const).map((k) => <li key={k} data-status={k}><i aria-hidden="true" />{STATUS_TEXT[k]}</li>)}
            </ul>
            {map.sections.map((section, i) => (
              <section key={section.slug} className="rm-section" aria-labelledby={`sec-${section.slug}`}>
                <h3 id={`sec-${section.slug}`}>{i + 1}. {section.title}</h3>
                <p className="app-muted">{section.objective}</p>
                {section.milestone && <p><strong>Milestone:</strong> {section.milestone}</p>}
              </section>))}
          </>
        );
      }}
    </Resource>
  );
}

type Phase = { name: "view" } | { name: "test"; run: TestRun } | { name: "result"; result: TestResult };

function Stage({ slug, stage }: { slug: string; stage: string }) {
  const state = useResource(`stage:${slug}:${stage}`, () => getStage(slug, stage), 5_000);
  const [phase, setPhase] = useState<Phase>({ name: "view" });
  const [problem, setProblem] = useState("");
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const refresh = () => { state.reload(); };

  const begin = async (jump: boolean, detail: StageDetail) => {
    setProblem("");
    try { setPhase({ name: "test", run: await (jump ? startJumpTest : startStageTest)(slug, detail.slug) }); }
    catch (e) { setProblem((e as Error).message); refresh(); }
  };

  return (
    <Resource state={state} label="this stage">
      {(detail) => {
        const wait = waitText(detail.retryAt, now);
        return (
          <>
            <nav className="rm-crumbs"><Link to={base}>All roadmaps</Link> / <Link to={`${base}/${slug}`}>Map</Link></nav>
            <div className="rm-row"><h2>{detail.title}</h2><span className="rm-badge" data-status={detail.status}>{STATUS_TEXT[detail.status]}</span></div>
            {problem && <p className="app-alert" role="alert">{problem}</p>}
            {phase.name === "test" ? <Test run={phase.run} onDone={(result) => { setPhase({ name: "result", result }); refresh(); }} onError={setProblem} />
              : phase.name === "result" ? <Result result={phase.result} slug={slug} onClose={() => setPhase({ name: "view" })} />
              : detail.status === "locked" ? (
                <div className="rm-card-static">
                  <p>This stage is locked. Pass the stages before it, or show you already know them with a test over the stages you would skip.</p>
                  {wait && <p className="app-muted" role="status">You can try again in {wait}.</p>}
                  <Button variant="primary" disabled={!detail.canJump || !!wait} onClick={() => void begin(true, detail)}>Take the jump test</Button>
                </div>
              ) : (
                <>
                  <TopicList slug={slug} topics={detail.topics ?? []} onChanged={refresh} />
                  <section aria-labelledby="rm-res"><h3 id="rm-res">Videos and notes</h3>
                    {detail.resources?.length ? <ul className="rm-res">{detail.resources.map((r, i) => (
                      <li key={i}><ResourceLink url={r.url}>{r.creator}: {r.topic}</ResourceLink> <span className="app-muted">{r.kind === "video" ? "Video" : "Notes"} · {r.language === "hi" ? "Hindi" : "English"}</span></li>))}</ul>
                      : <p className="app-muted">Links for this stage are still being checked.</p>}
                  </section>
                  <section aria-labelledby="rm-tasks"><h3 id="rm-tasks">Projects <span className="app-muted">(optional practice)</span></h3>
                    <ul className="rm-tasks">{detail.tasks?.map((t) => (
                      <li key={t.id}><details><summary><strong>{t.title}</strong> <span className="app-muted">{t.kind}</span></summary>
                        <p>{t.brief}</p><p className="app-muted">How it is scored: {t.rubric.map((r) => `${r.criterion} (${r.points})`).join("; ")}</p><ProjectReview slug={slug} task={t.id} /></details></li>))}</ul>
                  </section>
                  <section aria-labelledby="rm-test"><h3 id="rm-test">Stage test</h3>
                    {detail.status === "passed" ? <p>You passed this stage.</p> : (
                      <>
                        <p className="app-muted">Score over 50% to open the next stage. {detail.questions} questions in the bank; you get a different mix each time.</p>
                        {wait && <p className="app-muted" role="status">You can try again in {wait}.</p>}
                        <Button variant="primary" disabled={!!wait || detail.questions === 0} onClick={() => void begin(false, detail)}>Take the test</Button>
                      </>)}
                  </section>
                </>
              )}
          </>
        );
      }}
    </Resource>
  );
}

function Test({ run, onDone, onError }: { run: TestRun; onDone: (result: TestResult) => void; onError: (message: string) => void }) {
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const answered = Object.keys(picked).length;
  const send = async () => {
    setBusy(true);
    try { onDone(await submitTest(run.id, Object.entries(picked).map(([questionId, option]) => ({ questionId, option })))); }
    catch (e) { onError((e as Error).message); setBusy(false); }
  };
  return (
    <form className="rm-test" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <p className="app-muted" role="status">{answered} of {run.questions.length} answered. More than {run.passPercent}% passes.</p>
      {run.questions.map((q, n) => (
        <fieldset key={q.id} className="rm-q"><legend>{n + 1}. {q.prompt}</legend>
          {q.options.map((o, i) => (
            <label key={i} data-picked={picked[q.id] === i || undefined}>
              <input type="radio" name={q.id} checked={picked[q.id] === i} onChange={() => setPicked({ ...picked, [q.id]: i })} /> <span>{o}</span>
            </label>))}
        </fieldset>))}
      <Button variant="primary" type="submit" disabled={busy}>{answered < run.questions.length ? `Submit with ${run.questions.length - answered} unanswered` : "Submit test"}</Button>
    </form>
  );
}

function Result({ result, slug, onClose }: { result: TestResult; slug: string; onClose: () => void }) {
  return (
    <div className="rm-result">
      <h3 role="status">{result.passed ? "Passed" : "Not passed"}: {result.percent}% ({result.correct} of {result.total})</h3>
      {result.passed
        ? <p>{result.opened ? <>Next stage opened. <Link to={`${base}/${slug}/${result.opened}`}>Go to it</Link></> : "You have finished this roadmap."}</p>
        : <p className="app-muted">You need more than {result.passPercent}%. Read the explanations, then try again in 10 minutes.</p>}
      <ol className="rm-review">{result.results.map((r) => (
        <li key={r.id} data-correct={r.correct}><strong>{r.prompt}</strong>
          <span>Your answer: {r.chosen === null ? "none" : r.options[r.chosen]}</span>
          {!r.correct && <span>Right answer: {r.options[r.answer]}</span>}
          {r.explanation && <span className="app-muted">{r.explanation}</span>}</li>))}</ol>
      <Button onClick={onClose}>Back to the stage</Button>
    </div>
  );
}
