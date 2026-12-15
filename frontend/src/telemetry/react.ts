import { useSyncExternalStore } from "react";
import { describeMode, type Consent, type Mode, type Signals } from "./consent.ts";
import { readSignals } from "./consent.ts";
import { telemetry } from "./index.ts";

type View = { consent: Consent; mode: Mode; signals: Signals; summary: string };
let cached: View | null = null;
function snapshot(): View {
  const consent = telemetry.consent(), mode = telemetry.mode();
  if (cached && cached.consent === consent && cached.mode === mode) return cached;
  const signals = readSignals(navigator as never, window as never);
  return (cached = { consent, mode, signals, summary: describeMode(mode, signals) });
}
/** The current measuring choice, for the notice and the Privacy setting. */
export const useTelemetry = () => useSyncExternalStore(telemetry.subscribe, snapshot, snapshot);
