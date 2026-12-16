import type { ActivityDay } from "../../services/profile.ts";

/* Layout for the activity calendar: weeks as columns, Monday at the top, with intensity levels and month labels. Pure, so it can be tested. */
export type Cell = { date: string; level: 0 | 1 | 2 | 3 | 4; day: ActivityDay | null; future: boolean };
export type Week = Array<Cell | null>;

const DAY = 86_400_000;
const time = (date: string) => Date.parse(`${date}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** 0 = Monday. */
const weekday = (ms: number) => (new Date(ms).getUTCDay() + 6) % 7;

/** Four levels from the person's own busy days: each is a quarter of the busiest, so a quiet person still sees a pattern. */
export function levelFor(total: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (total <= 0 || max <= 0) return 0;
  const share = total / max;
  return share > 0.75 ? 4 : share > 0.5 ? 3 : share > 0.25 ? 2 : 1;
}

/** A day counts as active for colour when anything real happened: graded work, a contest, an interview or a voice session. */
export const dayTotal = (day: ActivityDay) => day.total + day.voice + day.mock;

export function buildWeeks(days: ActivityDay[], from: string, to: string): { weeks: Week[]; months: Array<{ label: string; week: number }>; max: number } {
  const byDate = new Map(days.map((day) => [day.date, day]));
  const max = days.reduce((m, day) => Math.max(m, dayTotal(day)), 0);
  const start = time(from) - weekday(time(from)) * DAY; // back to that week's Monday
  const end = time(to);
  const weeks: Week[] = []; const months: Array<{ label: string; week: number }> = [];
  let lastMonth = -1;
  for (let ms = start, w = 0; ms <= end; ms += 7 * DAY, w++) {
    const week: Week = [];
    for (let d = 0; d < 7; d++) {
      const at = ms + d * DAY, date = iso(at);
      if (at < time(from) || at > end) { week.push(null); continue; }
      const day = byDate.get(date) ?? null;
      week.push({ date, level: day ? levelFor(dayTotal(day), max) : 0, day, future: false });
    }
    const first = week.find(Boolean);
    if (first) { const month = new Date(time(first.date)).getUTCMonth(); if (month !== lastMonth) { months.push({ label: new Date(time(first.date)).toLocaleString("en", { month: "short", timeZone: "UTC" }), week: w }); lastMonth = month; } }
    weeks.push(week);
  }
  return { weeks, months, max };
}

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const longDate = (date: string) => new Date(time(date)).toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
/** The date one day or one week away, to move around the grid with the arrow keys. */
export const shift = (date: string, days: number) => iso(time(date) + days * DAY);

/** The share of a cell's tried questions that were solved, and the colour step for it. */
export function skillLevel(attempted: number, solved: number): 0 | 1 | 2 | 3 | 4 {
  if (attempted <= 0) return 0;
  const rate = solved / attempted;
  return rate >= 0.8 ? 4 : rate >= 0.6 ? 3 : rate >= 0.4 ? 2 : 1;
}
