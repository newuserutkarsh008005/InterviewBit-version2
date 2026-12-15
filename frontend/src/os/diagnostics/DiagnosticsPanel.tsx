import { useEffect, useState } from "react";
import { useShell } from "../../apps/context.ts";
import { listDrafts } from "../drafts/store.ts";
import { readItems } from "../local/collection.ts";
import { appStorageBytes, deviceReadings, formatBytes, framesPerSecond, heapReading, type Reading } from "./readings.ts";
import "./diagnostics.css";

/** Frame rate of this page, sampled from real animation frames while the panel is on screen. */
function useFrameRate() {
  const [fps, setFps] = useState<number | null>(null);
  useEffect(() => {
    let raf = 0;
    let stamps: number[] = [];
    const tick = (now: number) => {
      stamps.push(now);
      if (now - stamps[0]! >= 1000) { setFps(framesPerSecond(stamps)); stamps = [now]; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return fps;
}

export function DiagnosticsPanel() {
  const { owner, windows } = useShell();
  const fps = useFrameRate();
  const [, tick] = useState(0);
  const [storage, setStorage] = useState<StorageEstimate | null>(null);
  const [viewport, setViewport] = useState(`${innerWidth} × ${innerHeight}`);
  useEffect(() => {
    const read = () => { tick((n) => n + 1); setViewport(`${innerWidth} × ${innerHeight}`); void navigator.storage?.estimate?.().then(setStorage); };
    read();
    const timer = window.setInterval(read, 2000);
    window.addEventListener("resize", read);
    return () => { window.clearInterval(timer); window.removeEventListener("resize", read); };
  }, []);

  const device = deviceReadings();
  const app: Reading[] = [
    { label: "Frame rate", value: fps === null ? "Measuring" : `${Math.round(fps)} fps`, note: "This page, measured from animation frames", available: fps !== null },
    heapReading(),
    { label: "Windows", value: `${windows.windows.length} open, ${windows.windows.filter((w) => !w.minimized).length} visible`, available: true },
    { label: "Stored here", value: `${listDrafts(owner).length} drafts, ${readItems("notes", owner).length} notes, ${readItems("snippets", owner).length} snippets`, available: true },
    { label: "App data", value: formatBytes(appStorageBytes(localStorage)), note: "In this browser's storage", available: true },
    { label: "Browser storage", value: storage?.usage !== undefined ? `${formatBytes(storage.usage)} of ${formatBytes(storage.quota ?? 0)}` : "Not reported", note: "Estimate; quota is the browser's choice", available: storage?.usage !== undefined },
    { label: "Network", value: navigator.onLine ? "Online" : "Offline", available: true },
    { label: "Viewport", value: viewport, available: true },
  ];
  const Rows = ({ rows }: { rows: Reading[] }) => (
    <dl>{rows.map((row) => (
      <div key={row.label} data-available={row.available}><dt>{row.label}</dt><dd>{row.value}</dd>{row.note && <small>{row.note}</small>}</div>
    ))}</dl>
  );
  return (
    <aside className="os-surface os-diagnostics" data-level="2" aria-label="System diagnostics">
      <h2>System diagnostics</h2>
      <p className="os-caption">Browser-reported values and estimates. Physical RAM and CPU load are not available to web pages.</p>
      <h3>This app</h3><Rows rows={app} />
      <h3>This device, as the browser reports it</h3><Rows rows={device} />
    </aside>
  );
}
