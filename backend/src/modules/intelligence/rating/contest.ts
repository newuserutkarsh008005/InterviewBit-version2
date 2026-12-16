/*
 * contest-rating-v1.0: how a finished contest moves each participant's rating. Pure: no database, no clock.
 *
 * Every pair of participants is a small match. The one who ranked higher "won" it (equal score and penalty is a draw).
 * Compared with what the two ratings predicted, a participant gains for each match they did better than expected and
 * loses for each they did worse:
 *
 *   E(i beats j) = 1 / (1 + 10 ^ ((rating_j - rating_i) / 400))
 *   change_i     = K x ramp x sum over j of (S_ij - E_ij) / (N - 1)         S = 1 win, 0.5 draw, 0 loss
 *   ramp         = min(1, (N - 1) / 5)     a contest with few entrants counts for less
 *   K = 48, the change is limited to +-50, and the result to 400..3000; the recorded delta is after - before.
 *
 * Beating strong people earns more than beating weak ones, and finishing last among equals costs about as much as
 * finishing first gains. It needs at least two participants and at least one solved problem, or nothing is rated.
 */
import { ELO } from "./engine.js";

export const CONTEST_RATING = { version: "contest-rating-v1.0", k: 48, maxChange: 50, minParticipants: 2, rampOpponents: 5 } as const;

export type ContestEntrant = { userId: string; rating: number; score: number; penaltyMin: number };
export type ContestChange = { userId: string; rank: number; ratingBefore: number; ratingAfter: number; delta: number; expectedRank: number; rawChange: number; capped: boolean };

const expected = (mine: number, theirs: number) => 1 / (1 + 10 ** ((theirs - mine) / ELO.scale));
/** 1 if a finished ahead of b, 0.5 for the same score and penalty, 0 if behind. */
const outcome = (a: ContestEntrant, b: ContestEntrant) => a.score !== b.score ? (a.score > b.score ? 1 : 0) : a.penaltyMin !== b.penaltyMin ? (a.penaltyMin < b.penaltyMin ? 1 : 0) : 0.5;

/** `entrants` may be in any order. Returns null when the contest cannot be rated. Ranks are 1 + the number of people strictly ahead. */
export function rateContest(entrants: ContestEntrant[]): ContestChange[] | null {
  const n = entrants.length;
  if (n < CONTEST_RATING.minParticipants || !entrants.some((e) => e.score > 0)) return null;
  const ramp = Math.min(1, (n - 1) / CONTEST_RATING.rampOpponents);
  return entrants.map((me) => {
    let surprise = 0, ahead = 0, predictedAhead = 0;
    for (const other of entrants) {
      if (other === me) continue;
      const result = outcome(me, other);
      surprise += result - expected(me.rating, other.rating);
      if (result === 0) ahead++;
      predictedAhead += expected(other.rating, me.rating);
    }
    const raw = (CONTEST_RATING.k * ramp * surprise) / (n - 1);
    const limited = Math.max(-CONTEST_RATING.maxChange, Math.min(CONTEST_RATING.maxChange, Math.round(raw)));
    const after = Math.max(ELO.minRating, Math.min(ELO.maxRating, me.rating + limited));
    return { userId: me.userId, rank: ahead + 1, ratingBefore: me.rating, ratingAfter: after, delta: after - me.rating, expectedRank: Math.round((1 + predictedAhead) * 10) / 10, rawChange: Math.round(raw * 100) / 100, capped: Math.abs(Math.round(raw)) > CONTEST_RATING.maxChange };
  });
}
