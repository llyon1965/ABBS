// Quadrant Conflict - galactic events (Stage 4; design doc section 11d). PURE
// functions: no database, no I/O, no clock (the day number is passed in).
//
// Events are a pure function of the GALAXY SEED and the UTC DAY NUMBER: the
// same day always yields the same events for everyone, however they are asked
// for. So there is nothing to write down, nothing to clean up and nothing that
// can get out of step - "what is happening today" is simply computed.
//
// Each day has a 60% chance that a new event STARTS (kind, quadrant, and for a
// shortage or glut the commodity, all drawn from a generator seeded by the
// galaxy seed and that day). Events last 2-4 days, so what is in force today is
// whatever started in the last few days and has not yet ended.

import { COMMODITIES, QC } from "./config";
import { mulberry32 } from "./universe";

export type EventKind = (typeof QC.events.kinds)[number]["id"];

export interface GalacticEvent {
  /** The UTC day number on which it began. */
  startDay: number;
  kind: EventKind;
  /** 0-3: the quadrant it affects. */
  quadrant: number;
  /** For a shortage or glut: the commodity index; otherwise null. */
  commodity: number | null;
  /** How many days it lasts, counting the first. */
  days: number;
}

export const endDay = (e: GalacticEvent): number => e.startDay + e.days - 1;

const TOTAL_WEIGHT = QC.events.kinds.reduce((sum, k) => sum + k.weight, 0);
const LONGEST = Math.max(...QC.events.kinds.map((k) => k.maxDays));

/** The event that STARTS on `day` (if any) - deterministic for a seed. */
export function eventStartingOn(seed: number, day: number): GalacticEvent | null {
  const rng = mulberry32((seed ^ Math.imul(day + 1, 0x9e3779b1)) >>> 0);
  rng(); // the first output of neighbouring seeds is correlated; skip it
  if (rng() >= QC.events.startChancePerDay) return null;

  let roll = rng() * TOTAL_WEIGHT;
  let chosen = QC.events.kinds[QC.events.kinds.length - 1];
  for (const k of QC.events.kinds) {
    if (roll < k.weight) {
      chosen = k;
      break;
    }
    roll -= k.weight;
  }

  const quadrant = Math.floor(rng() * QC.quadrantNames.length);
  const pricesOne = chosen.id === "shortage" || chosen.id === "glut";
  const commodity = pricesOne ? Math.floor(rng() * COMMODITIES.length) : null;
  const span = chosen.maxDays - chosen.minDays + 1;
  const days = chosen.minDays + Math.floor(rng() * span);
  return { startDay: day, kind: chosen.id, quadrant, commodity, days };
}

/** The events in force on `day`, oldest first. */
export function activeEvents(seed: number, day: number): GalacticEvent[] {
  const found: GalacticEvent[] = [];
  for (let d = day - (LONGEST - 1); d <= day; d++) {
    const e = eventStartingOn(seed, d);
    if (e && endDay(e) >= day) found.push(e);
  }
  return found;
}

/** Events that have already ended, most recently ended first. */
export function recentEvents(seed: number, day: number, limit: number): GalacticEvent[] {
  const found: GalacticEvent[] = [];
  for (let d = day - 20; d < day; d++) {
    const e = eventStartingOn(seed, d);
    if (e && endDay(e) < day) found.push(e);
  }
  found.sort((a, b) => endDay(b) - endDay(a) || b.startDay - a.startDay);
  return found.slice(0, limit);
}

/** The factor applied to a commodity's base price in a quadrant: a shortage or
 *  glut of THAT commodity, and any boom or slump, multiplied together. */
export function priceMultiplier(active: GalacticEvent[], quadrant: number, commodity: number): number {
  let m = 1;
  for (const e of active) {
    if (e.quadrant !== quadrant) continue;
    if (e.kind === "shortage" && e.commodity === commodity) m *= QC.events.shortageMultiplier;
    else if (e.kind === "glut" && e.commodity === commodity) m *= QC.events.glutMultiplier;
    else if (e.kind === "boom") m *= QC.events.boomMultiplier;
    else if (e.kind === "slump") m *= QC.events.slumpMultiplier;
  }
  return m;
}

/** Turns a jump costs: more to ENTER a blockaded quadrant from another one. */
export function jumpTurnCost(active: GalacticEvent[], fromQuadrant: number, toQuadrant: number): number {
  if (fromQuadrant === toQuadrant) return 1;
  return active.some((e) => e.kind === "blockade" && e.quadrant === toQuadrant) ? QC.events.blockadeTurnCost : 1;
}

/** The factor applied to the pirate encounter chance in a quadrant. */
export function encounterMultiplier(active: GalacticEvent[], quadrant: number): number {
  let m = 1;
  for (const e of active) {
    if (e.quadrant !== quadrant) continue;
    if (e.kind === "surge") m *= QC.events.surgeEncounterMultiplier;
    else if (e.kind === "sweep") m *= QC.events.sweepEncounterMultiplier;
  }
  return m;
}

const percent = (multiplier: number): number => Math.round(Math.abs(multiplier - 1) * 100);

/** One line of news about an event, with how long it has left (or how long ago it ended). */
export function describeEvent(e: GalacticEvent, day: number): string {
  const where = `${QC.quadrantNames[e.quadrant]} Quadrant`;
  const left = endDay(e) - day + 1;
  const timing = left > 0 ? `${left} day${left === 1 ? "" : "s"} left` : `ended ${day - endDay(e)} day${day - endDay(e) === 1 ? "" : "s"} ago`;
  const goods = e.commodity === null ? "" : COMMODITIES[e.commodity].name;
  switch (e.kind) {
    case "shortage":
      return `Shortage of ${goods} in the ${where}: prices up ${percent(QC.events.shortageMultiplier)}% (${timing}).`;
    case "glut":
      return `Glut of ${goods} in the ${where}: prices down ${percent(QC.events.glutMultiplier)}% (${timing}).`;
    case "boom":
      return `Trade boom in the ${where}: all prices up ${percent(QC.events.boomMultiplier)}% (${timing}).`;
    case "slump":
      return `Slump in the ${where}: all prices down ${percent(QC.events.slumpMultiplier)}% (${timing}).`;
    case "blockade":
      return `Blockade of the ${where}: jumping into it costs ${QC.events.blockadeTurnCost} turns (${timing}).`;
    case "surge":
      return `Pirate surge in the ${where}: attacks ${percent(QC.events.surgeEncounterMultiplier)}% more likely (${timing}).`;
    case "sweep":
      return `Patrol sweep in the ${where}: attacks ${percent(QC.events.sweepEncounterMultiplier)}% less likely (${timing}).`;
  }
}
