import { useEffect } from "react";
import { listFailures, listSettings, siteApiLatency, siteOverview, siteRealtime, siteSeries, type SeriesMetric } from "../../../services/admin.ts";
import { useAdmin } from "../AdminContext.tsx";
import { buildAlerts, sum } from "../logic.ts";
import { FailureView } from "../ui/States.tsx";
import { StatCard } from "../ui/StatCard.tsx";
import { useLoad } from "../ui/useLoad.ts";

const POLL_MS = 30_000;

/** A number from a series: the total over the period. There is no earlier period to compare, so none is shown. */
function SeriesCard({ metric, label, range }: { metric: SeriesMetric; label: string; range: ReturnType<typeof useAdmin>["range"] }) {
  const s = useLoad(() => siteSeries(metric, range), [metric, range]);
  return <StatCard label={label} value={s.data ? sum(s.data.points) : undefined} loading={s.loading && !s.data} failure={s.failure && !s.data ? s.failure : undefined} previous={null} />;
}

export default function Overview() {
  const { range } = useAdmin();
  const overview = useLoad(() => siteOverview(range), [range]);
  const live = useLoad(siteRealtime, []);
  const failures = useLoad(() => listFailures(1), []);
  const settings = useLoad(listSettings, []);
  const api = useLoad(() => siteApiLatency(range), [range]);
  useEffect(() => { const id = setInterval(live.reload, POLL_MS); return () => clearInterval(id); }, [live.reload]);

  const o = overview.data;
  const card = (label: string, pick: (x: NonNullable<typeof o>) => { value: number; previous: number | null }, format?: (n: number) => string) => {
    const d = o ? pick(o) : undefined;
    return <StatCard label={label} value={d?.value} previous={d?.previous} format={format} loading={overview.loading && !o} failure={overview.failure && !o ? overview.failure : undefined} />;
  };
  const alerts = buildAlerts({
    failures: failures.data?.total, switchesOff: settings.data?.filter((s) => !s.value).map((s) => s.description),
    slowRoutes: api.data?.slice().sort((a, b) => b.p95 - a.p95).slice(0, 5),
  });
  const quiet = (l: { failure?: { kind: string } }) => l.failure ? ` (${l.failure.kind === "unavailable" ? "not available yet" : "could not load"})` : "";

  return (
    <div className="adm-work">
      <section aria-label="Key numbers" className="adm-section">
        <div className="adm-grid">
          {card("Visitors", (x) => x.visitors)}
          <SeriesCard metric="signups" label="Sign-ups" range={range} />
          <SeriesCard metric="submissions" label="Submissions" range={range} />
          <SeriesCard metric="interviews" label="Interviews" range={range} />
          <SeriesCard metric="errors" label="Errors" range={range} />
        </div>
        <p className="app-muted">Visitors compare with the period before. The other totals cover the chosen range only.</p>
      </section>
      <div className="adm-two">
        <section className="adm-card" aria-label="Live visitors">
          <h3>Live visitors</h3>
          {live.failure && !live.data ? <FailureView failure={live.failure} label="live visitors" onRetry={live.reload} /> : !live.data ? <p className="app-muted">Loading…</p> : (
            <>
              <p><strong className="co-score" style={{ fontSize: "1.8rem" }}>{live.data.active}</strong> active in the last 5 minutes</p>
              {live.data.pages.length === 0 ? <p className="app-muted">Nobody is on the site right now.</p> : <ul className="app-rows">{live.data.pages.map((p) => <li key={p.route}><div><span><code>{p.route}</code></span><small /><time>{p.visitors}</time></div></li>)}</ul>}
              <p className="app-muted">Refreshes every 30 seconds.</p>
            </>
          )}
        </section>
        <section className="adm-card" aria-label="System alerts">
          <h3>System alerts</h3>
          {alerts.length === 0 ? <p className="app-muted">Nothing needs attention from the signals that are available{quiet(failures)}{quiet(settings)}{quiet(api)}.</p> : (
            <ul className="app-rows">{alerts.map((a) => <li key={a.id}><div><span>{a.text}</span><small /><span className="adm-badge" data-tone={a.tone}>{a.tone === "bad" ? "problem" : "check"}</span></div></li>)}</ul>
          )}
          <p className="app-muted">Built from recorded failures, switched-off features and slow or failing API routes.</p>
        </section>
      </div>
    </div>
  );
}
