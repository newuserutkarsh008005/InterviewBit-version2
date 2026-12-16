import { useMemo } from "react";
import { Link } from "react-router-dom";
import { getAccountStatistics, getFocusAnalytics } from "../services/intelligence.ts";
import { getDashboard, getDifficulty, getInsights, getStressAnalytics } from "../services/learning.ts";
import { Meter } from "./charts.tsx";
import { useShell } from "./context.ts";
import { useResource } from "./data.ts";
import { load as loadFocus, totals as focusTotals } from "./focus/store.ts";
import { evaluate, LADDERS, totalEarned, type Facts } from "./milestones.ts";
import { App, Resource, SignedIn, Unavailable } from "./parts.tsx";
import { ActivityCalendar } from "./analytics/ActivityCalendar.tsx";
import { getBadges, type Badge, type BadgeCategory } from "../services/profile.ts";
import { LeagueCard } from "./league/LeagueBadge.tsx";
import "./league/league.css";

export default function Achievements() {
  const { owner, user } = useShell();
  const dash = useResource(user ? "dashboard" : null, getDashboard, 30_000);
  const diff = useResource(user ? "difficulty" : null, getDifficulty, 30_000);
  const insights = useResource(user ? "insights" : null, getInsights, 60_000);
  const account = useResource(user ? "account-statistics" : null, getAccountStatistics, 60_000);
  const stress = useResource(user ? "stress-analytics" : null, getStressAnalytics, 60_000);
  const focus = useResource(user ? "focus-analytics-365" : null, () => getFocusAnalytics(365), 60_000);
  const badges = useResource(user ? "badges" : null, getBadges, 30_000);

  const local = useMemo(() => focusTotals(loadFocus(owner).history, 365).completed, [owner, focus.data]);
  // a figure is only evaluated when its source answered; otherwise the ladder says what is missing
  const missing: Partial<Record<keyof Facts, string>> = {};
  if (!diff.data) missing.hardSolved = missing.acceptedSubmissions = diff.error ?? "loading";
  if (!insights.data) missing.topicsMastered = insights.error ?? "loading";
  if (!account.data) missing.interviews = account.error ?? "loading";
  if (!stress.data) missing.stressSessions = stress.error ?? "loading";
  const d = dash.data;
  const facts: Facts = {
    solved: d?.questionsSolved ?? 0, hardSolved: diff.data?.find((r) => r.difficulty === "HARD")?.solved ?? 0, acceptedSubmissions: diff.data?.reduce((n, r) => n + r.accepted, 0) ?? 0,
    currentStreak: d?.streak.current ?? 0, bestStreak: d?.streak.longest ?? 0, interviews: account.data?.interviews.COMPLETED ?? 0,
    ratedInterviews: d?.ratingProgression.length ?? 0, topicsMastered: insights.data?.strengths.filter((s) => s.level === "topic").length ?? 0,
    topicsExplored: d?.topics.filter((t) => t.attempted > 0).length ?? 0, focusSessions: focus.data?.completed ?? local, stressSessions: stress.data?.sessions ?? 0,
  };
  const rows = evaluate(facts, LADDERS.filter((l) => !missing[l.id]));
  const hidden = LADDERS.filter((l) => missing[l.id]);
  const { earned, total } = totalEarned(rows);

  return (
    <App name="achievements" title="Achievements" meta="Your league, badges and milestones are all calculated from your own activity, so they always match your statistics.">
      <SignedIn what="Your achievements">
        <Resource state={dash} label="your statistics">{(s) => (
          <div className="ana">
            <dl className="ana-figures">
              <div><dt>Problems solved</dt><dd>{s.questionsSolved}<small> of {s.questionsAttempted} tried</small></dd></div>
              <div><dt>Current streak</dt><dd>{s.streak.current}<small> day{s.streak.current === 1 ? "" : "s"}, best {s.streak.longest}</small></dd></div>
              <div><dt>Milestones</dt><dd>{earned}<small> of {total} earned</small></dd></div>
              <div><dt>Rating</dt><dd>{s.rating}</dd></div>
            </dl>
            <Resource state={badges} label="your league and badges">{(b) => (
              <>
                <section aria-labelledby="ach-league"><h2 id="ach-league">League</h2><LeagueCard league={b.league} rating={b.rating} peak={b.peakLeague} /></section>
                <section aria-labelledby="ach-badges"><h2 id="ach-badges">Badges <small className="app-muted">{b.earned} of {b.total} earned</small></h2><BadgeGroups badges={b.badges} /></section>
              </>
            )}</Resource>
            <section aria-labelledby="ach-xp"><h2 id="ach-xp">Developer XP and level</h2>
              <Unavailable icon="analytics" title="XP is not available" missing="The server has no XP, level or points API, so no XP is shown. Milestones below are counts of real activity, not points." />
            </section>
            <section aria-labelledby="ach-activity"><h2 id="ach-activity">Activity</h2><ActivityCalendar /></section>
            <section aria-labelledby="ach-ladders"><h2 id="ach-ladders">Milestones</h2>
              <ul className="ach-list">{rows.map((r) => (
                <li key={r.id} data-complete={r.next === null}>
                  <div className="ach-head"><strong>{r.title}</strong><span>{r.value} {r.value === 1 ? r.unit.replace(/s$/, "") : r.unit}</span></div>
                  <ol className="ach-tiers" aria-label={`${r.title} tiers`}>{r.tiers.map((t) => <li key={t.target} data-earned={t.earned}><span aria-hidden>{t.earned ? "✓" : "○"}</span> {t.target}<span className="os-sr-only">{t.earned ? " earned" : " not yet"}</span></li>)}</ol>
                  {r.next !== null ? <><Meter value={Math.round(r.progress * 100)} max={100} label={`${r.title}: progress to ${r.next}`} /><small className="app-muted">{r.next - r.value} more to reach {r.next}</small></> : <small className="app-muted">Every tier earned.</small>}
                  <small className="app-muted ach-rule">{r.rule}</small>
                </li>
              ))}</ul>
              {hidden.length > 0 && <p className="app-muted">Not shown, because the figure could not be loaded: {hidden.map((l) => `${l.title} (${missing[l.id]})`).join("; ")}.</p>}
              {rows.length > 0 && earned === 0 && <p className="app-muted">Nothing earned yet. <Link to="/adaptive">Start a practice session</Link> to begin.</p>}
            </section>
          </div>
        )}</Resource>
      </SignedIn>
    </App>
  );
}

const GROUPS: Array<{ id: BadgeCategory; title: string }> = [{ id: "league", title: "Leagues" }, { id: "streak", title: "Consistency" }, { id: "practice", title: "Practice" }, { id: "contest", title: "Contests" }, { id: "interview", title: "Interviews" }];
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : null);

function BadgeGroups({ badges }: { badges: Badge[] }) {
  return (
    <div className="badge-groups">
      {GROUPS.map((g) => {
        const list = badges.filter((b) => b.category === g.id);
        if (!list.length) return null;
        return (
          <div key={g.id}>
            <h3 className="app-muted">{g.title} · {list.filter((b) => b.earned).length}/{list.length}</h3>
            <ul className="badge-grid">{list.map((b) => (
              <li key={b.code} className="badge-tile" data-earned={b.earned} data-rarity={b.rarity}>
                <header><strong>{b.name}</strong><span className="badge-rarity">{b.rarity}</span></header>
                <p>{b.description}</p>
                {b.earned ? <small className="app-muted">Earned{when(b.earnedAt) ? ` ${when(b.earnedAt)}` : ""}</small>
                  : b.progress ? <><Meter value={b.progress.current} max={b.progress.target} label={`${b.name}: ${b.progress.current} of ${b.progress.target}`} /><small className="app-muted">{b.progress.current} of {b.progress.target}</small></> : <small className="app-muted">Not yet earned</small>}
              </li>
            ))}</ul>
          </div>
        );
      })}
    </div>
  );
}
