import type { League } from "../../services/profile.ts";
import "./league.css";

/** A shield in the league's colour with its division, and the name beside it. Decorative text is hidden from readers; the label says it all. */
export function LeagueBadge({ league, size = "md", showLabel = true }: { league: Pick<League, "key" | "label" | "division">; size?: "sm" | "md" | "lg"; showLabel?: boolean }) {
  return (
    <span className="league-badge" data-league={league.key} data-size={size} title={league.label}>
      <svg viewBox="0 0 24 28" role="img" aria-label={league.label} focusable="false">
        <path d="M12 1.5 22 5v8.6c0 6-4.1 10.6-10 13-5.9-2.4-10-7-10-13V5z" className="league-shield" />
        <path d="M12 4.6 19.2 7v6.7c0 4.4-3 7.8-7.2 9.9-4.2-2.1-7.2-5.5-7.2-9.9V7z" className="league-inner" />
        <text x="12" y="16.4" textAnchor="middle" className="league-mark">{league.division ?? "★"}</text>
      </svg>
      {showLabel && <span className="league-name">{league.label}</span>}
    </span>
  );
}

/** Where the player is in their league: the badge, the rating, and how far to the next division. */
export function LeagueCard({ league, rating, peak }: { league: League; rating: number; peak?: League }) {
  const pct = Math.round(league.progress * 100);
  return (
    <div className="league-card" data-league={league.key}>
      <LeagueBadge league={league} size="lg" showLabel={false} />
      <div className="league-body">
        <strong>{league.label}</strong>
        <span className="app-muted">Rating {rating}{peak && peak.rank > league.rank ? ` · best league ${peak.label}` : ""}</span>
        {league.next ? (
          <>
            <div className="league-meter" role="progressbar" aria-label={`Progress to ${league.next.label}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><i style={{ width: `${pct}%` }} /></div>
            <small className="app-muted">{league.next.pointsToNext} rating point{league.next.pointsToNext === 1 ? "" : "s"} to {league.next.label}</small>
          </>
        ) : <small className="app-muted">The top league. Rating {league.min} and above.</small>}
      </div>
    </div>
  );
}
