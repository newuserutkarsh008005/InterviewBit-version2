import { api } from "../api.ts";

/* League, badges, the activity calendar and the skill matrix. All figures are calculated by the server from the signed-in user's own rows. */
export type League = {
  key: "bronze" | "silver" | "gold" | "platinum" | "diamond" | "master"; name: string; division: "III" | "II" | "I" | null; label: string; rank: number;
  min: number; max: number; divisionMin: number; divisionMax: number; progress: number; next: { label: string; at: number; pointsToNext: number } | null;
};
export type BadgeCategory = "league" | "streak" | "practice" | "contest" | "interview";
export type Badge = { code: string; category: BadgeCategory; name: string; description: string; rarity: "common" | "uncommon" | "rare" | "epic"; earned: boolean; earnedAt: string | null; progress: { current: number; target: number } | null };
export type Badges = { league: League; peakLeague: League; rating: number; peakRating: number; earned: number; total: number; badges: Badge[] };
export type ActivityDay = { date: string; total: number; accepted: number; practice: number; interview: number; contest: number; mock: number; voice: number; newlySolved: number; ratingDelta: number };
export type Activity = {
  from: string; to: string; tz: number; days: ActivityDay[];
  summary: { activeDays: number; submissions: number; accepted: number; newlySolved: number; longestStreak: number; currentStreak: number; busiestDay: { date: string; total: number } | null; byWeekday: number[]; byHour: number[]; ratingChange: number };
};
export type SkillCell = { available: number; attempted: number; solved: number };
export type Skills = { difficulties: Array<"EASY" | "MEDIUM" | "HARD">; topics: Array<{ name: string; slug: string; cells: Record<string, SkillCell>; attempted: number; solved: number; available: number; lastAttemptAt: string | null }> };

/** Minutes east of UTC, so days and hours are the viewer's own. */
export const localOffset = () => -new Date().getTimezoneOffset();
export const getBadges = () => api<Badges>("/badges/me");
export const getActivity = (days: number) => api<Activity>(`/analytics/activity?days=${days}&tz=${localOffset()}`);
export const getSkills = () => api<Skills>("/analytics/skills");
