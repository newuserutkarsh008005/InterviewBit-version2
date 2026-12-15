/**
 * The server's `remainingSec` was true when the response arrived. While the interview runs the clock counts down
 * locally from there; a pause freezes it on the server, so a paused or unstarted interview shows the server's figure.
 */
export function remainingNow(serverRemaining: number | null, durationSec: number | null, status: string, fetchedAt: number, now: number): number | null {
  if (status === "CREATED") return durationSec;
  if (serverRemaining === null) return null;
  if (status !== "ACTIVE") return serverRemaining;
  return Math.max(0, serverRemaining - Math.floor((now - fetchedAt) / 1000));
}

export const clock = (seconds: number | null) => {
  if (seconds === null) return "--:--";
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
};

/** Share of the timer used, 0 to 1, for the progress bar. */
export const usedShare = (remaining: number | null, duration: number | null) => (remaining === null || !duration ? 0 : Math.min(1, Math.max(0, 1 - remaining / duration)));

/** Index of the question being worked on, matching the server's definition: started, not finished, not pending. */
export const currentIndex = (items: Array<{ startedAt: string | null; finishedAt: string | null; status: string }>) =>
  items.findIndex((item) => item.startedAt && !item.finishedAt && item.status !== "PENDING");
