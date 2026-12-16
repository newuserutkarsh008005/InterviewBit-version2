import { getBadges } from "../services/profile.ts";
import { LeagueBadge } from "./league/LeagueBadge.tsx";
import { Link } from "react-router-dom";
import { listDrafts } from "../os/drafts/store.ts";
import { useItems } from "../os/local/collection.ts";
import { Icon } from "../ui";
import { useShell } from "./context.ts";
import { day, isOpen, useHistory, useViewState } from "./data.ts";
import { getDashboard } from "../services/learning.ts";
import { LineChart } from "./charts.tsx";
import { useResource } from "./data.ts";
import { App, Resource, SignedIn, verdictLabel } from "./parts.tsx";

export default function Dashboard() {
  const { user, owner } = useShell();
  const history = useHistory();
  const notes = useItems("notes", owner).items.slice(0, 3);
  const drafts = listDrafts(owner).slice(0, 5);
  useViewState("dashboard", null);
  const stats = useResource(user ? "dashboard" : null, getDashboard, 30_000);
  const league = useResource(user ? "badges" : null, getBadges, 30_000);
  return (
    <App name="dashboard" title={user?.name ? `Welcome back, ${user.name}` : "Dashboard"} meta={new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}>
      <div className="dash">
        <section className="dash-now" aria-label="Interviews">
          <h2>Interviews</h2>
          <SignedIn what="Your interview history">
            <Resource state={history} label="history">{(data) => {
              const open = data.items.find(isOpen);
              const solved = data.items.reduce((sum, row) => sum + (row.questions?.filter((q) => q.status === "SOLVED").length ?? 0), 0);
              return (
                <>
                  {open
                    ? <Link className="dash-resume" to={`/interviews/${open.id}`}><Icon name="tutor" /><span><strong>Resume your {open.mode.toLowerCase()} interview</strong><small>{open.status.toLowerCase()} since {day(open.createdAt)}</small></span><Icon name="chevronRight" /></Link>
                    : <Link className="dash-resume" to="/interview"><Icon name="tutor" /><span><strong>Start an interview</strong><small>No session is open</small></span><Icon name="chevronRight" /></Link>}
                  <dl className="dash-figures">
                    <div><dt>Rating</dt><dd>{stats.data?.rating ?? user?.rating ?? "Not set"}{league.data && <> <LeagueBadge league={league.data.league} size="sm" /></>}</dd></div>
                    <div><dt>Solved</dt><dd>{stats.data ? stats.data.questionsSolved : "…"}</dd></div>
                    <div><dt>Acceptance</dt><dd>{stats.data ? (stats.data.accuracy === null ? "None yet" : `${Math.round(stats.data.accuracy * 100)}%`) : "…"}</dd></div>
                    <div><dt>Streak</dt><dd>{stats.data ? `${(stats.data.streak?.current ?? 0)} day${(stats.data.streak?.current ?? 0) === 1 ? "" : "s"}` : "…"}</dd></div>
                  </dl>
                  {stats.data && stats.data.ratingProgression.length > 1 && <LineChart label="Rating" height={110} points={stats.data.ratingProgression.map((r) => ({ x: Date.parse(r.createdAt), y: r.rating, label: day(r.createdAt) }))} />}
                  {stats.error && !stats.data && <p className="app-alert" role="alert">Could not load your statistics: {stats.error} <button type="button" onClick={stats.reload}>Try again</button></p>}
                  {data.items.length > 0 && <ul className="app-rows">{data.items.slice(0, 5).map((row) => (
                    <li key={row.id}><Link to={`/interviews/${row.id}`}><span>{row.mode.toLowerCase()}</span><small>{row.status.toLowerCase()}</small><time dateTime={row.createdAt}>{day(row.createdAt)}</time></Link></li>
                  ))}</ul>}
                </>
              );
            }}</Resource>
          </SignedIn>
        </section>
        <section aria-label="Code you were writing">
          <h2>Code you were writing</h2>
          {drafts.length === 0 ? <p className="app-muted">Nothing yet. <Link to="/questions">Pick a problem</Link> and your draft appears here.</p> : (
            <ul className="app-rows">{drafts.map((draft) => {
              const [kind, ref] = draft.id.split(":");
              const to = kind === "practice" ? `/studio/${ref}` : kind === "interview" ? `/interviews/${ref}` : "/studio";
              return <li key={draft.id}><Link to={to}><span>{draft.label || "Untitled"}</span><small>{kind === "scratch" ? "scratchpad" : kind}</small><time>{draft.language}</time></Link></li>;
            })}</ul>
          )}
          <h2>Recent notes</h2>
          {notes.length === 0 ? <p className="app-muted"><Link to="/notebook">Write your first note</Link>.</p> : (
            <ul className="app-rows">{notes.map((note) => <li key={note.id}><Link to={`/notebook/${note.id}`}><span>{note.title || "Untitled"}</span><small>{note.body.slice(0, 40)}</small></Link></li>)}</ul>
          )}
        </section>
      </div>
    </App>
  );
}
