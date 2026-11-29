// Quadrant Conflict - the Space Pirates combat rules (design doc section 6).
// PURE functions: no database, no I/O; every random draw comes from an
// injected generator so the self-check can run thousands of fights.
//
// A pirate's LEVEL is the quadrant it lurks in plus one (Alpha 1 ... Delta 4).
// Each round the player strikes first:
//   player damage = lasers * (3 + d4)          (d4 = 1..4, so 4-7 per laser)
//   pirate damage = max(1, attack * (0.6 .. 1.2) - 1.5 * shields)
// A pirate that is destroyed does not strike back in the same round.

import { QC } from "./config";

export type Rng = () => number;

export interface Pirate {
  level: number;
  attack: number;
  hull: number;
  maxHull: number;
}

/** Chance of a pirate encounter on a jump into a sector of `quadrant`
 *  (0-3), raised by up to half again when the player's cargo is valuable. */
export function encounterChance(quadrant: number, cargoValue: number): number {
  const base = QC.pirates.chanceByQuadrant[quadrant] ?? 0;
  const lure = 1 + Math.min(QC.pirates.lureMax, cargoValue / QC.pirates.lureCargoValue);
  return base * lure;
}

/** A fresh pirate for that quadrant, its attack and hull varied by +-20%. */
export function makePirate(quadrant: number, rng: Rng): Pirate {
  const level = quadrant + 1;
  const spread = (): number => 1 + (rng() * 2 - 1) * QC.pirates.variance;
  const attack = Math.max(1, Math.round((QC.pirates.attackBase + QC.pirates.attackPerLevel * level) * spread()));
  const hull = Math.max(1, Math.round((QC.pirates.hullBase + QC.pirates.hullPerLevel * level) * spread()));
  return { level, attack, hull, maxHull: hull };
}

export function laserDamage(lasers: number, rng: Rng): number {
  return lasers * (3 + 1 + Math.floor(rng() * 4));
}

export function pirateStrike(attack: number, shields: number, rng: Rng): number {
  return Math.max(1, Math.floor(attack * (0.6 + 0.6 * rng()) - 1.5 * shields));
}

export function bountyFor(level: number, rng: Rng): number {
  return Math.floor(QC.pirates.bountyBase * level * (1 + rng()));
}

/** Salvage from a wreck: a 25% chance of 5-15 units of one commodity. */
export function salvageRoll(rng: Rng): { commodity: number; qty: number } | null {
  if (rng() >= QC.pirates.salvageChance) return null;
  const span = QC.pirates.salvageMax - QC.pirates.salvageMin + 1;
  return { commodity: Math.floor(rng() * 3), qty: QC.pirates.salvageMin + Math.floor(rng() * span) };
}

/** What the pirates demand: 10% of your credits, at least 100. Null when you
 *  have less than the minimum (there is nothing worth paying). */
export function tributeFor(credits: number): number | null {
  if (credits < QC.pirates.tributeMin) return null;
  return Math.min(credits, Math.max(QC.pirates.tributeMin, Math.floor(credits * QC.pirates.tributeFraction)));
}

export const fleeSucceeds = (rng: Rng): boolean => rng() < QC.pirates.fleeChance;
export const tributeAccepted = (rng: Rng): boolean => rng() < QC.pirates.tributeAccept;

/** Credits lost when a ship is destroyed. */
export function creditsLostOnDeath(credits: number): number {
  return Math.floor(credits * QC.pirates.deathCreditLoss);
}

/** A fight to the death with no fleeing or paying - for the self-check. */
export function simulateFight(
  lasers: number,
  shields: number,
  hull: number,
  pirate: Pirate,
  rng: Rng
): { won: boolean; hullLeft: number; rounds: number } {
  let pirateHull = pirate.hull;
  let myHull = hull;
  for (let rounds = 1; rounds <= 1000; rounds++) {
    pirateHull -= laserDamage(lasers, rng);
    if (pirateHull <= 0) return { won: true, hullLeft: myHull, rounds };
    myHull -= pirateStrike(pirate.attack, shields, rng);
    if (myHull <= 0) return { won: false, hullLeft: 0, rounds };
  }
  return { won: false, hullLeft: myHull, rounds: 1000 };
}
