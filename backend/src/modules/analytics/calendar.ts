/* The activity calendar: what was done on each day, in the viewer's own time zone. Pure functions over rows already loaded. */
export type Event = { at: Date; kind: "practice" | "interview" | "contest" | "voice" | "mock"; accepted?: boolean; firstSolve?: boolean; ratingDelta?: number };
export type Day = { date: string; total: number; accepted: number; practice: number; interview: number; contest: number; mock: number; voice: number; newlySolved: number; ratingDelta: number };

/** `tz` is minutes east of UTC, as the browser reports it (negated getTimezoneOffset). */
export const localDay = (at: Date, tz: number) => new Date(at.getTime() + tz * 60_000).toISOString().slice(0, 10);
const localHour = (at: Date, tz: number) => new Date(at.getTime() + tz * 60_000).getUTCHours();
/** 0 = Monday. */
const weekday = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

export function buildCalendar(events: Event[], tz: number, from: Date, now = new Date()) {
  const byDay = new Map<string, Day>();
  const byHour = Array<number>(24).fill(0);
  for (const event of events) {
    if (event.at < from) continue;
    const date = localDay(event.at, tz);
    const day = byDay.get(date) ?? { date, total: 0, accepted: 0, practice: 0, interview: 0, contest: 0, mock: 0, voice: 0, newlySolved: 0, ratingDelta: 0 };
    if (event.kind === "voice") day.voice++; else if (event.kind === "mock") day.mock++;
    else { day.total++; day[event.kind]++; byHour[localHour(event.at, tz)]!++; if (event.accepted) day.accepted++; }
    if (event.firstSolve) day.newlySolved++;
    day.ratingDelta += event.ratingDelta ?? 0;
    byDay.set(date, day);
  }
  const days = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  const active = days.filter((day) => day.total + day.voice + day.mock > 0);
  // Streaks count a day with any real activity.
  let longest = 0, run = 0, previous = 0;
  for (const day of active) { const time = Date.parse(day.date); run = time - previous === 86_400_000 ? run + 1 : 1; longest = Math.max(longest, run); previous = time; }
  const today = Date.parse(localDay(now, tz));
  const current = active.length && today - previous <= 86_400_000 ? run : 0;
  const byWeekday = Array<number>(7).fill(0);
  for (const day of active) byWeekday[weekday(day.date)]! += day.total;
  const busiest = days.reduce<Day | null>((best, day) => (!best || day.total > best.total ? day : best), null);
  return {
    days,
    summary: {
      activeDays: active.length, submissions: days.reduce((n, d) => n + d.total, 0), accepted: days.reduce((n, d) => n + d.accepted, 0),
      newlySolved: days.reduce((n, d) => n + d.newlySolved, 0), longestStreak: longest, currentStreak: current,
      busiestDay: busiest && busiest.total > 0 ? { date: busiest.date, total: busiest.total } : null,
      byWeekday, byHour, ratingChange: days.reduce((n, d) => n + d.ratingDelta, 0)
    }
  };
}
