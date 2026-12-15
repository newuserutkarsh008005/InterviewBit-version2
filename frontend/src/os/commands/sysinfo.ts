import type { Activity } from "../activity/bus.ts";
import { deviceReadings, formatBytes, heapReading, type Reading as DeviceReading } from "../diagnostics/readings.ts";
import { focused, type State } from "../wm/state.ts";
import type { Reading } from "./host.ts";

export type SysinfoInput = {
  windows: State; appLabel: (id: string) => string; theme: string; wallpaper: string; focusMode: boolean; signedIn: boolean;
  activity: Activity; online: boolean; viewport: string; appBytes: number;
};

/** Everything the `sysinfo` command prints. Each value is either counted by this desktop or reported by the browser. */
export function sysinfo(input: SysinfoInput, device: DeviceReading[] = deviceReadings(), heap: DeviceReading = heapReading()): Reading[] {
  const { windows } = input;
  const front = focused(windows);
  const open = windows.windows;
  const unavailable = (r: { label: string; value: string; available: boolean }) => (r.available ? r.value : "Not reported");
  const a = input.activity;
  return [
    { label: "Desktop", value: "InterviewBit OS" },
    { label: "Session", value: input.signedIn ? "Signed in" : "Signed out" },
    { label: "Windows", value: `${open.length} open, ${open.filter((w) => w.minimized).length} minimized` },
    { label: "Workspaces", value: `${windows.workspaces.length} (active: ${windows.workspaces.find((w) => w.id === windows.active)?.name ?? "none"})` },
    { label: "Focused app", value: front ? input.appLabel(front.appId) : "None" },
    { label: "Theme", value: input.theme },
    { label: "Wallpaper", value: input.wallpaper },
    { label: "Focus mode", value: input.focusMode ? "On" : "Off" },
    { label: "Editors open", value: String(a.editors) },
    { label: "Runs this session", value: `${a.runs.run + a.runs.tests + a.runs.submit} (${a.runs.run} programs, ${a.runs.tests} test runs, ${a.runs.submit} submissions)` },
    { label: "Connection", value: input.online ? "Online" : "Offline" },
    { label: "Viewport", value: input.viewport },
    { label: "App data", value: `${formatBytes(input.appBytes)} in this browser` },
    ...device.map((r) => ({ label: r.label, value: unavailable(r) })),
    { label: heap.label, value: unavailable(heap) },
  ];
}
