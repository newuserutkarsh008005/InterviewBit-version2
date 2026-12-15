import { useState } from "react";
import { aiUsage, getAiConfig, listSettings, putSetting, type AiConfig, type SettingRow } from "../../../services/admin.ts";
import { Switch } from "../../../ui";
import { useAdmin } from "../AdminContext.tsx";
import { compact } from "../logic.ts";
import { BarsChart, TimeSeriesChart } from "../ui/Charts.tsx";
import { ConfirmDialog } from "../ui/ConfirmDialog.tsx";
import { when } from "../ui/format.ts";
import { FailureView, Load } from "../ui/States.tsx";
import { StatCard } from "../ui/StatCard.tsx";
import { useLoad } from "../ui/useLoad.ts";

export default function AiVoice() {
  const { range } = useAdmin();
  const settings = useLoad(listSettings, []);
  const config = useLoad(getAiConfig, []);
  const usage = useLoad(() => aiUsage(range), [range]);
  const [pending, setPending] = useState<{ row: SettingRow; next: boolean } | null>(null);

  return (
    <div className="adm-work">
      <section className="adm-card" aria-label="Feature switches">
        <h3>Feature switches</h3>
        <p className="app-muted">A switch here overrides the server's environment setting until it is changed again. Every change needs a reason and is recorded in the audit log.</p>
        <Load state={settings} label="switches">{(rows) => (
          <ul className="app-rows">{rows.map((row) => (
            <li key={row.key}><div>
              <span><strong>{row.description}</strong><br /><small>{row.source === "override" ? `Set by an admin${row.updatedAt ? ` · ${when(row.updatedAt)}` : ""}` : "Using the server's default"}</small></span>
              <Switch label={row.value ? "On" : "Off"} checked={row.value} onChange={(next) => setPending({ row, next })} />
              <span />
            </div></li>
          ))}</ul>
        )}</Load>
        <ConfirmDialog open={pending !== null} onClose={() => setPending(null)} danger={pending?.next === false} confirmLabel={pending?.next ? "Turn on" : "Turn off"}
          title={pending ? `${pending.next ? "Turn on" : "Turn off"}: ${pending.row.description}` : ""}
          description={pending?.next === false ? "This takes effect within about 30 seconds and stops people using it until you turn it back on." : "People will be able to use it again within about 30 seconds."}
          onConfirm={async (reason) => { await putSetting(pending!.row.key, pending!.next, reason); settings.reload(); }} />
      </section>

      <section className="adm-card" aria-label="Usage">
        <h3>AI usage</h3>
        <Load state={usage} label="AI usage">{(u) => (
          <>
            <div className="adm-grid">
              <StatCard label="Calls" value={u.days.reduce((n, d) => n + d.calls, 0)} />
              <StatCard label="Failures" value={u.days.reduce((n, d) => n + d.failures, 0)} />
              <StatCard label="Voice interviews started" value={u.voice.started} />
              <StatCard label="Voice interviews finished" value={u.voice.finished} />
            </div>
            <h4>Calls per day</h4><TimeSeriesChart name="Calls" points={u.days.map((d) => ({ label: d.day, value: d.calls }))} />
            <div className="adm-two">
              <div><h4>Failures by reason</h4><BarsChart layout="horizontal" name="Failures" points={u.failuresByCode.map((f) => ({ label: f.code, value: f.count }))} /></div>
              <div><h4>Latency by feature</h4>
                <table className="adm-diff"><thead><tr><th scope="col">Feature</th><th scope="col" data-align="end">Calls</th><th scope="col" data-align="end">Average</th><th scope="col" data-align="end">p95</th></tr></thead>
                  <tbody>{u.features.map((f) => <tr key={f.feature}><th scope="row">{f.feature}</th><td data-align="end">{compact(f.calls)}</td><td data-align="end">{Math.round(f.avgMs)} ms</td><td data-align="end">{Math.round(f.p95Ms)} ms</td></tr>)}</tbody></table>
              </div>
            </div>
          </>
        )}</Load>
      </section>

      <section className="adm-card" aria-label="Provider configuration">
        <h3>Provider configuration</h3>
        {config.failure && !config.data ? <FailureView failure={config.failure} label="the AI configuration" onRetry={config.reload} /> : config.data ? <ConfigView c={config.data} /> : <p className="app-muted">Loading…</p>}
      </section>
    </div>
  );
}

function ConfigView({ c }: { c: AiConfig }) {
  return (
    <>
      <dl className="adm-kv">
        <dt>Evaluations</dt><dd>{c.enabled ? "Enabled" : "Disabled"}</dd>
        <dt>Provider</dt><dd>{c.provider.name}{c.provider.model ? ` · ${c.provider.model}` : ""}{c.provider.host ? ` · ${c.provider.host}` : ""}</dd>
        <dt>Credentials</dt><dd>{c.provider.apiKeyConfigured ? "Configured" : "Not configured"}</dd><dt>Reachable</dt><dd>{c.provider.available ? "Yes" : "No"}</dd>
        <dt>Per user per day</dt><dd>{c.budget.perUserPerDay}</dd><dt>Everyone per day</dt><dd>{c.budget.globalPerDay}</dd>
        <dt>Request timeout</dt><dd>{c.timing.requestTimeoutMs} ms</dd><dt>Background worker</dt><dd>{c.timing.backgroundWorker ? "Running" : "Off"}</dd>
      </dl>
      <p className="adm-note">{c.changeProcess}</p>
    </>
  );
}
