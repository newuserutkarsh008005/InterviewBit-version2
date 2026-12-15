import { useCallback, useEffect, useState } from "react";
import { api } from "../api.ts";
import { listDrafts } from "../os/drafts/store.ts";
import { useItems } from "../os/local/collection.ts";
import { Button } from "../ui";
import { useShell } from "./context.ts";
import { App } from "./parts.tsx";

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

export default function Monitor() {
  const { owner, session, windows } = useShell();
  const [health, setHealth] = useState<Health | null>(null);
  const [storage, setStorage] = useState<StorageEstimate | null>(null);
  const [languages, setLanguages] = useState("");
  const notes = useItems("notes", owner).items.length;
  const snippets = useItems("snippets", owner).items.length;
  const check = useCallback(() => {
    setHealth(null);
    void probe().then(setHealth);
    void navigator.storage?.estimate?.().then(setStorage);
  }, []);
  useEffect(check, [check]); // once: no polling against a rate-limited server
  const mb = (bytes = 0) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  const rows: Array<[string, string]> = [
    ["Network", navigator.onLine ? "Online" : "Offline"],
    ["Session", session.status === "signedIn" ? "Signed in" : session.status === "signedOut" ? "Signed out" : session.status],
    ["Windows open", `${windows.windows.length} across ${windows.workspaces.length} workspace${windows.workspaces.length > 1 ? "s" : ""}`],
    ["Stored here", [[listDrafts(owner).length, "draft"], [notes, "note"], [snippets, "snippet"]].map(([n, word]) => `${n} ${word}${n === 1 ? "" : "s"}`).join(", ")],
    ["Browser storage", storage ? `${mb(storage.usage)} of ${mb(storage.quota)}` : "Not reported"],
  ];
  return (
    <App name="monitor" title="System Monitor" meta={health ? `Checked ${health.at.toLocaleTimeString()}` : "Checking…"} actions={<Button onClick={check} disabled={!health}>Check again</Button>}>
      <div className="monitor">
        <div className="monitor-status" data-tone={health?.tone ?? "idle"} role="status">
          <span aria-hidden="true" /><strong>{health?.label ?? "Checking"}</strong>
          <small>{health ? `${health.detail}${health.ms === undefined ? "" : ` Round trip ${health.ms} ms.`}` : ""}</small>
        </div>
        <dl className="monitor-rows">{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
        <section>
          <h2>Code execution</h2>
          {session.status !== "signedIn" ? <p className="app-muted">Sign in to query it.</p> : (
            <p className="os-row">
              <Button onClick={() => void api<{ languages: unknown }>("/execution/languages").then((d) => setLanguages(Array.isArray(d.languages) ? `Available: ${d.languages.map((l: any) => typeof l === "string" ? l : l.name ?? l.language ?? l.id).join(", ")}` : "Provider answered."), (e: Error) => setLanguages(e.message))}>Ask for supported languages</Button>
              <span className="app-muted" role="status">{languages || "Counts towards your run limit."}</span>
            </p>
          )}
        </section>
      </div>
    </App>
  );
}
