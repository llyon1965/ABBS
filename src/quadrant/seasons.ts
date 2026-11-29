// Quadrant Conflict - seasons (Stage 4; design doc section 11d). PURE
// functions: no database, no I/O, no clock (the day number is passed in).
//
// A season is 28 days, starting on a Monday (UTC). A captain's SEASON SCORE is
// the net worth gained during it (net worth now minus net worth at the season's
// start), so late joiners compete fairly and nothing is ever reset. The top
// three positive scores win in-game credit prizes.

import { QC } from "./config";

/** The season a UTC day number falls in (an absolute count from the epoch). */
export function seasonOf(day: number): number {
  return Math.floor((day - QC.seasons.epochDay) / QC.seasons.days);
}

export function seasonStartDay(season: number): number {
  return QC.seasons.epochDay + season * QC.seasons.days;
}

export function seasonEndDay(season: number): number {
  return seasonStartDay(season + 1) - 1;
}

/** Days left in the season `day` belongs to, counting today. */
export function daysLeft(day: number): number {
  return seasonEndDay(seasonOf(day)) - day + 1;
}

export interface Score {
  userId: number;
  gain: number;
}

export interface Placing {
  place: number;
  userId: number;
  gain: number;
  prize: number;
}

/** The prize winners of a season: the top scores that are above zero, best
 *  first (a tie goes to the lower user id, the earlier account). */
export function rankSeason(scores: Score[]): Placing[] {
  return scores
    .filter((s) => s.gain > 0)
    .sort((a, b) => b.gain - a.gain || a.userId - b.userId)
    .slice(0, QC.seasons.prizes.length)
    .map((s, i) => ({ place: i + 1, userId: s.userId, gain: s.gain, prize: QC.seasons.prizes[i] }));
}
