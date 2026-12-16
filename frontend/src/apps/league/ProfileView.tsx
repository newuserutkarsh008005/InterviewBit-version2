import { Button } from "../../ui";
import { profileOf } from "../contest/api.ts";
import { useResource } from "../data.ts";
import { Resource } from "../parts.tsx";
import { LeagueBadge, LeagueCard } from "./LeagueBadge.tsx";
import { ActivityView } from "../analytics/ActivityCalendar.tsx";
import { Avatar } from "./Person.tsx";
import "./league.css";
import "./leaderboard.css";

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : null);

/** A candidate's public profile: who they are, where they stand, what they have solved, and the badges they have earned. Only people on the leaderboard have one. */
export function ProfileView({ userId, onBack, backLabel = "Back" }: { userId: string; onBack: () => void; backLabel?: string }) {
  const state = useResource(`profile:${userId}`, () => profileOf(userId), 30_000);
  return (
    <div className="lb">
      <Button className="lb-back" onClick={onBack}>{"\u2190 "}{backLabel}</Button>
      <Resource state={state} label="this profile">{(p) => (
        <>
          <header className="lb-head" data-league={p.league.key}>
            <Avatar name={p.name} league={p.league} size="lg" />
            <div className="lb-head-text">
              <h2>{p.name}{p.isYou && <> <span className="lb-you-tag">you</span></>}</h2>
              <div className="lb-chips">
                <span className="lb-chip">Rank <b>#{p.rank}</b> of {p.outOf}</span>
                <span className="lb-chip">Rating <b>{p.rating}</b></span>
                <span className="lb-chip">{p.tier}</span>
                {p.memberSince && <span className="lb-chip">Member since {date(p.memberSince)}</span>}
              </div>
            </div>
          </header>
          {p.bio && <p className="lb-bio">{p.bio}</p>}
          <LeagueCard league={p.league} rating={p.rating} peak={p.peakLeague} />
          <ul className="lb-stats" aria-label="Summary">
            <li><small>Problems solved</small><b>{p.solved}</b></li>
            <li><small>Hard problems</small><b>{p.hardSolved}</b></li>
            <li><small>Peak rating</small><b>{p.peakRating}</b><span><LeagueBadge league={p.peakLeague} size="sm" /></span></li>
            <li><small>Badges</small><b>{p.badgesEarned}</b><span>of {p.badgesTotal}</span></li>
          </ul>
          <section aria-labelledby="pf-activity">
            <h3 id="pf-activity">Activity <span className="muted">· last 12 months</span></h3>
            <ActivityView activity={p.activity} compact />
          </section>
          <section aria-labelledby="pf-recent">
            <h3 id="pf-recent">Recently solved</h3>
            {p.recentSolved.length === 0 ? <p className="muted">No problems solved yet.</p> : (
              <ul className="lb-recent">{p.recentSolved.map((q) => (
                <li key={q.slug}><span className="lb-recent-title">{q.title}</span>{q.difficulty && <span className="lb-diff" data-level={q.difficulty.toLowerCase()}>{q.difficulty[0] + q.difficulty.slice(1).toLowerCase()}</span>}<time dateTime={q.solvedAt}>{date(q.solvedAt)}</time></li>
              ))}</ul>
            )}
          </section>
          <section aria-labelledby="pf-badges">
            <h3 id="pf-badges">Badges earned</h3>
            {p.badges.length === 0 ? <p className="muted">No badges earned yet.</p> : (
              <ul className="badge-grid">{p.badges.map((b) => (
                <li key={b.code} className="badge-tile" data-earned="true" data-rarity={b.rarity}>
                  <header><strong>{b.name}</strong><span className="badge-rarity">{b.rarity}</span></header>
                  <p>{b.description}</p>{b.earnedAt && <small className="app-muted">Earned {date(b.earnedAt)}</small>}
                </li>
              ))}</ul>
            )}
          </section>
        </>
      )}</Resource>
    </div>
  );
}
