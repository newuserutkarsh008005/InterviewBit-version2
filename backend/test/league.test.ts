import { describe, expect, it } from "vitest";
import { LEAGUES, leagueFor } from "../src/modules/intelligence/rating/league.js";
import { evaluateBadges, streakDates, type BadgeFacts } from "../src/modules/analytics/badges.js";
import { buildCalendar, localDay, type Event } from "../src/modules/analytics/calendar.js";

describe("leagues", () => {
  it("cover every rating from the minimum to the maximum exactly once", () => {
    for (let r = 400; r <= 3000; r++) expect(LEAGUES.filter((l) => r >= l.min && r <= l.max).length, String(r)).toBe(1);
    expect(LEAGUES[0]!.min).toBe(400); expect(LEAGUES.at(-1)!.max).toBe(3000);
    for (let i = 1; i < LEAGUES.length; i++) expect(LEAGUES[i]!.min).toBe(LEAGUES[i - 1]!.max + 1);
  });
  it("starts a new player in Bronze I, one division from Silver", () => {
    const start = leagueFor(1200);
    expect(start).toMatchObject({ key: "bronze", division: "I", label: "Bronze I" });
    expect(start.next).toMatchObject({ label: "Silver III", at: 1300, pointsToNext: 100 });
  });
  it("names divisions from III up to I and promotes across leagues", () => {
    expect(leagueFor(400).label).toBe("Bronze III"); expect(leagueFor(700).label).toBe("Bronze II"); expect(leagueFor(1299).label).toBe("Bronze I");
    expect(leagueFor(1300).label).toBe("Silver III"); expect(leagueFor(1499).label).toBe("Silver I");
    expect(leagueFor(1499).next).toMatchObject({ label: "Gold III", pointsToNext: 1 });
    expect(leagueFor(2300)).toMatchObject({ key: "master", division: null, label: "Master", next: null });
  });
  it("reports progress through the current division and clamps odd input", () => {
    const p = leagueFor(1000); expect(p.progress).toBeGreaterThanOrEqual(0); expect(p.progress).toBeLessThan(1);
    expect(leagueFor(5000).key).toBe("master"); expect(leagueFor(-5).label).toBe("Bronze III"); expect(leagueFor(Number.NaN).key).toBe("bronze");
  });
});

const empty: BadgeFacts = { peakRating: 1200, ratingPoints: [], streakReached: [], longestStreak: 0, solvedDates: [], hardSolvedDates: [], topicsMastered: 0, contests: [], interviewDates: [], voiceDates: [] };
const get = (facts: BadgeFacts, code: string) => evaluateBadges(facts).find((b) => b.code === code)!;

describe("badges", () => {
  it("earns nothing for a new player and shows progress toward counted badges", () => {
    expect(evaluateBadges(empty).filter((b) => b.earned)).toEqual([]);
    expect(get(empty, "solved-25").progress).toEqual({ current: 0, target: 25 });
  });
  it("awards league badges from the peak rating, dated by when it was first reached, and keeps them after a drop", () => {
    const facts = { ...empty, peakRating: 1520, ratingPoints: [["2026-01-01T00:00:00Z", 1250], ["2026-02-01T00:00:00Z", 1310], ["2026-03-01T00:00:00Z", 1520], ["2026-04-01T00:00:00Z", 1100]] as BadgeFacts["ratingPoints"] };
    expect(get(facts, "league-silver")).toMatchObject({ earned: true, earnedAt: "2026-02-01T00:00:00Z" });
    expect(get(facts, "league-gold")).toMatchObject({ earned: true, earnedAt: "2026-03-01T00:00:00Z" });
    expect(get(facts, "league-platinum").earned).toBe(false);
  });
  it("dates counted badges at the nth event", () => {
    const solved = Array.from({ length: 30 }, (_, i) => `2026-01-${String(i + 1).padStart(2, "0")}T00:00:00Z`);
    expect(get({ ...empty, solvedDates: solved }, "solved-25")).toMatchObject({ earned: true, earnedAt: solved[24] });
    expect(get({ ...empty, solvedDates: solved }, "solved-100").earned).toBe(false);
  });
  it("judges contest badges by rank only when enough people took part", () => {
    const small = { ...empty, contests: [{ endedAt: "2026-05-01T00:00:00Z", rank: 1, participants: 2, solved: 3, problems: 3 }] };
    expect(get(small, "contest-first").earned).toBe(true); expect(get(small, "contest-win").earned).toBe(false); expect(get(small, "contest-perfect").earned).toBe(true);
    const big = { ...empty, contests: [{ endedAt: "2026-05-01T00:00:00Z", rank: 2, participants: 40, solved: 1, problems: 3 }] };
    expect(get(big, "contest-podium").earned).toBe(true); expect(get(big, "contest-top10").earned).toBe(true); expect(get(big, "contest-win").earned).toBe(false);
  });
  it("finds the day each streak length was reached", () => {
    const days = Array.from({ length: 8 }, (_, i) => `2026-03-0${i + 1}`).concat(["2026-03-20"]);
    const s = streakDates(days);
    expect(s.longest).toBe(8); expect(s.reached.find(([n]) => n === 7)![1]).toBe("2026-03-07");
    expect(get({ ...empty, longestStreak: s.longest, streakReached: s.reached }, "streak-7")).toMatchObject({ earned: true, earnedAt: "2026-03-07" });
    expect(get({ ...empty, longestStreak: s.longest, streakReached: s.reached }, "streak-30").earned).toBe(false);
  });
});

describe("activity calendar", () => {
  const at = (iso: string) => new Date(iso);
  it("puts an event on the viewer's own day", () => {
    expect(localDay(at("2026-03-01T20:00:00Z"), 330)).toBe("2026-03-02"); // 01:30 the next day in India
    expect(localDay(at("2026-03-01T20:00:00Z"), 0)).toBe("2026-03-01");
  });
  it("counts submissions by kind, streaks, weekdays and hours, and skips anything before the window", () => {
    const events: Event[] = [
      { at: at("2026-03-02T10:00:00Z"), kind: "practice", accepted: true, firstSolve: true }, { at: at("2026-03-02T10:30:00Z"), kind: "practice" },
      { at: at("2026-03-03T11:00:00Z"), kind: "contest", accepted: true }, { at: at("2026-03-04T11:00:00Z"), kind: "voice" },
      { at: at("2025-01-01T00:00:00Z"), kind: "practice" }
    ];
    const { days, summary } = buildCalendar(events, 0, at("2026-02-01T00:00:00Z"), at("2026-03-04T12:00:00Z"));
    expect(days.map((d) => d.date)).toEqual(["2026-03-02", "2026-03-03", "2026-03-04"]);
    expect(days[0]).toMatchObject({ total: 2, accepted: 1, practice: 2, newlySolved: 1 }); expect(days[1]).toMatchObject({ contest: 1, total: 1 }); expect(days[2]).toMatchObject({ voice: 1, total: 0 });
    expect(summary).toMatchObject({ activeDays: 3, submissions: 3, accepted: 2, longestStreak: 3, currentStreak: 3, busiestDay: { date: "2026-03-02", total: 2 } });
    expect(summary.byWeekday[0]).toBe(2); // 2 March 2026 is a Monday
    expect(summary.byHour[10]).toBe(2); expect(summary.byHour[11]).toBe(1);
  });
  it("lets a streak lapse after a whole missed day", () => {
    const { summary } = buildCalendar([{ at: at("2026-03-01T10:00:00Z"), kind: "practice" }], 0, at("2026-01-01T00:00:00Z"), at("2026-03-05T10:00:00Z"));
    expect(summary.currentStreak).toBe(0); expect(summary.longestStreak).toBe(1);
  });
});
