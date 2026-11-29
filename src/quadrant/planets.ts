// Quadrant Conflict - the planet rules (design doc section 11b). PURE
// functions: no database, no I/O.
//
// About ten planets per quadrant are placed in ordinary sectors, by a
// generator seeded from the stored GALAXY seed (so they can be added to a
// galaxy that already exists, and always come out the same for it). A planet's
// TYPE is the index of the commodity it produces; its RICHNESS (80-120%) scales
// the yield.
//
// A colony produces  floor(baseUnits * level * richness / 100)  units per day
// into a stockpile capped at  level * 500  (nothing more is made once it is
// full, so colonies need visiting).

import { QC } from "./config";
import { isStarbase, mulberry32 } from "./universe";

export interface PlanetSeed {
  sectorId: number;
  /** 0 = Ice World (Fuel Cells), 1 = Metal World (Alloys), 2 = Industrial World (Tech Parts). */
  kind: number;
  /** Percent: 80 = 0.80x. */
  richness: number;
}

export function generatePlanets(galaxySeed: number): PlanetSeed[] {
  const rng = mulberry32((galaxySeed ^ 0x5bd1e995) >>> 0);
  const pick = (n: number): number => Math.floor(rng() * n);
  const per = QC.sectorsPerQuadrant;
  const planets: PlanetSeed[] = [];

  for (let q = 0; q < QC.quadrantNames.length; q++) {
    // Candidate sectors: every non-starbase sector in the quadrant, shuffled.
    const candidates: number[] = [];
    for (let i = 0; i < per; i++) {
      const id = q * per + 1 + i;
      if (!isStarbase(id)) candidates.push(id);
    }
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = pick(i + 1);
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }

    // Kinds: a balanced spread (every commodity gets at least three planets
    // in each quadrant), shuffled.
    const kinds: number[] = [];
    for (let i = 0; i < QC.planets.perQuadrant; i++) kinds.push(i < 9 ? i % 3 : pick(3));
    for (let i = kinds.length - 1; i > 0; i--) {
      const j = pick(i + 1);
      [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
    }

    const span = QC.planets.richnessMax - QC.planets.richnessMin + 1;
    for (let i = 0; i < QC.planets.perQuadrant; i++) {
      planets.push({
        sectorId: candidates[i],
        kind: kinds[i],
        richness: QC.planets.richnessMin + pick(span),
      });
    }
  }
  return planets.sort((a, b) => a.sectorId - b.sectorId);
}

/** Units a colony produces per day. */
export function dailyOutput(kind: number, level: number, richness: number): number {
  return Math.floor((QC.planets.baseUnitsPerDay[kind] * level * richness) / 100);
}

export function storageCap(level: number): number {
  return level * QC.planets.storagePerLevel;
}

/** The stockpile after `days` whole days of production (never above the cap). */
export function stockAfter(stock: number, kind: number, level: number, richness: number, days: number): number {
  if (days <= 0 || level < 1) return stock;
  return Math.min(storageCap(level), stock + days * dailyOutput(kind, level, richness));
}

/** What the next level costs, or null at the maximum. */
export function levelUpCost(level: number): number | null {
  return level >= QC.planets.maxLevel ? null : QC.planets.upgradeCostPerLevel * level;
}

// ------------------------------------------------ Stage 3b: raids and defense

export type Rng = () => number;

/** The chance that pirates raid a colony on a given day: by quadrant, cut by
 *  20% of itself per defense level (so defense 5 is immune). */
export function raidChance(quadrant: number, defense: number): number {
  const base = QC.planets.raidChanceByQuadrant[quadrant] ?? 0;
  return Math.max(0, base * (1 - QC.planets.raidDefenseReduction * defense));
}

export interface Replay {
  stock: number;
  /** Raids that happened in the days replayed. */
  raids: number;
  /** Units the raiders carried off. */
  lost: number;
}

/**
 * Replays `days` whole days of a colony's life since it was last looked at:
 * each day adds its production (up to the storage cap) and then rolls for a
 * raid, which takes half the stockpile. To bound the work only the most recent
 * `raidLookbackDays` days are rolled; any older days just add production.
 * An unowned planet (level 0) is left alone.
 */
export function replayDays(
  stock: number,
  kind: number,
  level: number,
  richness: number,
  quadrant: number,
  defense: number,
  days: number,
  rng: Rng
): Replay {
  if (days <= 0 || level < 1) return { stock, raids: 0, lost: 0 };
  const rolled = Math.min(days, QC.planets.raidLookbackDays);
  let current = stockAfter(stock, kind, level, richness, days - rolled);
  const chance = raidChance(quadrant, defense);
  let raids = 0;
  let lost = 0;
  for (let day = 0; day < rolled; day++) {
    current = stockAfter(current, kind, level, richness, 1);
    if (rng() < chance) {
      const taken = Math.floor(current * QC.planets.raidLossFraction);
      current -= taken;
      raids += 1;
      lost += taken;
    }
  }
  return { stock: current, raids, lost };
}

/** What the next defense level costs, or null at the maximum. */
export function defenseCost(defense: number): number | null {
  return defense >= QC.planets.defenseMax ? null : QC.planets.defenseCostPerLevel * (defense + 1);
}
