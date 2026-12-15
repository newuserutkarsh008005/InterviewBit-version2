import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api.ts";
import { useActivity } from "../os/activity/bus.ts";
import { appStorageBytes, deviceReadings, formatBytes, framesPerSecond, heapReading } from "../os/diagnostics/readings.ts";
import { listDrafts } from "../os/drafts/store.ts";
import { useItems } from "../os/local/collection.ts";
import { windowRows, workspaceRows } from "../os/wm/overview.ts";
import { APPS } from "../os/desktop/apps.ts";
import { listFocusSessions } from "../services/intelligence.ts";
import { Button } from "../ui";
import { useShell } from "./context.ts";
import { useResource } from "./data.ts";
import { clockText, elapsedSec, load as loadFocus, overran } from "./focus/store.ts";
import { App, verdictLabel } from "./parts.tsx";

type Health = { label: string; tone: "good" | "bad" | "idle"; detail: string; ms?: number; at: Date };

async function probe(): Promise<Health> {
  const began = performance.now();
  try {
    const response = await fetch("/health", { signal: AbortSignal.timeout(8000), headers: { Accept: "application/json" } });
    const body = (await response.json()) as { status?: string; database?: string };
    const ms = Math.round(performance.now() - began);
    if (body.status === "ok") return { label: "Operational", tone: "good", detail: `Server and database answered.`, ms, at: new Date() };
    if (body.status === "disabled") return { label: "Check disabled", tone: "idle", detail: "The server has health checks turned off.", ms, at: new Date() };
    return { label: "Degraded", tone: "bad", detail: `Database: ${body.database ?? "unknown"}.`, ms, at: new Date() };
  } catch {
    return { label: "Unreachable", tone: "bad", detail: "No health answer from the server.", at: new Date() };
  }
}

const appLabel = (id: string) => APPS.find((a) => a.id === id)?.label ?? id;
const STATE_TEXT = { focused: "In front", visible: "Visible", minimized: "Minimized", elsewhere: "Other workspace" } as const;
const ago = (at: number | null, now: number) => (at === null ? "none yet" : now - at < 2000 ? "just now" : `${Math.round((now - at) / 1000)} s ago`);

export default function Monitor() {
  const { owner, session, windows, user, prefs, updatePrefs, host } = useShell();
  const activity = useActivity();
  const [health, setHealth] = useState<Health | null>(null);
  const [storage, setStorage] = useState<StorageEstimate | null>(null);
  const [languages, setLanguages] = useState("");
  const [fps, setFps] = useState<number | "measuring" | null>(null);
  // One tick a second keeps timers and the heap reading live. Nothing else polls: the server is rate limited.
  const [now, setNow] = useState(() => Date.now());
  const notes = useItems("notes", owner).items.length;
  const snippets = useItems("snippets", owner).items.length;
  const check = useCallback(() => {
    setHealth(null);
    void probe().then(setHealth);
    void navigator.storage?.estimate?.().then(setStorage);
  }, []);
  useEffect(check, [check]); // once: no polling against a rate-limited server
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);

  const focusSessions = useResource(user ? `monitor-focus:${user.id}` : null, () => listFocusSessions(10), 15_000);
  const localFocus = loadFocus(owner).active;
  const serverFocus = focusSessions.data?.items.find((s) => s.status === "ACTIVE");

  const wins = windowRows(windows, appLabel);
  const spaces = workspaceRows(windows, appLabel);
  const device = useMemo(() => deviceReadings(), []);
  const heap = heapReading();

  const measureFps = () => {
    setFps("measuring");
    const stamps: number[] = [];
    const end = performance.now() + 1000;
    const tick = (t: number) => { stamps.push(t); if (t < end) requestAnimationFrame(tick); else setFps(framesPerSecond(stamps)); };
    requestAnimationFrame(tick);
  };

  const run = activity.runs;
  const total = run.run + run.tests + run.submit;
  const stored: Array<[string, string]> = [
    ["Stored here", [[listDrafts(owner).length, "draft"], [notes, "note"], [snippets, "snippet"]].map(([n, word]) => `${n} ${word}${n === 1 ? "" : "s"}`).join(", ")],
    ["App data", formatBytes(appStorageBytes(localStorage))],
    ["Browser storage", storage?.usage !== undefined ? `${formatBytes(storage.usage)} of ${formatBytes(storage.quota ?? 0)}` : "Not reported"],
  ];

  return (
    <App name="monitor" title="System Monitor" meta={health ? `Service checked ${health.at.toLocaleTimeString()}` : "Checking…"} actions={<Button onClick={check} disabled={!health}>Check service again</Button>}>
      <div className="monitor">
        <div className="monitor-status" data-tone={health?.tone ?? "idle"} role="status">
          <span aria-hidden="true" /><strong>{health?.label ?? "Checking"}</strong>
          <small>{health ? `${health.detail}${health.ms === undefined ? "" : ` Round trip ${health.ms} ms.`}` : ""}</small>
        </div>

        <section aria-labelledby="mon-windows">
          <h2 id="mon-windows">Windows <small className="app-muted">{wins.length} open</small></h2>
          {wins.length === 0 ? <p className="app-muted">No windows are open.</p> : (
            <div className="mon-scroll"><table className="mon-table">
              <thead><tr><th>App</th><th>Workspace</th><th>State</th><th>Layout</th><th>Page</th><th><span className="os-sr-only">Actions</span></th></tr></thead>
              <tbody>{wins.map((w) => (
                <tr key={w.id} data-state={w.state}>
                  <td>{w.app}</td><td>{w.workspace}</td><td><span className="mon-state" data-state={w.state}>{STATE_TEXT[w.state]}</span></td><td>{w.layout}</td><td><code>{w.path}</code></td>
                  <td className="mon-actions"><Button variant="quiet" onClick={() => host.openApp(w.appId)} aria-label={`Show ${w.app}`}>Show</Button>{w.appId !== "monitor" && <Button variant="quiet" onClick={() => host.closeApp(w.appId)} aria-label={`Close ${w.app}`}>Close</Button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </section>

        <section aria-labelledby="mon-spaces">
          <h2 id="mon-spaces">Workspaces</h2>
          <ul className="app-rows">{spaces.map((s) => (
            <li key={s.id}><div>
              <span>{s.name}{s.active ? " (current)" : ""}</span>
              <small>{s.windows} window{s.windows === 1 ? "" : "s"}{s.minimized ? `, ${s.minimized} minimized` : ""}{s.app ? ` · front: ${s.app}` : ""}</small>
              {!s.active && <Button variant="quiet" onClick={() => host.switchWorkspace(s.id)}>Switch</Button>}
            </div></li>
          ))}</ul>
        </section>

        <section aria-labelledby="mon-focus">
          <h2 id="mon-focus">Focus</h2>
          <dl className="monitor-rows">
            <div><dt>Focus mode</dt><dd>{prefs.focusMode ? "On" : "Off"} <Button variant="quiet" onClick={() => updatePrefs({ focusMode: !prefs.focusMode })}>{prefs.focusMode ? "Turn off" : "Turn on"}</Button></dd></div>
            <div><dt>Deep Work session</dt><dd>{localFocus
              ? <>{localFocus.label || "Free coding"}: {clockText(elapsedSec(localFocus, now))} of {clockText(localFocus.plannedSec)}{overran(localFocus, now) ? " (past its time)" : ""}</>
              : "None active on this device"}</dd></div>
            {localFocus && <div><dt>This session so far</dt><dd>{localFocus.activity.runs} runs, {localFocus.activity.tests} test runs, {localFocus.activity.submits} submissions ({localFocus.activity.accepted} accepted)</dd></div>}
            <div><dt>On your account</dt><dd>{!user ? "Sign in to ask" : focusSessions.error && !focusSessions.data ? `Not available: ${focusSessions.error}` : serverFocus ? `Active session started ${new Date(serverFocus.startedAt).toLocaleTimeString()}` : focusSessions.data ? "No active session" : "Checking…"}</dd></div>
          </dl>
        </section>

        <section aria-labelledby="mon-exec">
          <h2 id="mon-exec">Editor and code runs</h2>
          <p className="app-muted">Counted in this tab since it opened{" "}({new Date(activity.since).toLocaleTimeString()}). Nothing is kept across a reload.</p>
          <dl className="monitor-rows" data-testid="mon-activity">
            <div><dt>Code editors open</dt><dd>{activity.editors}</dd></div>
            <div><dt>Edits made</dt><dd>{activity.edits} <small className="app-muted">(last: {ago(activity.lastEditAt, now)})</small></dd></div>
            <div><dt>Runs</dt><dd>{total} <small className="app-muted">({run.run} programs, {run.tests} test runs, {run.submit} submissions{activity.failed ? `, ${activity.failed} failed to reach the server` : ""})</small></dd></div>
            <div><dt>Running now</dt><dd>{activity.inFlight}</dd></div>
            <div><dt>Last run</dt><dd>{activity.last ? <>{activity.last.kind === "run" ? "Program" : activity.last.kind === "tests" ? "Tests" : "Submission"}{activity.last.slug ? ` on ${activity.last.slug}` : ""}: {activity.last.verdict ? verdictLabel(activity.last.verdict) : activity.last.ok ? "finished" : "did not complete"} in {activity.last.ms} ms, {ago(activity.last.at, now)}</> : "none yet"}</dd></div>
          </dl>
          {session.status !== "signedIn" ? <p className="app-muted">Sign in to ask which languages the code runner supports.</p> : (
            <p className="os-row">
              <Button onClick={() => void api<{ languages: unknown }>("/execution/languages").then((d) => setLanguages(Array.isArray(d.languages) ? `Available: ${d.languages.map((l: any) => typeof l === "string" ? l : l.name ?? l.language ?? l.id).join(", ")}` : "Provider answered."), (e: Error) => setLanguages(e.message))}>Ask for supported languages</Button>
              <span className="app-muted" role="status">{languages || "Counts towards your run limit."}</span>
            </p>
          )}
        </section>

        <section aria-labelledby="mon-browser">
          <h2 id="mon-browser">This browser</h2>
          <p className="app-muted">Only what the browser itself reports. Values it does not report are marked, never estimated.</p>
          <dl className="monitor-rows" data-testid="mon-browser">
            {[...device, heap].map((r) => <div key={r.label} data-available={r.available}><dt>{r.label}</dt><dd>{r.available ? r.value : "Not reported"}{r.note && <small className="app-muted"> · {r.note}</small>}</dd></div>)}
            <div><dt>Connection</dt><dd>{navigator.onLine ? "Online" : "Offline"}</dd></div>
            <div><dt>Viewport</dt><dd>{innerWidth} × {innerHeight}</dd></div>
            <div><dt>Frame rate</dt><dd>{fps === null ? <Button onClick={measureFps}>Measure for one second</Button> : fps === "measuring" ? "Measuring…" : fps === undefined || Number.isNaN(fps) ? "Could not measure" : <>{Math.round(fps)} fps <Button variant="quiet" onClick={measureFps}>Measure again</Button></>}</dd></div>
            {stored.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
            <div><dt>Session</dt><dd>{session.status === "signedIn" ? "Signed in" : session.status === "signedOut" ? "Signed out" : session.status}</dd></div>
          </dl>
          <p className="app-muted">Not available to web pages, and so not shown: CPU load, physical RAM, GPU use, and the memory used by each window.</p>
        </section>
      </div>
    </App>
  );
}
