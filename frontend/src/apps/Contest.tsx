import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../api.ts";
import { Button, EmptyState, Loading } from "../ui";
import { useResource, useViewState } from "./data.ts";
import { toQuestion } from "./normalize.ts";
import { App, Resource, SignedIn } from "./parts.tsx";
import { ProblemPane, Workspace, inputHintOf } from "./ProblemPane.tsx";
import { Workbench } from "./Workbench.tsx";
import { clock, contestProblems, contestRunner, finishAttempt, getAttempt, getContest, getResult, leaderboard, listContests, myContests, register, startAttempt, unregister, when, type Attempt, type ContestInfo, type Result, type Mine, type Phase } from "./contest/api.ts";
import { LeagueBadge } from "./league/LeagueBadge.tsx";
import { ProfileView } from "./league/ProfileView.tsx";
import "./league/league.css";
import "./contest/contest.css";

const message = (error: unknown) => (error instanceof ApiError || error instanceof Error ? error.message : "Something went wrong");

/** Contest Arena: browse, register, take a timed round, see the standings and the result. */
export default function Contest() {
  const [open, setOpen] = useViewState<string | null>("contest-open", null);
  return (
    <App name="contest" title="Contest Arena" meta="Timed rounds with a live leaderboard. Finishing a contest changes your rating by where you place.">
      <SignedIn what="Contest Arena">
        {open ? <Detail id={open} back={() => setOpen(null)} /> : <Lobby open={setOpen} />}
      </SignedIn>
    </App>
  );
}

const TABS: Array<{ id: Phase | "mine"; label: string }> = [{ id: "active", label: "Live" }, { id: "upcoming", label: "Upcoming" }, { id: "ended", label: "Past" }, { id: "mine", label: "My contests" }];

function Lobby({ open }: { open: (id: string) => void }) {
  const [tab, setTab] = useViewState<Phase | "mine">("contest-tab", "active");
  return (
    <>
      <p className="contest-note">Looking for the overall ranking? Open the <Link to="/leaderboard">Leaderboard</Link>. Each contest has its own standings on its page.</p>
      <div className="contest-tabs" role="tablist" aria-label="Contests">
        {TABS.map((t) => <button key={t.id} role="tab" aria-selected={tab === t.id} className="os-button" data-variant={tab === t.id ? "default" : "quiet"} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
      {tab === "mine" ? <MineList open={open} /> : <PhaseList phase={tab} open={open} />}
    </>
  );
}

function Card({ c, note, open }: { c: ContestInfo; note?: string; open: (id: string) => void }) {
  return (
    <li className="contest-card">
      <div>
        <h2>{c.title}</h2>
        <p className="contest-sub">{when(c.startsAt)} to {when(c.endsAt)} · {Math.round(c.durationSec / 60)} min to solve · {c.problemCount} problems{c.participants ? ` · ${c.participants} taking part` : ""}</p>
        {c.description && <p className="app-prose">{c.description}</p>}
        {note && <p className="contest-note">{note}</p>}
      </div>
      <Button variant={c.phase === "active" ? "primary" : "default"} onClick={() => open(c.id)}>{c.phase === "active" ? "Open" : c.phase === "upcoming" ? "Details" : "Results"}</Button>
    </li>
  );
}

function PhaseList({ phase, open }: { phase: Phase; open: (id: string) => void }) {
  const state = useResource(`contests:${phase}`, () => listContests(phase), 15_000);
  const empty = { active: "No contest is running right now.", upcoming: "No contest is scheduled yet.", ended: "No contest has finished yet." }[phase];
  return (
    <Resource state={state} label="contests">{(page) => page.items.length === 0
      ? <EmptyState icon="inbox" title={empty} description="Check the other tabs, or come back later." />
      : <ul className="contest-list">{page.items.map((c) => <Card key={c.id} c={c} open={open} />)}</ul>}</Resource>
  );
}

function MineList({ open }: { open: (id: string) => void }) {
  const state = useResource("contests:mine", myContests, 10_000);
  return (
    <Resource state={state} label="your contests">{(page) => page.items.length === 0
      ? <EmptyState icon="inbox" title="You have not registered for a contest" description="Register for an upcoming or live contest and it appears here." />
      : <ul className="contest-list">{page.items.map((m: Mine) => <Card key={m.contest.id} c={m.contest} open={open}
          note={m.result?.disqualified ? "Disqualified" : m.result?.rank ? `Rank ${m.result.rank} of ${m.result.participants} · ${m.result.score} points` : m.attempt?.status === "ACTIVE" ? "In progress" : "Registered"} />)}</ul>}</Resource>
  );
}

/* ---------- one contest ---------- */

function useNow(everyMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), everyMs); return () => clearInterval(t); }, [everyMs]);
  return now;
}

function Detail({ id, back }: { id: string; back: () => void }) {
  const [tick, setTick] = useState(0);
  const contest = useResource(`contest:${id}:${tick}`, () => getContest(id), 0);
  const mine = useResource(`contest-mine:${id}:${tick}`, async () => (await myContests()).items.find((m) => m.contest.id === id) ?? null, 0);
  const [arena, setArena] = useState(false);
  const refresh = () => setTick((n) => n + 1);
  return (
    <>
      <p><Button variant="quiet" onClick={back}>← All contests</Button></p>
      <Resource state={contest} label="this contest">{(c) => (
        <Resource state={mine} label="your registration">{(m) => arena && m?.attempt ? <Arena c={c} leave={() => { setArena(false); refresh(); }} /> : <Lobbyist c={c} m={m} refresh={refresh} enter={() => setArena(true)} />}</Resource>
      )}</Resource>
    </>
  );
}

function Lobbyist({ c, m, refresh, enter }: { c: ContestInfo; m: Mine | null; refresh: () => void; enter: () => void }) {
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const startsIn = Math.max(0, Math.floor((new Date(c.startsAt).getTime() - now) / 1000));
  const live = new Date(c.startsAt).getTime() <= now && now < new Date(c.endsAt).getTime();
  const ended = now >= new Date(c.endsAt).getTime();
  const attempt = m?.attempt ?? null;
  const act = async (task: () => Promise<unknown>) => { setBusy(true); setProblem(""); try { await task(); refresh(); } catch (e) { setProblem(message(e)); } finally { setBusy(false); } };
  const inProgress = attempt?.status === "ACTIVE" && new Date(attempt.endsAt).getTime() > now;
  const attempted = attempt !== null;
  return (
    <section className="contest-detail">
      <h2>{c.title}</h2>
      <p className="contest-sub">{when(c.startsAt)} to {when(c.endsAt)} · {Math.round(c.durationSec / 60)} minutes once you start · {c.problemCount} problems</p>
      {c.description && <p className="app-prose">{c.description}</p>}
      <ul className="contest-rules">
        <li>You choose when to start inside the window. Your own clock then runs for {Math.round(c.durationSec / 60)} minutes, or until the window closes.</li>
        <li>Run tests uses the visible examples. Submit judges every test, hidden ones included, and counts.</li>
        <li>Ranking is by points, then by least penalty. Each wrong submission adds time to the problem you later solve.</li>
        <li>Only your own work. Identical code between people and bursts of submissions are flagged and can lead to disqualification.</li>
      </ul>
      {problem && <p className="app-alert" role="alert">{problem}</p>}
      <div className="os-row">
        {!ended && !m && <Button variant="primary" disabled={busy} onClick={() => void act(() => register(c.id))}>{busy ? "Registering…" : "Register"}</Button>}
        {!ended && m && !live && !attempted && <><span className="contest-note">Registered. Starts in {clock(startsIn)}.</span><Button disabled={busy} onClick={() => void act(() => unregister(c.id))}>Cancel registration</Button></>}
        {live && m && !attempted && <Button variant="primary" disabled={busy} onClick={() => void act(async () => { await startAttempt(c.id); enter(); })}>{busy ? "Starting…" : `Start my ${Math.round(c.durationSec / 60)} minutes`}</Button>}
        {live && !m && <span className="contest-note">Register first, then start.</span>}
        {inProgress && <Button variant="primary" onClick={enter}>Continue</Button>}
      </div>
      {attempted && !inProgress && <Finished c={c} />}
      {live && !ended && (m || attempted) && !(attempted && !inProgress) && <><h3>Standings so far</h3><Board id={c.id} live /></>}
      {ended && !attempted && <><p className="contest-note">This contest has ended.</p><Board id={c.id} /></>}
    </section>
  );
}

function Finished({ c }: { c: ContestInfo }) {
  const result = useResource(`contest-result:${c.id}`, () => getResult(c.id), 5_000);
  return (
    <>
      <h3>Your result</h3>
      <Resource state={result} label="your result">{(r) => (
        <>
          <p className="contest-score"><strong>Rank {r.rank}</strong> of {r.participants} · {r.score} points · {r.solved} solved · {r.penaltyMin} min penalty</p>
          <table className="contest-table"><thead><tr><th>#</th><th>Problem</th><th>Points</th><th>Result</th><th>Wrong tries</th></tr></thead>
            <tbody>{r.problems.map((p) => <tr key={p.position}><td>{p.position}</td><td>{p.questionSlug}</td><td>{p.points}</td><td>{p.solved ? `Solved at ${clock(p.acceptedAtSec ?? 0)}` : "Not solved"}</td><td>{p.wrongAttempts}</td></tr>)}</tbody></table>
          <RatingLine r={r} endsAt={c.endsAt} onPending={result.reload} />
        </>
      )}</Resource>
      <h3>Standings</h3>
      <Board id={c.id} />
    </>
  );
}

function Board({ id, live }: { id: string; live?: boolean }) {
  const [n, setN] = useState(0);
  const [profile, setProfile] = useState<string | null>(null);
  useEffect(() => { if (!live) return; const t = setInterval(() => setN((v) => v + 1), 20_000); return () => clearInterval(t); }, [live]);
  const state = useResource(`contest-board:${id}:${n}`, () => leaderboard(id), 0);
  if (profile) return <ProfileView userId={profile} onBack={() => setProfile(null)} backLabel="Standings" />;
  return (
    <Resource state={state} label="the leaderboard">{(b) => b.items.length === 0 ? <p className="contest-note">Nobody has started yet.</p> : (
      <table className="contest-table"><thead><tr><th>Rank</th><th>Name</th><th>League</th><th>Points</th><th>Solved</th><th>Penalty</th></tr></thead>
        <tbody>{b.items.map((r) => <tr key={r.rank + r.name} data-you={r.isYou || undefined}><td>{r.rank}</td><td>{r.userId ? <button type="button" className="link-button" onClick={() => setProfile(r.userId!)}>{r.name}</button> : r.name}{r.isYou && " (you)"}</td><td>{r.league ? <LeagueBadge league={r.league} size="sm" /> : ""}</td><td>{r.score}</td><td>{r.solved}</td><td>{r.penaltyMin} min</td></tr>)}</tbody></table>
    )}</Resource>
  );
}

/* ---------- the timed round ---------- */

/** While a round is open the app fills the window like Code Studio, so the editor gets the height. */
function markLive(node: HTMLElement | null) {
  const root = node?.closest<HTMLElement>("[data-app-view]");
  if (node && root) { root.setAttribute("data-live", ""); return () => root.removeAttribute("data-live"); }
}

function Arena({ c, leave }: { c: ContestInfo; leave: () => void }) {
  const attempt = useResource<Attempt>(`contest-attempt:${c.id}`, () => getAttempt(c.id), 0);
  const problems = useResource(`contest-problems:${c.id}`, () => contestProblems(c.id), 60_000);
  const [current, setCurrent] = useState(0);
  const [tab, setTab] = useState<"problem" | "board">("problem");
  const [confirm, setConfirm] = useState(false);
  const [problem, setProblem] = useState("");
  const [bump, setBump] = useState(0);
  // The server is the clock: only the remaining seconds it reports are trusted, counted down here between refreshes.
  const [deadline, setDeadline] = useState<number | null>(null);
  useEffect(() => { if (attempt.data) setDeadline(Date.now() + attempt.data.remainingSec * 1000); }, [attempt.data]);
  const now = useNow(500);
  const left = deadline === null ? null : Math.max(0, Math.round((deadline - now) / 1000));
  const finished = attempt.data?.status === "FINISHED" || attempt.data?.status === "EXPIRED" || left === 0;
  useEffect(() => { const t = setInterval(() => attempt.reload(), 30_000); return () => clearInterval(t); }, [attempt.reload]);

  async function finish() {
    setProblem("");
    try { await finishAttempt(c.id); leave(); } catch (e) { setProblem(message(e)); }
  }
  const solved = useMemo(() => new Map((attempt.data?.problems ?? []).map((p) => [p.position, p])), [attempt.data]);
  const onDone = useCallback((kind: string) => { if (kind === "submit") { attempt.reload(); setBump((n) => n + 1); } }, [attempt.reload]);

  if (attempt.error && !attempt.data) return <EmptyState tone="error" icon="alert" title="Could not open your attempt" description={attempt.error} action={<Button onClick={attempt.reload}>Try again</Button>} />;
  if (!attempt.data || left === null) return <Loading label="Opening your attempt" />;
  if (finished) return <section className="contest-detail"><h2>{c.title}</h2><p className="contest-note">Your time is up. Your last judged submissions are counted.</p><div className="os-row"><Button variant="primary" onClick={leave}>See my result</Button></div></section>;

  return (
    <section className="contest-arena" ref={markLive}>
      <header className="contest-bar">
        <strong>{c.title}</strong>
        <span className="contest-clock" data-low={left < 300 || undefined} role="timer" aria-label="Time left">{clock(left)}</span>
        {confirm ? <span className="os-row">Finish now? You cannot go back in.<Button variant="primary" onClick={() => void finish()}>Yes, finish</Button><Button onClick={() => setConfirm(false)}>Keep going</Button></span>
          : <Button onClick={() => setConfirm(true)}>Finish</Button>}
      </header>
      {problem && <p className="app-alert" role="alert">{problem}</p>}
      <Resource state={problems} label="the problems">{(list) => (
        <>
          <nav className="contest-problems" aria-label="Problems">
            {list.map((p, i) => <button key={p.position} className="os-button" data-variant={i === current && tab === "problem" ? "default" : "quiet"} data-solved={solved.get(p.position)?.solved || undefined} onClick={() => { setCurrent(i); setTab("problem"); }}>
              {p.position}. {(p.question as { title?: string }).title ?? "Problem"} <small>{p.points}{solved.get(p.position)?.solved ? " ✓" : ""}</small></button>)}
            <button className="os-button" data-variant={tab === "board" ? "default" : "quiet"} onClick={() => setTab("board")}>Leaderboard</button>
          </nav>
          {tab === "board" ? <Board id={c.id} live key={bump} /> : list[current] && <Problem key={list[current].position} c={c} item={list[current]} onDone={onDone} />}
        </>
      )}</Resource>
    </section>
  );
}

function Problem({ c, item, onDone }: { c: ContestInfo; item: { position: number; points: number; question: unknown }; onDone: (kind: string) => void }) {
  const question = useMemo(() => toQuestion(item.question), [item.question]);
  const runner = useMemo(() => contestRunner(c.id, question.slug), [c.id, question.slug]);
  return (
    <Workspace problem={<><h2>{question.title} <small>{item.points} points</small></h2><ProblemPane question={question} /></>}>
      <Workbench draftId={`contest:${c.id}:${question.slug}`} draftLabel={question.title} title={question.title} starterCode={question.starterCode} runner={runner} judgedOnly inputHint={inputHintOf(question)} onDone={(kind) => onDone(kind)} signedInWhat="contest results" />
    </Workspace>
  );
}

/** What the contest did to the rating. While the contest is still being rated this checks again every 20 seconds. */
function RatingLine({ r, endsAt, onPending }: { r: Result; endsAt: string; onPending: () => void }) {
  const rating = r.rating ?? null;   // an older server sends no rating block
  const pending = rating?.status === "PENDING";
  useEffect(() => { if (!pending) return; const t = setInterval(onPending, 20_000); return () => clearInterval(t); }, [pending, onPending]);
  if (rating?.status === "RATED") {
    const d = rating.delta!;
    return <p className="contest-rating" data-direction={d > 0 ? "up" : d < 0 ? "down" : "flat"}><strong>Rating {d > 0 ? "+" : ""}{d}</strong> <span className="contest-note">{rating.ratingBefore} to {rating.ratingAfter}{rating.expectedRank ? ` · expected around place ${Math.round(rating.expectedRank)}, finished ${r.rank}` : ""}</span></p>;
  }
  if (pending) {
    const closes = new Date(endsAt);
    const open = closes.getTime() > Date.now();
    const at = closes.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    return <p className="contest-note">{open ? `Your rating changes after the contest closes on ${at}, once everyone's results are in.` : "The contest has closed. Your rating is being worked out and appears here in a moment."}</p>;
  }
  return r.ratingImpact ? <p className="contest-note">{r.ratingImpact}</p> : null;
}
