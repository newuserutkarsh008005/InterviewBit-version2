import { Link } from "react-router-dom";
import { useState } from "react";
import { getDashboard, getDifficulty, getInsights, getProgress, getTopicGroups, listReports, listSubmissions, type Group, type Submission } from "../services/learning.ts";
import { Button, EmptyState, SegmentedControl } from "../ui";
import { Columns, LineChart, Meter } from "./charts.tsx";
import { day, useResource, useViewState } from "./data.ts";
import { App, listKeys, Resource, SignedIn, verdictLabel } from "./parts.tsx";
import { Report } from "./Report.tsx";
import { getBadges } from "../services/profile.ts";
import { LeagueBadge } from "./league/LeagueBadge.tsx";
import { ActivityCalendar } from "./analytics/ActivityCalendar.tsx";
import { SkillMatrix } from "./analytics/SkillMatrix.tsx";

const TABS = [{ value: "overview", label: "Overview" }, { value: "activity", label: "Activity" }, { value: "progress", label: "Progress" }, { value: "mastery", label: "Mastery" }, { value: "interviews", label: "Interviews" }, { value: "submissions", label: "Submissions" }];

export default function Analytics() {
  const [tab, setTab] = useViewState("analytics-tab", "overview");
  return (
    <App name="analytics" title="Analytics" meta="Every figure is calculated by the server from your own graded activity.">
      <SignedIn what="Your analytics">
        <SegmentedControl label="Section" value={tab} onChange={setTab} options={TABS} />
        {tab === "overview" ? <Overview /> : tab === "activity" ? <ActivityCalendar /> : tab === "progress" ? <Progress /> : tab === "mastery" ? <Mastery /> : tab === "interviews" ? <Interviews /> : <Submissions />}
      </SignedIn>
    </App>
  );
}

const pct = (n: number | null) => (n === null ? "No data" : `${Math.round(n * 100)}%`);

function Overview() {
  const dash = useResource("dashboard", getDashboard, 30_000);
  const diff = useResource("difficulty", getDifficulty, 30_000);
  const league = useResource("badges", getBadges, 30_000);
  return (
    <Resource state={dash} label="analytics">{(d) => d.officialSubmissions === 0 && d.ratingProgression.length === 0 ? (
      <EmptyState icon="analytics" title="No graded activity yet" description="Submit a solution or finish an interview and your analytics appear here." action={<div className="os-row"><Link className="os-button" data-variant="primary" to="/adaptive">Start practising</Link><Link className="os-button" to="/interview">Start an interview</Link></div>} />
    ) : (
      <div className="ana">
        <dl className="ana-figures">
          <div><dt>Rating</dt><dd>{d.rating}{league.data && <> <LeagueBadge league={league.data.league} size="sm" /></>}</dd></div>
          <div><dt>Solved</dt><dd>{d.questionsSolved}<small> of {d.questionsAttempted} tried</small></dd></div>
          <div><dt>Acceptance</dt><dd>{pct(d.accuracy)}</dd></div>
          <div><dt>Streak</dt><dd>{d.streak.current}<small> day{d.streak.current === 1 ? "" : "s"}, best {d.streak.longest} ({d.streak.timezone})</small></dd></div>
        </dl>
        <section><h2>Rating history</h2><LineChart label="Rating" points={d.ratingProgression.map((r) => ({ x: Date.parse(r.createdAt), y: r.rating, label: day(r.createdAt) }))} /></section>
        <section><h2>Difficulty performance</h2>
          <Resource state={diff} label="difficulty">{(rows) => <table className="report-table"><thead><tr><th>Level</th><th>Available</th><th>Tried</th><th>Solved</th><th>Accepted submissions</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.difficulty}><td>{r.difficulty.toLowerCase()}</td><td>{r.available}</td><td>{r.attempted}</td><td>{r.solved} <Meter value={r.solved} max={Math.max(1, r.attempted)} label={`${r.difficulty} solved`} /></td><td>{r.accepted} of {r.submissions}</td></tr>)}</tbody></table>}</Resource></section>
        <div className="ana-pair">
          <section><h2>Weaker topics</h2>{d.weakAreas.length === 0 ? <p className="app-muted">None flagged.</p> : <ul className="app-rows">{d.weakAreas.map((g) => <li key={g.name}><span>{g.name}</span><small>{g.solved} of {g.attempted} solved</small></li>)}</ul>}</section>
          <section><h2>Recent submissions</h2>{d.recentSubmissions.length === 0 ? <p className="app-muted">None yet.</p> : <ul className="app-rows" onKeyDown={listKeys}>{d.recentSubmissions.slice(0, 6).map((s) => <li key={s.id}><Link to={`/studio/${s.slug}`}><span>{s.title}</span><small>{s.kind.toLowerCase()} · {verdictLabel(s.verdict ?? s.status)}</small><time>{day(s.createdAt)}</time></Link></li>)}</ul>}</section>
        </div>
      </div>
    )}</Resource>
  );
}

function Progress() {
  const [days, setDays] = useViewState("analytics-days", "30");
  const progress = useResource(`progress:${days}`, () => getProgress(Number(days)), 60_000);
  return (
    <div className="ana">
      <SegmentedControl label="Window" value={days} onChange={setDays} options={[{ value: "30", label: "30 days" }, { value: "90", label: "90 days" }, { value: "365", label: "1 year" }]} />
      <Resource state={progress} label="progress">{(p) => p.days.length === 0 ? <EmptyState icon="analytics" title="No activity in this window" description="Days with a graded submission or a rating change appear here." /> : (
        <>
          <section><h2>Graded submissions per active day</h2><Columns label="Graded submissions" data={p.days.map((d) => ({ label: d.date, total: d.submissions, part: d.accepted }))} /></section>
          <section><h2>Rating on active days</h2><LineChart label="Rating" points={p.days.filter((d) => d.rating !== null).map((d) => ({ x: Date.parse(d.date), y: d.rating!, label: d.date }))} /></section>
          <p className="app-muted">Days are UTC ({p.timezone}). Only days with activity are listed.</p>
        </>
      )}</Resource>
    </div>
  );
}

function Mastery() {
  const groups = useResource("topic-groups", getTopicGroups, 60_000);
  const insights = useResource("insights", getInsights, 60_000);
  const [level, setLevel] = useViewState("analytics-level", "topics");
  return (
    <div className="ana">
      <SkillMatrix />
      <Resource state={groups} label="mastery">{(g) => {
        const rows: Group[] = level === "patterns" ? g.patterns : level === "subtopics" ? g.subtopics : g.topics;
        return (
          <>
            <SegmentedControl label="Level" value={level} onChange={setLevel} options={[{ value: "topics", label: "Topics" }, { value: "subtopics", label: "Subtopics" }, { value: "patterns", label: "Patterns" }]} />
            {rows.length === 0 ? <EmptyState icon="analytics" title="Nothing attempted yet" description="Mastery is the share of attempted problems you have solved, per group." /> : (
              <ul className="ana-bars">{rows.map((r) => <li key={r.name}><span>{r.name}</span><i style={{ width: `${r.solveRate * 100}%` }} /><code>{r.solved}/{r.attempted} · {Math.round(r.solveRate * 100)}%</code></li>)}</ul>
            )}
          </>
        );
      }}</Resource>
      <Resource state={insights} label="insights">{(i) => (
        <div className="ana-pair">
          <section><h2>Strengths</h2>{i.strengths.length === 0 ? <p className="app-muted">None yet: a strength needs at least {i.criteria.minimumQuestions} attempted problems at {Math.round(i.criteria.strengthFrom * 100)}% solved.</p> : <ul className="app-rows">{i.strengths.map((s) => <li key={`${s.level}${s.name}`}><span>{s.name}</span><small>{s.level} · {s.solved}/{s.attempted}</small></li>)}</ul>}</section>
          <section><h2>Needs work</h2>{i.weaknesses.length === 0 ? <p className="app-muted">None flagged: below {Math.round(i.criteria.weaknessBelow * 100)}% solved with at least {i.criteria.minimumQuestions} attempted.</p> : <ul className="app-rows">{i.weaknesses.map((s) => <li key={`${s.level}${s.name}`}><span>{s.name}</span><small>{s.level} · {s.solved}/{s.attempted}</small></li>)}</ul>}</section>
        </div>
      )}</Resource>
    </div>
  );
}

function Interviews() {
  const reports = useResource("reports", listReports, 30_000);
  const [selected, setSelected] = useViewState("analytics-report", "");
  return (
    <Resource state={reports} label="reports">{(page) => page.items.length === 0 ? (
      <EmptyState icon="analytics" title="No finished interviews" description="Reports are created for completed and timed-out interviews." action={<Link className="os-button" data-variant="primary" to="/interview">Start an interview</Link>} />
    ) : (
      <div className="app-split">
        <ul className="app-list" aria-label="Interview reports" onKeyDown={listKeys}>{page.items.map((r) => (
          <li key={r.interviewId}><button type="button" aria-pressed={r.interviewId === selected} onClick={() => setSelected(r.interviewId)}>
            <span>{r.mode.toLowerCase()} · {day(r.createdAt)}</span><small>{r.status.toLowerCase()}</small><code>{r.totals ? `${r.totals.solved}/${r.totals.questions}` : "open"}</code>
          </button></li>
        ))}</ul>
        <div>{selected ? <Report key={selected} interviewId={selected} mode={page.items.find((r) => r.interviewId === selected)?.mode ?? ""} /> : <p className="app-muted">Choose a session to read its report. <Link to={`/interviews/${page.items[0]!.interviewId}`}>Open the latest</Link></p>}</div>
      </div>
    )}</Resource>
  );
}

function Submissions() {
  const [source, setSource] = useViewState<"practice" | "interview">("analytics-source", "practice");
  const [pages, setPages] = useState(1);
  const first = useResource(`submissions:${source}:1`, () => listSubmissions(source, 1), 30_000);
  return (
    <div className="ana">
      <SegmentedControl label="Source" value={source} onChange={(s) => { setSource(s as "practice" | "interview"); setPages(1); }} options={[{ value: "practice", label: "Practice" }, { value: "interview", label: "Interview" }]} />
      <Resource state={first} label="submissions">{(page) => page.items.length === 0 ? <EmptyState icon="inbox" title="No submissions" description={`No ${source} runs or submissions yet.`} /> : (
        <>
          <Rows items={page.items} source={source} />
          {Array.from({ length: pages - 1 }, (_, i) => <More key={i} source={source} page={i + 2} />)}
          {page.total > pages * page.limit && <Button onClick={() => setPages(pages + 1)}>Load more ({page.total - pages * page.limit} left)</Button>}
        </>
      )}</Resource>
    </div>
  );
}
function More({ source, page }: { source: "practice" | "interview"; page: number }) {
  const more = useResource(`submissions:${source}:${page}`, () => listSubmissions(source, page), 30_000);
  return <Resource state={more} label="more submissions">{(p) => <Rows items={p.items} source={source} />}</Resource>;
}
function Rows({ items, source }: { items: Submission[]; source: string }) {
  return (
    <table className="report-table"><thead><tr><th>When</th><th>{source === "practice" ? "Problem" : "Kind"}</th><th>Result</th><th>Tests</th><th>Language</th></tr></thead>
      <tbody>{items.map((s) => <tr key={s.id}><td>{new Date(s.createdAt).toLocaleString()}</td><td>{s.questionSlug ? <Link to={`/studio/${s.questionSlug}`}>{s.questionSlug}</Link> : s.kind.toLowerCase()}{s.questionSlug ? <small> {s.kind.toLowerCase()}</small> : null}</td><td data-status={s.verdict === "ACCEPTED" ? "SOLVED" : "FAILED"}>{verdictLabel(s.verdict ?? s.status)}</td><td>{s.passedTests !== null && s.totalTests !== null ? `${s.passedTests}/${s.totalTests}` : "–"}</td><td>{s.language.toLowerCase()}{s.runtimeMs ? ` · ${s.runtimeMs} ms` : ""}</td></tr>)}</tbody></table>
  );
}
