import { useCallback, useEffect, useMemo, useState } from "react";
import { api, csrfToken } from "../../api.ts";
import type { Outcome } from "../../services/learning.ts";
import { Button, EmptyState } from "../../ui";
import { useShell } from "../context.ts";
import { useResource } from "../data.ts";
import { App, Resource, SignedIn } from "../parts.tsx";
import { Workspace } from "../ProblemPane.tsx";
import { Workbench, type Runner } from "../Workbench.tsx";
import { clock } from "../contest/api.ts";
import { Manage } from "./Manage.tsx";
import { Statement } from "./Statement.tsx";
import { load, save, secondsLeft, total, type Attempt, type OppeQuestion } from "./attempt.ts";
import "../contest/contest.css";
import "./oppe.css";

const list = () => api<OppeQuestion[]>("/oppe/questions");
type OpenTest = { id: string; name: string; startsAt: string; now: string; minutes: number; questions: number };
type LeaderboardData = { testId: string | null; testName?: string; totalQuestions?: number; rows: Array<{ rank: number; userId: string; name: string; score: number; questionsScored: number; updatedAt: string | null }> };
const getLeaderboard = () => api<LeaderboardData>("/oppe/leaderboard");
type HistoryRow = { testId: string; testName: string; totalQuestions: number; score: number; questionsScored: number; updatedAt: string | null; startsAt: string | null };
const getHistory = () => api<HistoryRow[]>("/oppe/history");
const getTest = () => api<OpenTest | null>("/oppe/test").then((test) => test && { ...test, start: Date.now() + Date.parse(test.startsAt) - Date.parse(test.now) });
const run = async (slug: string, mode: "program" | "tests" | "submit", sourceCode: string, stdin = "") =>
  api<Outcome>(`/oppe/questions/${slug}/run`, { method: "POST", headers: { "x-csrf-token": await csrfToken() }, body: JSON.stringify({ mode, sourceCode, stdin }) });

/** A practice run of a Python OPPE paper: a timer, its own editor and a score. It is kept in this browser and affects no rating. */
export default function Oppe() {
  const { user, owner } = useShell();
  return (
    <App name="oppe" title="Python OPPE" meta="Mock contest. The timer and score are kept in this browser and do not change your rating.">
      <SignedIn what="the OPPE mock contest">{user && <Mock key={owner} owner={owner} admin={user.role === "ADMIN"} />}</SignedIn>
    </App>
  );
}

function Mock({ owner, admin }: { owner: string; admin: boolean }) {
  const [managing, setManaging] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const open = useResource("oppe:test", getTest, 30_000);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  // The questions are only given out from the start time, so they are asked for once it has passed.
  const started = !!open.data && now >= open.data.start;
  const questions = useResource(started ? `oppe:questions:${open.data!.id}` : null, list, 5 * 60_000);
  const [attempt, setAttempt] = useState<Attempt | null>(() => load(owner));
  const change = useCallback((next: (old: Attempt | null) => Attempt | null) => {
    setAttempt((old) => { const value = next(old); save(owner, value); return value; });
  }, [owner]);

  if (managing) return <Manage close={() => { setManaging(false); open.reload(); }} />;
  if (showHistory) return <section className="contest-detail"><div className="os-row"><Button variant="quiet" onClick={() => setShowHistory(false)}>Back to Python OPPE</Button></div><History /></section>;
  const manage = admin && <div className="os-row"><Button variant="quiet" onClick={() => setManaging(true)}>Manage test</Button></div>;
  // A test being taken carries on even if the admin saves a new one; a finished one gives way to the new test.
  const running = !!attempt && !attempt.ended && secondsLeft(attempt) > 0;

  return (
    <>
      <div className="os-row oppe-window-actions">{manage}<Button variant="quiet" onClick={() => setShowHistory(true)}>Past test performance</Button></div>
      <Resource state={open} label="the test">{(test) => {
        if (attempt && (running || !test || attempt.testId === test.id)) {
          return <Resource state={questions} label="the questions">{(all) => {
            const paper = attempt.slugs.flatMap((slug) => all.filter((q) => q.slug === slug));
            return paper.length ? <Arena attempt={attempt} paper={paper} change={change} />
              : <EmptyState icon="inbox" title="This test has been replaced" description="Its questions are no longer open." action={<Button onClick={() => change(() => null)}>Continue</Button>} />;
          }}</Resource>;
        }
        if (!test) return <EmptyState icon="inbox" title="No test is open" description="The test appears here once the admin has set it up." />;
        const end = test.start + test.minutes * 60_000;
        if (now >= end) return <EmptyState icon="inbox" title={`${test.name} has ended`} description={`It started on ${new Date(test.startsAt).toLocaleString()}.`} />;
        const about = `${test.questions} questions, 100 points each, ${test.minutes} minutes.`;
        if (now < test.start) return (
          <section className="contest-detail">
            <h2>{test.name}</h2>
            <p>Starts on {new Date(test.startsAt).toLocaleString()}</p>
            <p className="app-muted">{about}</p>
            <p className="contest-clock" role="timer" aria-label="Time until the test starts">{clock(Math.ceil((test.start - now) / 1000))}</p>
          </section>
        );
        return <Resource state={questions} label="the questions">{(all) => (
          <section className="contest-detail">
            <h2>{test.name}</h2>
            <p className="app-muted">{about} You can enter once. It ends for everyone at {new Date(Date.parse(test.startsAt) + test.minutes * 60_000).toLocaleTimeString()}.</p>
            <div className="os-row"><Button variant="primary" disabled={!all.length} onClick={() => change(() => ({ testId: test.id, slugs: all.map((q) => q.slug), minutes: test.minutes, startedAt: test.start, ended: false, scores: {} }))}>Enter test</Button></div>
          </section>
        )}</Resource>;
      }}</Resource>
    </>
  );
}

function History() {
  const history = useResource("oppe:history", getHistory, 10_000);
  return <Resource state={history} label="your OPPE performance history">{(rows) => <section className="oppe-leaderboard">
    <h2>Past test performance</h2>
    <p className="app-muted">Your best score for each question is saved for every test.</p>
    {!rows.length ? <p>No submitted test scores yet.</p> : <ol>{rows.map((row) => <li key={row.testId}>
      <span><strong>{row.testName}</strong><small>{row.startsAt ? new Date(row.startsAt).toLocaleString() : "Date unavailable"}</small></span>
      <small>{row.questionsScored}/{row.totalQuestions} questions scored</small>
      <b>{row.score}/{row.totalQuestions * 100}</b>
    </li>)}</ol>}
  </section>}</Resource>;
}

function Arena({ attempt, paper, change }: { attempt: Attempt; paper: OppeQuestion[]; change: (next: (old: Attempt | null) => Attempt | null) => void }) {
  const [current, setCurrent] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const leaderboard = useResource("oppe:leaderboard", getLeaderboard, 10_000);
  const [left, setLeft] = useState(() => secondsLeft(attempt));
  useEffect(() => {
    const tick = () => setLeft(secondsLeft(attempt));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [attempt.startedAt, attempt.minutes]);
  const over = attempt.ended || left <= 0;
  const question = paper[Math.min(current, paper.length - 1)]!;
  useEffect(() => { const timer = window.setInterval(() => leaderboard.reload(), 15_000); return () => window.clearInterval(timer); }, [leaderboard.reload]);

  if (showLeaderboard) return <section className="contest-detail"><div className="os-row"><Button variant="quiet" onClick={() => setShowLeaderboard(false)}>Back to test</Button></div><Leaderboard state={leaderboard} /></section>;

  if (over) return (
    <section className="contest-detail">
      <h2>Score: {total(attempt)} of {paper.length * 100}</h2>
      <ul className="app-rows">
        {paper.map((q) => <li key={q.slug}><div><span>{q.title}</span><small>{attempt.scores[q.slug] ? `${attempt.scores[q.slug]!.passed}/${attempt.scores[q.slug]!.total} tests` : "Not submitted"}</small><strong>{attempt.scores[q.slug]?.points ?? 0}</strong></div></li>)}
      </ul>
      <Button onClick={() => setShowLeaderboard(true)}>View contest leaderboard</Button>
    </section>
  );

  return (
    <section className="contest-arena">
      <header className="contest-bar">
        <strong>Score {total(attempt)}/{paper.length * 100}</strong>
        <span className="contest-clock" data-low={left < 300 || undefined} role="timer" aria-label="Time left">{clock(left)}</span>
        {confirm ? <span className="os-row">Finish now?<Button variant="primary" onClick={() => change((old) => old && { ...old, ended: true })}>Yes, finish</Button><Button onClick={() => setConfirm(false)}>Keep going</Button></span>
          : <Button onClick={() => setConfirm(true)}>Finish</Button>}
        <Button variant="quiet" onClick={() => setShowLeaderboard(true)}>Leaderboard</Button>
      </header>
      <nav className="contest-problems" aria-label="Questions">
        {paper.map((q, i) => <button key={q.slug} className="os-button" data-variant={q.slug === question.slug ? "default" : "quiet"} title={q.title} onClick={() => setCurrent(i)}>
          {i + 1} <small>{attempt.scores[q.slug]?.points ?? "–"}</small></button>)}
      </nav>
      <Question key={question.slug} question={question} attempt={attempt} change={change} />
    </section>
  );
}

function Leaderboard({ state }: { state: ReturnType<typeof useResource<LeaderboardData>> }) {
  return <Resource state={state} label="the contest leaderboard">{(data) => <section className="oppe-leaderboard">
    <h2>{data.testName ?? "Contest"} leaderboard</h2>
    <p className="app-muted">Scores use each participant’s best judged submission per question.</p>
    {!data.rows.length ? <p>No scored submissions yet.</p> : <ol>{data.rows.map((row) => <li key={row.userId}>
      <strong>#{row.rank}</strong><span>{row.name}</span><small>{row.questionsScored}/{data.totalQuestions ?? 0} questions</small><b>{row.score}/{(data.totalQuestions ?? 0) * 100}</b>
    </li>)}</ol>}
  </section>}</Resource>;
}

function Question({ question, attempt, change }: { question: OppeQuestion; attempt: Attempt; change: (next: (old: Attempt | null) => Attempt | null) => void }) {
  const { slug } = question;
  const runner = useMemo<Runner>(() => ({
    program: ({ sourceCode, stdin }) => run(slug, "program", sourceCode, stdin),
    tests: ({ sourceCode }) => run(slug, "tests", sourceCode),
    submit: async ({ sourceCode }) => {
      const outcome = await run(slug, "submit", sourceCode);
      const passed = outcome.passedTests ?? 0, all = outcome.totalTests ?? 0;
      const points = all ? Math.round((100 * passed) / all) : 0;
      // A submission that was still being judged when this attempt was finished or replaced does not count.
      change((old) => (!old || old.ended || old.startedAt !== attempt.startedAt || points < (old.scores[slug]?.points ?? 0) ? old : { ...old, scores: { ...old.scores, [slug]: { points, passed, total: all } } }));
      return outcome;
    },
  }), [slug, attempt.startedAt, change]);
  const starterCode = useMemo(() => ({ python: question.starterCode }), [question.starterCode]);

  return (
    <Workspace problem={<Statement question={question} />}>
      <Workbench draftId={`oppe:${attempt.startedAt}:${slug}`} draftLabel={question.title} title={question.title} starterCode={starterCode} languages={["python"]} runner={runner} signedInWhat="contest results" />
    </Workspace>
  );
}
