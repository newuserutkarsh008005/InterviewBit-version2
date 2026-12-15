import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Button, SegmentedControl } from "../../../ui";
import {
  SERIES_METRICS, siteApiLatency, siteApps, siteDevices, siteError, siteErrors, siteFunnels, siteGeo, sitePages, sitePerformance, siteOverview, siteRealtime, siteReferrers, siteRetention, siteSeries, userJourney,
  type ApiRow, type ErrorGroup, type Range, type SeriesMetric, type TableRow, type VitalRow,
} from "../../../services/admin.ts";
import { useAdmin } from "../AdminContext.tsx";
import { compact, conversion, percent, retentionPercent, seconds, VITAL_GOOD } from "../logic.ts";
import { BarsChart, TimeSeriesChart } from "../ui/Charts.tsx";
import { when } from "../ui/format.ts";
import { cell, SimpleTable, type SimpleColumn } from "../ui/SimpleTable.tsx";
import { FailureView, Load } from "../ui/States.tsx";
import { StatCard } from "../ui/StatCard.tsx";
import { useLoad } from "../ui/useLoad.ts";

const TABS = [
  { value: "traffic", label: "Traffic" }, { value: "pages", label: "Pages & apps" }, { value: "realtime", label: "Realtime" }, { value: "acquisition", label: "Acquisition" },
  { value: "funnels", label: "Funnels & retention" }, { value: "performance", label: "Performance" }, { value: "errors", label: "Errors" }, { value: "journey", label: "User journey" },
] as const;
type Tab = (typeof TABS)[number]["value"];
const METRIC_LABEL: Record<SeriesMetric, string> = { visitors: "Visitors", pageViews: "Page views", sessions: "Sessions", signups: "Sign-ups", submissions: "Submissions", interviews: "Interviews", errors: "Errors" };

export default function SiteAnalytics() {
  const { sub } = useParams();
  const navigate = useNavigate();
  const { range } = useAdmin();
  const tab: Tab = TABS.some((t) => t.value === sub) ? (sub as Tab) : "traffic";
  return (
    <div className="adm-work">
      <SegmentedControl label="Analytics view" value={tab} onChange={(t) => navigate(`/admin/site/${t}`)} options={TABS.map((t) => ({ value: t.value, label: t.label }))} />
      <p className="app-muted">First-party measurements only. Visitors are anonymous; no IP addresses, search text, form contents, source code or interview answers are collected.</p>
      {tab === "traffic" ? <Traffic range={range} /> : tab === "pages" ? <PagesApps range={range} /> : tab === "realtime" ? <Realtime /> : tab === "acquisition" ? <Acquisition range={range} />
        : tab === "funnels" ? <Funnels range={range} /> : tab === "performance" ? <Performance range={range} /> : tab === "errors" ? <Errors range={range} /> : <Journey />}
    </div>
  );
}

function Traffic({ range }: { range: Range }) {
  const o = useLoad(() => siteOverview(range), [range]);
  const [metric, setMetric] = useState<SeriesMetric>("visitors");
  const series = useLoad(() => siteSeries(metric, range, "day"), [metric, range]);
  return (
    <>
      {o.failure && !o.data ? <FailureView failure={o.failure} label="the overview" onRetry={o.reload} /> : (
        <div className="adm-grid">
          <StatCard label="Visitors" value={o.data?.visitors.value} previous={o.data?.visitors.previous} loading={o.loading && !o.data} />
          <StatCard label="Sessions" value={o.data?.sessions.value} previous={o.data?.sessions.previous} loading={o.loading && !o.data} />
          <StatCard label="Page views" value={o.data?.pageViews.value} previous={o.data?.pageViews.previous} loading={o.loading && !o.data} />
          <StatCard label="Pages per session" value={o.data?.pagesPerSession.value} previous={o.data?.pagesPerSession.previous} format={(n) => n.toFixed(1)} loading={o.loading && !o.data} />
          <StatCard label="Average time" value={o.data?.avgDurationSec.value} previous={o.data?.avgDurationSec.previous} format={seconds} loading={o.loading && !o.data} />
          <StatCard label="Bounce rate" value={o.data?.bounceRate.value} previous={o.data?.bounceRate.previous} format={percent} loading={o.loading && !o.data} />
          {o.data?.newVisitors !== undefined && o.data.returningVisitors !== undefined && <StatCard label="New vs returning" value={o.data.newVisitors} hint={`${compact(o.data.returningVisitors)} returning`} />}
        </div>
      )}
      <section className="adm-card" aria-label="Trend">
        <div className="adm-row"><h3>Trend</h3>
          <label className="app-select">Metric<select value={metric} onChange={(e) => setMetric(e.target.value as SeriesMetric)}>{SERIES_METRICS.map((m) => <option key={m} value={m}>{METRIC_LABEL[m]}</option>)}</select></label></div>
        <Load state={series} label="the trend">{(s) => <TimeSeriesChart name={METRIC_LABEL[metric]} points={s.points.map((p) => ({ label: p.t.slice(0, 10), value: p.value }))} />}</Load>
      </section>
    </>
  );
}

function Rows({ load, label, columns, caption, chart }: { load: ReturnType<typeof useLoad<TableRow[]>>; label: string; caption: string; columns: SimpleColumn<TableRow>[]; chart?: { key: string; value: string } }) {
  return (
    <Load state={load} label={label} empty={(r) => r.length === 0}>{(rows) => (
      <>
        {chart && <BarsChart layout="horizontal" name={chart.value} points={rows.slice(0, 10).map((r) => ({ label: String(r[chart.key] ?? "—"), value: Number(r[chart.value]) || 0 }))} />}
        <SimpleTable caption={caption} columns={columns} rows={rows} rowKey={(r) => JSON.stringify(r)} />
      </>
    )}</Load>
  );
}
const col = (key: string, label: string, fmt?: (n: number) => string, align?: "end"): SimpleColumn<TableRow> => ({ key, label, align, render: (r) => cell(r[key], fmt) });

function PagesApps({ range }: { range: Range }) {
  const pages = useLoad(() => sitePages(range), [range]);
  const apps = useLoad(() => siteApps(range), [range]);
  return (
    <div className="adm-two">
      <section className="adm-card" aria-label="Pages"><h3>Top pages</h3>
        <Rows load={pages} label="pages" caption="Top pages" chart={{ key: "route", value: "views" }} columns={[col("route", "Page"), col("views", "Views", compact, "end"), col("visitors", "Visitors", compact, "end"), col("avgDurationSec", "Avg time", seconds, "end"), col("entryRate", "Entry", percent, "end"), col("exitRate", "Exit", percent, "end")]} /></section>
      <section className="adm-card" aria-label="Apps"><h3>OS app usage</h3>
        <Rows load={apps} label="app usage" caption="OS app usage" chart={{ key: "app", value: "opens" }} columns={[col("app", "App"), col("opens", "Opens", compact, "end"), col("visitors", "Visitors", compact, "end"), col("avgDurationSec", "Avg time open", seconds, "end")]} /></section>
    </div>
  );
}

function Realtime() {
  const live = useLoad(siteRealtime, []);
  useEffect(() => { const id = setInterval(live.reload, 15_000); return () => clearInterval(id); }, [live.reload]);
  return (
    <section className="adm-card" aria-label="Realtime"><h3>Right now</h3>
      {live.failure && !live.data ? <FailureView failure={live.failure} label="realtime visitors" onRetry={live.reload} /> : !live.data ? <p className="app-muted">Loading…</p> : (
        <>
          <StatCard label="Active in the last 5 minutes" value={live.data.active} />
          <SimpleTable caption="What visitors are looking at" rows={live.data.pages} rowKey={(p) => p.route} empty="Nobody is on the site right now." columns={[{ key: "r", label: "Page", render: (p) => <code>{p.route}</code> }, { key: "v", label: "Visitors", align: "end", render: (p) => p.visitors }]} />
          <p className="app-muted">Refreshes every 15 seconds.</p>
        </>
      )}
    </section>
  );
}

function Acquisition({ range }: { range: Range }) {
  const ref = useLoad(() => siteReferrers(range), [range]);
  const geo = useLoad(() => siteGeo(range), [range]);
  const dev = useLoad(() => siteDevices(range), [range]);
  return (
    <>
      <div className="adm-two">
        <section className="adm-card" aria-label="Referrers"><h3>Referrers</h3><Rows load={ref} label="referrers" caption="Referrers" columns={[col("host", "Source"), col("visitors", "Visitors", compact, "end"), col("sessions", "Sessions", compact, "end")]} /></section>
        <section className="adm-card" aria-label="Geography"><h3>Countries</h3><Rows load={geo} label="geography" caption="Countries" columns={[col("country", "Country"), col("visitors", "Visitors", compact, "end")]} /></section>
      </div>
      <section className="adm-card" aria-label="Devices"><h3>Devices, browsers and systems</h3><Rows load={dev} label="devices" caption="Devices" columns={[col("kind", "Kind"), col("name", "Name"), col("visitors", "Visitors", compact, "end")]} /></section>
    </>
  );
}

function Funnels({ range }: { range: Range }) {
  const funnels = useLoad(() => siteFunnels(range), [range]);
  const retention = useLoad(() => siteRetention(range), [range]);
  return (
    <>
      <section className="adm-section" aria-label="Funnels"><h3>Funnels</h3>
        <Load state={funnels} label="funnels" empty={(f) => f.length === 0}>{(list) => <div className="adm-two">{list.map((f) => (
          <div key={f.key} className="adm-card"><h4>{f.label}</h4>
            <SimpleTable caption={f.label} rows={conversion(f.steps)} rowKey={(s) => s.label} columns={[
              { key: "l", label: "Step", render: (s) => s.label }, { key: "c", label: "People", align: "end", render: (s) => compact(s.count) },
              { key: "a", label: "Of first", align: "end", render: (s) => (s.ofFirst === null ? "—" : percent(s.ofFirst)) }, { key: "p", label: "Of previous", align: "end", render: (s) => (s.ofPrevious === null ? "—" : percent(s.ofPrevious)) }]} /></div>
        ))}</div>}</Load>
      </section>
      <section className="adm-card" aria-label="Retention"><h3>Weekly retention</h3>
        <Load state={retention} label="retention" empty={(r) => r.length === 0}>{(cohorts) => (
          <SimpleTable caption="Weekly cohorts" rows={cohorts} rowKey={(c) => c.week} columns={[
            { key: "w", label: "Cohort week", render: (c) => c.week }, { key: "s", label: "Visitors", align: "end", render: (c) => compact(c.size) },
            ...Array.from({ length: Math.max(...cohorts.map((c) => c.retained.length)) }, (_, i): SimpleColumn<(typeof cohorts)[number]> => ({ key: `w${i}`, label: i === 0 ? "Week 0" : `+${i}`, align: "end", render: (c) => { const p = retentionPercent(c)[i]; return p === null || p === undefined ? "—" : percent(p); } }))]} />
        )}</Load>
      </section>
    </>
  );
}

const ratingTone = (r: VitalRow["rating"]) => (r === "good" ? "good" : r === "poor" ? "bad" : "warn");
const vitalText = (metric: string, v: number) => (metric === "CLS" ? v.toFixed(3) : `${Math.round(v)} ms`);

function Performance({ range }: { range: Range }) {
  const vitals = useLoad(() => sitePerformance(range), [range]);
  const api = useLoad(() => siteApiLatency(range), [range]);
  return (
    <>
      <section className="adm-card" aria-label="Web vitals"><h3>Web vitals by page</h3>
        <p className="app-muted">75th percentile of real visits (sampled). Good / needs improvement thresholds: {Object.entries(VITAL_GOOD).map(([m, [g, p]]) => `${m} ${g}/${p}`).join(", ")}.</p>
        <Load state={vitals} label="web vitals" empty={(v) => v.length === 0}>{(rows) => (
          <SimpleTable caption="Web vitals" rows={rows} rowKey={(r) => `${r.route}:${r.metric}`} columns={[
            { key: "r", label: "Page", render: (r) => <code>{r.route}</code> }, { key: "m", label: "Metric", render: (r) => r.metric }, { key: "v", label: "p75", align: "end", render: (r) => vitalText(r.metric, r.p75) },
            { key: "n", label: "Samples", align: "end", render: (r) => compact(r.samples) }, { key: "g", label: "Rating", render: (r) => <span className="adm-badge" data-tone={ratingTone(r.rating)}>{r.rating.replace("-", " ")}</span> }]} />
        )}</Load>
      </section>
      <section className="adm-card" aria-label="API latency"><h3>API latency</h3>
        <Load state={api} label="API latency" empty={(v) => v.length === 0}>{(rows: ApiRow[]) => (
          <SimpleTable caption="API latency" rows={rows} rowKey={(r) => `${r.method ?? ""}${r.route}`} columns={[
            { key: "r", label: "Route", render: (r) => <code>{r.method ? `${r.method} ` : ""}{r.route}</code> }, { key: "c", label: "Requests", align: "end", render: (r) => compact(r.count) },
            { key: "e", label: "Errors", align: "end", render: (r) => percent(r.errorRate) }, { key: "a", label: "p50", align: "end", render: (r) => `${Math.round(r.p50)} ms` },
            { key: "b", label: "p95", align: "end", render: (r) => `${Math.round(r.p95)} ms` }, { key: "d", label: "p99", align: "end", render: (r) => `${Math.round(r.p99)} ms` }]} />
        )}</Load>
      </section>
    </>
  );
}

function Errors({ range }: { range: Range }) {
  const { openDrawer } = useAdmin();
  const errors = useLoad(() => siteErrors(range), [range]);
  return (
    <section className="adm-card" aria-label="Errors"><h3>Client errors, grouped</h3>
      <Load state={errors} label="errors" empty={(e) => e.length === 0}>{(rows) => (
        <SimpleTable caption="Error groups" rows={rows} rowKey={(e) => e.hash} onOpen={(e) => openDrawer({ key: e.hash, title: "Error details", content: <ErrorPanel hash={e.hash} /> })} openLabel={(e) => `Show details of ${e.message}`} columns={[
          { key: "m", label: "Message", render: (e) => e.message }, { key: "r", label: "Page", render: (e) => <code>{e.route ?? "—"}</code> }, { key: "c", label: "Count", align: "end", render: (e) => compact(e.count) }, { key: "l", label: "Last seen", render: (e) => when(e.lastSeen) }]} />
      )}</Load>
    </section>
  );
}
function ErrorPanel({ hash }: { hash: string }) {
  const e = useLoad(() => siteError(hash), [hash]);
  return <Load state={e} label="this error">{(g: ErrorGroup & { samples?: unknown[] }) => (
    <>
      <dl className="adm-kv"><dt>Message</dt><dd>{g.message}</dd><dt>Page</dt><dd>{g.route ?? "—"}</dd><dt>Count</dt><dd>{g.count}</dd><dt>First seen</dt><dd>{when(g.firstSeen)}</dd><dt>Last seen</dt><dd>{when(g.lastSeen)}</dd><dt>Group</dt><dd><code>{g.hash}</code></dd></dl>
      <h3>Recent occurrences</h3>
      {g.samples?.length ? <pre className="adm-pre">{JSON.stringify(g.samples, null, 2)}</pre> : <p className="app-muted">No samples kept.</p>}
    </>
  )}</Load>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function Journey() {
  const [text, setText] = useState("");
  const [id, setId] = useState("");
  const journey = useLoad(id ? () => userJourney(id) : null, [id]);
  return (
    <section className="adm-card" aria-label="User journey"><h3>User journey</h3>
      <p className="app-muted">Recent pages, apps and events for one signed-in user, for support. Find the user's id in the Users section.</p>
      <form className="adm-row" onSubmit={(e) => { e.preventDefault(); if (UUID.test(text.trim())) setId(text.trim()); }}>
        <label className="app-select">User id<input value={text} placeholder="00000000-0000-0000-0000-000000000000" onChange={(e) => setText(e.target.value)} /></label>
        <Button type="submit" disabled={!UUID.test(text.trim())}>Show journey</Button>
      </form>
      {id && <Load state={journey} label="the journey" empty={(j) => j.length === 0}>{(steps) => <SimpleTable caption="Journey" rows={steps} rowKey={(s) => `${s.at}${s.type}${s.route ?? s.app ?? s.name ?? ""}`} columns={[{ key: "t", label: "When", render: (s) => when(s.at) }, { key: "y", label: "Event", render: (s) => s.type }, { key: "w", label: "Where", render: (s) => s.app ?? s.route ?? s.name ?? "—" }]} />}</Load>}
    </section>
  );
}
