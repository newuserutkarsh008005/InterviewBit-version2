import { useMemo, useState } from "react";
import { getActivity, type Activity, type ActivityDay } from "../../services/profile.ts";
import { EmptyState, SegmentedControl } from "../../ui";
import { useResource, useViewState } from "../data.ts";
import { Resource } from "../parts.tsx";
import { buildWeeks, dayTotal, longDate, shift, WEEKDAYS } from "./calendar.ts";
import "./analytics.css";

const RANGES = [{ value: "90", label: "3 months" }, { value: "180", label: "6 months" }, { value: "365", label: "1 year" }];

/** Every day as a square, coloured by how much was done, with a summary, a breakdown of the chosen day, and when in the week and day you work. */
export function ActivityCalendar() {
  const [range, setRange] = useViewState("activity-range", "365");
  const state = useResource(`activity:${range}`, () => getActivity(Number(range)), 60_000);
  return (
    <div className="ana">
      <div className="cal-bar">
        <SegmentedControl label="Window" value={range} onChange={setRange} options={RANGES} />
        <span className="app-muted">In your own time zone. A day counts graded submissions, contest submissions, interviews and voice interviews.</span>
      </div>
      <Resource state={state} label="your activity">{(a) => a.days.every((d) => dayTotal(d) === 0) && a.summary.ratingChange === 0
        ? <EmptyState icon="analytics" title="No activity in this window" description="Submit a solution, join a contest or take an interview and the calendar fills in." />
        : <Body key={range} activity={a} />}</Resource>
    </div>
  );
}

/** The calendar and its figures for one person's activity. `compact` leaves out the weekday and time-of-day charts, for someone else's profile. */
export function ActivityView({ activity, compact = false }: { activity: Activity; compact?: boolean }) { return <Body activity={activity} compact={compact} />; }

function Body({ activity, compact = false }: { activity: Activity; compact?: boolean }) {
  const { weeks, months, max } = useMemo(() => buildWeeks(activity.days, activity.from, activity.to), [activity]);
  const byDate = useMemo(() => new Map(activity.days.map((d) => [d.date, d])), [activity]);
  const [picked, setPicked] = useState<string>(activity.summary.busiestDay?.date ?? activity.to);
  const s = activity.summary;
  const valid = (date: string) => date >= activity.from && date <= activity.to;
  const move = (e: React.KeyboardEvent, date: string) => {
    const step = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = shift(date, step);
    if (valid(next)) { setPicked(next); requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-cal="${next}"]`)?.focus()); }
  };
  const day = byDate.get(picked) ?? null;
  const peakWeekday = s.byWeekday.indexOf(Math.max(...s.byWeekday));
  const peakHour = s.byHour.indexOf(Math.max(...s.byHour));
  const maxWeekday = Math.max(1, ...s.byWeekday), maxHour = Math.max(1, ...s.byHour);
  return (
    <>
      <dl className="ana-figures">
        <div><dt>Active days</dt><dd>{s.activeDays}<small> of {Math.round((Date.parse(activity.to) - Date.parse(activity.from)) / 86_400_000) + 1}</small></dd></div>
        <div><dt>Current streak</dt><dd>{s.currentStreak}<small> day{s.currentStreak === 1 ? "" : "s"}, best {s.longestStreak}</small></dd></div>
        <div><dt>Submissions</dt><dd>{s.submissions}<small> · {s.accepted} accepted</small></dd></div>
        <div><dt>New problems solved</dt><dd>{s.newlySolved}</dd></div>
        <div><dt>Rating change</dt><dd>{s.ratingChange > 0 ? "+" : ""}{s.ratingChange}</dd></div>
      </dl>

      <section aria-label="Activity calendar">
        <div className="cal-scroll">
          <div className="cal">
            <div className="cal-months" aria-hidden>{weeks.map((_, w) => <span key={w}>{months.find((m) => m.week === w)?.label ?? ""}</span>)}</div>
            <div className="cal-weekdays" aria-hidden>{WEEKDAYS.map((name, i) => <span key={name}>{i % 2 === 0 ? name : ""}</span>)}</div>
            <div className="cal-grid" role="group" aria-label="Days. Use the arrow keys to move between days.">
              {weeks.flatMap((week, w) => week.map((cell, d) => cell === null
                ? <span key={`${w}-${d}`} className="cal-cell" data-empty="" aria-hidden />
                : <button key={cell.date} type="button" className="cal-cell" data-level={cell.level} data-cal={cell.date} aria-pressed={picked === cell.date} tabIndex={picked === cell.date ? 0 : -1}
                    aria-label={`${longDate(cell.date)}: ${cell.day ? `${cell.day.total} submission${cell.day.total === 1 ? "" : "s"}${cell.day.voice ? `, ${cell.day.voice} voice interview` : ""}` : "no activity"}`}
                    title={`${longDate(cell.date)}: ${cell.day ? dayTotal(cell.day) : 0}`} onClick={() => setPicked(cell.date)} onKeyDown={(e) => move(e, cell.date)} />))}
            </div>
          </div>
        </div>
        <div className="cal-key" aria-hidden>Less {[0, 1, 2, 3, 4].map((l) => <i key={l} data-level={l} />)} More<span> · busiest day {max}</span></div>
      </section>

      <DayDetail date={picked} day={day} />

      {!compact && <div className="ana-pair">
        <section><h2>Days of the week</h2>
          <ul className="dist">{WEEKDAYS.map((name, i) => <li key={name}><span>{name}</span><i style={{ width: `${(s.byWeekday[i]! / maxWeekday) * 100}%` }} /><code>{s.byWeekday[i]}</code></li>)}</ul>
          {s.submissions > 0 && <p className="app-muted">Most active on {["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][peakWeekday]}s.</p>}
        </section>
        <section><h2>Time of day</h2>
          <div className="hours" role="img" aria-label="Submissions by hour of day">{s.byHour.map((n, h) => <span key={h} title={`${String(h).padStart(2, "0")}:00 · ${n}`}><i style={{ height: `${(n / maxHour) * 100}%` }} /></span>)}</div>
          <div className="hours-axis" aria-hidden>{s.byHour.map((_, h) => <span key={h}>{h % 6 === 0 ? h : ""}</span>)}</div>
          {s.submissions > 0 && <p className="app-muted">Most active around {String(peakHour).padStart(2, "0")}:00.</p>}
        </section>
      </div>}
    </>
  );
}

function DayDetail({ date, day }: { date: string; day: ActivityDay | null }) {
  return (
    <section className="cal-detail" aria-live="polite">
      <h2>{longDate(date)}</h2>
      {!day || (dayTotal(day) === 0 && day.ratingDelta === 0) ? <p className="app-muted">No activity this day.</p> : (
        <dl>
          <div><dt>Graded submissions</dt><dd>{day.total}<small className="app-muted"> · {day.accepted} accepted</small></dd></div>
          <div><dt>New problems solved</dt><dd>{day.newlySolved}</dd></div>
          <div><dt>Practice</dt><dd>{day.practice}</dd></div>
          <div><dt>Interview</dt><dd>{day.interview}</dd></div>
          <div><dt>Contest</dt><dd>{day.contest}</dd></div>
          <div><dt>Mock / voice interviews</dt><dd>{day.mock + day.voice}</dd></div>
          <div><dt>Rating</dt><dd>{day.ratingDelta > 0 ? "+" : ""}{day.ratingDelta}</dd></div>
        </dl>
      )}
    </section>
  );
}
