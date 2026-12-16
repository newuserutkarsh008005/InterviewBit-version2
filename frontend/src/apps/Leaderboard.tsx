import { useState } from "react";
import { Button, EmptyState } from "../ui";
import { message } from "./contest/errors.ts";
import { myRank, rankings, setListed, type Ranked } from "./contest/api.ts";
import { LeagueBadge, LeagueCard } from "./league/LeagueBadge.tsx";
import { Avatar } from "./league/Person.tsx";
import { ProfileView } from "./league/ProfileView.tsx";
import { LEAGUE_RANGES } from "./league/leagues.ts";
import { useResource } from "./data.ts";
import { App, Resource, SignedIn } from "./parts.tsx";
import "./league/league.css";
import "./league/leaderboard.css";

/** The overall ranking by rating, always one click away. A contest's own standings live inside that contest. */
export default function Leaderboard() {
  const me = useResource("rank-me", myRank, 10_000);
  const [page, setPage] = useState(1);
  const list = useResource(`rankings:${page}`, () => rankings(page), 15_000);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const toggle = async (visible: boolean) => { setBusy(true); setProblem(""); try { await setListed(visible); me.reload(); list.reload(); } catch (e) { setProblem(message(e)); } finally { setBusy(false); } };
  return (
    <App name="leaderboard" title="Leaderboard" meta="Everyone ranked by rating, highest first. Your rating changes with interviews, contests and practice. Contests count most, practice least.">
      <SignedIn what="the leaderboard">
        {open ? <ProfileView userId={open} onBack={() => setOpen(null)} backLabel="Leaderboard" /> : (
          <div className="lb">
            <Resource state={me} label="your ranking">{(m) => (
              <section aria-label="Your place">
                <div className="lb-you">
                  <LeagueCard league={m.league} rating={m.rating} />
                  <div className="lb-place">
                    <small>Your rank</small>
                    <b>{m.eligible && m.rank ? `#${m.rank}` : "\u2013"}</b>
                    <small>{m.eligible && m.outOf ? `of ${m.outOf} ranked` : m.notListedBecause ?? "You are not listed"}</small>
                  </div>
                </div>
                {problem && <p className="app-alert" role="alert">{problem}</p>}
                <div className="lb-visibility">
                  {m.visible ? <Button disabled={busy} onClick={() => void toggle(false)}>Hide me from the leaderboard</Button> : <Button variant="primary" disabled={busy} onClick={() => void toggle(true)}>Show me on the leaderboard</Button>}
                  <span className="muted">You are listed under your name with your rating and league, and anyone can open your profile.</span>
                </div>
              </section>
            )}</Resource>

            <Resource state={list} label="the leaderboard">{(p) => p.items.length === 0
              ? <EmptyState icon="inbox" title="Nobody is ranked yet" description={`People appear here automatically after ${p.minimumRatedActivities} rated activit${p.minimumRatedActivities === 1 ? "y" : "ies"}.`} />
              : (
                <section aria-labelledby="lb-rank">
                  <h2 id="lb-rank">Ranking <span className="muted">· {p.total} {p.total === 1 ? "person" : "people"}</span></h2>
                  <table className="lb-table">
                    <thead><tr><th className="rank">Rank</th><th>Candidate</th><th>League</th><th className="num">Rating</th></tr></thead>
                    <tbody>{p.items.map((r) => <Line key={r.userId} r={r} open={setOpen} />)}</tbody>
                  </table>
                  <div className="lb-pager">
                    <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
                    <span className="muted">Page {page} of {Math.max(1, Math.ceil(p.total / p.limit))}</span>
                    <Button disabled={page * p.limit >= p.total} onClick={() => setPage(page + 1)}>Next</Button>
                  </div>
                  <p className="muted">{p.ranking}</p>
                </section>
              )}</Resource>

            <section aria-labelledby="lb-leagues">
              <h3 id="lb-leagues">The leagues <span className="muted">· every league except Master has divisions III, II and I (I is highest)</span></h3>
              <ul className="lb-leagues">{LEAGUE_RANGES.map((l) => (
                <li key={l.key}><LeagueBadge league={{ key: l.key, label: l.name, division: null }} size="sm" /><small>{l.min}–{l.max}</small></li>
              ))}</ul>
            </section>
          </div>
        )}
      </SignedIn>
    </App>
  );
}

function Line({ r, open }: { r: Ranked; open: (id: string) => void }) {
  const place = r.rank <= 3 ? r.rank : null;
  return (
    <tr data-you={r.isYou || undefined} data-top={place ? "" : undefined}>
      <td className="rank">{place ? <span className="lb-medal" data-place={place} aria-label={`Rank ${r.rank}`}>{r.rank}</span> : r.rank}</td>
      <td><div className="lb-who"><Avatar name={r.name} league={r.league} /><button type="button" className="lb-name" onClick={() => open(r.userId)} title={`Open ${r.name}'s profile`}>{r.name}</button>{r.isYou && <span className="lb-you-tag">you</span>}</div></td>
      <td><LeagueBadge league={r.league} size="sm" /></td>
      <td className="num lb-rating">{r.rating}</td>
    </tr>
  );
}
