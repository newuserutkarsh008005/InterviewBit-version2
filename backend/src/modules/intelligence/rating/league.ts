/*
 * Leagues: a friendlier, finer reading of the same rating. Nothing here changes a rating; it only names it.
 * Each league below Master is cut into three divisions of equal width (III lowest, I highest). The starting rating of 1200 is Bronze I,
 * one step from Silver, so the first promotion is close. The five older tiers stay as they were for anything that already uses them.
 */
import { ELO } from "./engine.js";

export const LEAGUES = [
  { key: "bronze", name: "Bronze", min: 400, max: 1299, divisions: 3 },
  { key: "silver", name: "Silver", min: 1300, max: 1499, divisions: 3 },
  { key: "gold", name: "Gold", min: 1500, max: 1699, divisions: 3 },
  { key: "platinum", name: "Platinum", min: 1700, max: 1949, divisions: 3 },
  { key: "diamond", name: "Diamond", min: 1950, max: 2299, divisions: 3 },
  { key: "master", name: "Master", min: 2300, max: 3000, divisions: 1 }
] as const;

export type LeagueKey = (typeof LEAGUES)[number]["key"];
const DIVISION_NAMES = ["III", "II", "I"] as const;

export type League = {
  key: LeagueKey; name: string; division: "III" | "II" | "I" | null; label: string; rank: number;
  /** The league's own range, and the division's. */
  min: number; max: number; divisionMin: number; divisionMax: number;
  /** 0 to 1 through the current division. */
  progress: number;
  next: { label: string; at: number; pointsToNext: number } | null;
};

export function leagueFor(rating: number): League {
  const value = Math.min(ELO.maxRating, Math.max(ELO.minRating, Math.round(Number.isFinite(rating) ? rating : ELO.startRating)));
  const index = LEAGUES.findIndex((league) => value >= league.min && value <= league.max);
  const league = LEAGUES[index]!;
  const width = (league.max - league.min + 1) / league.divisions;
  const slot = Math.min(league.divisions - 1, Math.floor((value - league.min) / width));
  const divisionMin = Math.round(league.min + slot * width);
  const divisionMax = slot === league.divisions - 1 ? league.max : Math.round(league.min + (slot + 1) * width) - 1;
  const division = league.divisions === 1 ? null : DIVISION_NAMES[slot]!;
  const label = division ? `${league.name} ${division}` : league.name;
  let next: League["next"] = null;
  if (slot < league.divisions - 1) { const at = divisionMax + 1; next = { label: `${league.name} ${DIVISION_NAMES[slot + 1]}`, at, pointsToNext: at - value }; }
  else if (LEAGUES[index + 1]) { const n = LEAGUES[index + 1]!; next = { label: n.divisions === 1 ? n.name : `${n.name} ${DIVISION_NAMES[0]}`, at: n.min, pointsToNext: n.min - value }; }
  return { key: league.key, name: league.name, division, label, rank: index, min: league.min, max: league.max, divisionMin, divisionMax, progress: Math.min(1, (value - divisionMin) / Math.max(1, divisionMax - divisionMin + 1)), next };
}

/** The smallest rating that is in this league. */
export const leagueMin = (key: LeagueKey) => LEAGUES.find((league) => league.key === key)!.min;
