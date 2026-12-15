/* Only what the browser itself reports. Nothing here is a guess about the machine. */
export type Reading = { label: string; value: string; note?: string; available: boolean };

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

/** Browser name and version from the user agent string, which is self-reported and can be spoofed. */
export function parseBrowser(ua: string): string {
  const pick = (pattern: RegExp, name: string) => { const m = pattern.exec(ua); return m ? `${name} ${m[1]}` : null; };
  return pick(/Edg\/(\d+)/, "Edge") ?? pick(/OPR\/(\d+)/, "Opera") ?? pick(/Firefox\/(\d+)/, "Firefox")
    ?? pick(/Chrome\/(\d+)/, "Chrome") ?? pick(/Version\/(\d+).*Safari/, "Safari") ?? "Unknown";
}

export function parsePlatform(ua: string, reported?: string): string {
  if (reported) return reported;
  return /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "Unknown";
}

/** Bytes this app keeps in localStorage (UTF-16, two bytes a character). */
export function appStorageBytes(storage: Pick<Storage, "length" | "key" | "getItem">): number {
  let chars = 0;
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith("ibos.")) chars += key.length + (storage.getItem(key)?.length ?? 0);
  }
  return chars * 2;
}

/** Frames per second over the sampled interval, from real animation frame timestamps. */
export function framesPerSecond(stamps: number[]): number | null {
  if (stamps.length < 2) return null;
  const span = stamps[stamps.length - 1]! - stamps[0]!;
  return span > 0 ? ((stamps.length - 1) * 1000) / span : null;
}

type Nav = Navigator & {
  deviceMemory?: number;
  connection?: { effectiveType?: string; downlink?: number; saveData?: boolean };
  userAgentData?: { platform?: string; brands?: Array<{ brand: string; version: string }> };
};
type Perf = Performance & { memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } };

export function deviceReadings(nav: Nav = navigator as Nav, screenInfo: Pick<Screen, "width" | "height"> = screen, ratio = devicePixelRatio): Reading[] {
  const connection = nav.connection;
  return [
    { label: "Browser", value: parseBrowser(nav.userAgent), note: "From the user agent, which can be spoofed", available: true },
    { label: "Platform", value: parsePlatform(nav.userAgent, nav.userAgentData?.platform), available: true },
    { label: "Logical processors", value: nav.hardwareConcurrency ? String(nav.hardwareConcurrency) : "Not reported", note: "Reported by the browser; may be capped for privacy", available: !!nav.hardwareConcurrency },
    { label: "Device memory", value: nav.deviceMemory ? `about ${nav.deviceMemory} GB` : "Not reported", note: "Rounded and capped by the browser; not physical RAM", available: !!nav.deviceMemory },
    { label: "Screen", value: `${screenInfo.width} × ${screenInfo.height}`, note: `${ratio}× pixel ratio`, available: true },
    { label: "Network", value: connection?.effectiveType ? `${connection.effectiveType}${connection.downlink ? `, ~${connection.downlink} Mbps` : ""}` : "Not reported", note: connection ? "Estimate from the browser" : undefined, available: !!connection?.effectiveType },
  ];
}

/** JS heap in this tab. Chrome-family browsers only, and the numbers are estimates. */
export function heapReading(perf: Perf = performance): Reading {
  const memory = perf.memory;
  return memory
    ? { label: "JavaScript heap", value: `${formatBytes(memory.usedJSHeapSize)} of ${formatBytes(memory.jsHeapSizeLimit)}`, note: "This tab only. Estimate", available: true }
    : { label: "JavaScript heap", value: "Not reported", note: "This browser does not expose it", available: false };
}
