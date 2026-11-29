// Quadrant Conflict - the galaxy generator and path-finding. PURE functions:
// no database, no I/O, deterministic for a given seed (so a galaxy can always
// be rebuilt from its stored seed, and the self-check can verify the
// generator's guarantees with fixed seeds).

import { PORT_PATTERNS, QC, STARBASE_PATTERN } from "./config";

/** A small, fast, well-known seeded random generator (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SectorRecord {
  id: number;
  quadrant: number; // 0-3
  kind: "space" | "starbase";
}

export interface Galaxy {
  sectors: SectorRecord[];
  /** Each lane once, as [smaller id, larger id]. */
  lanes: Array<[number, number]>;
  ports: Array<{ sectorId: number; pattern: string }>;
}

export const TOTAL_SECTORS = QC.quadrantNames.length * QC.sectorsPerQuadrant;

export function quadrantOf(sectorId: number): number {
  return Math.floor((sectorId - 1) / QC.sectorsPerQuadrant);
}

export function isStarbase(sectorId: number): boolean {
  return (QC.starbaseSectors as readonly number[]).includes(sectorId);
}

export function generateGalaxy(seed: number): Galaxy {
  const rng = mulberry32(seed);
  const pick = (n: number): number => Math.floor(rng() * n);
  const per = QC.sectorsPerQuadrant;

  const laneKeys = new Set<string>();
  const lanes: Array<[number, number]> = [];
  const degree = new Map<number, number>();
  const deg = (id: number): number => degree.get(id) ?? 0;

  /** Adds a lane if it is new and neither end is at the lane limit. */
  const addLane = (a: number, b: number): boolean => {
    if (a === b) return false;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const key = `${lo}-${hi}`;
    if (laneKeys.has(key)) return false;
    if (deg(a) >= QC.maxLanes || deg(b) >= QC.maxLanes) return false;
    laneKeys.add(key);
    lanes.push([lo, hi]);
    degree.set(a, deg(a) + 1);
    degree.set(b, deg(b) + 1);
    return true;
  };

  // ---- inside each quadrant: a connecting chain, then random extra lanes ----
  for (let q = 0; q < QC.quadrantNames.length; q++) {
    const first = q * per + 1;
    const ids: number[] = [];
    for (let i = 0; i < per; i++) ids.push(first + i);

    // Fisher-Yates shuffle, then chain the shuffled order: this alone
    // guarantees the quadrant is connected.
    for (let i = ids.length - 1; i > 0; i--) {
      const j = pick(i + 1);
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    for (let i = 0; i + 1 < ids.length; i++) addLane(ids[i], ids[i + 1]);

    let extras = 0;
    for (let attempt = 0; attempt < 5000 && extras < QC.extraLanesPerQuadrant; attempt++) {
      if (addLane(ids[pick(per)], ids[pick(per)])) extras++;
    }
    // The chain's two ends have only one lane; lift everyone to the minimum.
    for (const id of ids) {
      for (let guard = 0; guard < 500 && deg(id) < QC.minLanes; guard++) {
        addLane(id, ids[pick(per)]);
      }
    }
  }

  // ---- gateways between adjacent quadrants (never at a starbase) ----
  const borders: Array<[number, number]> = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 0],
  ];
  for (const [qa, qb] of borders) {
    const want = QC.gatewaysMin + pick(QC.gatewaysMax - QC.gatewaysMin + 1);
    let made = 0;
    for (let guard = 0; guard < 2000 && made < want; guard++) {
      const a = qa * per + 1 + pick(per);
      const b = qb * per + 1 + pick(per);
      if (isStarbase(a) || isStarbase(b)) continue;
      if (addLane(a, b)) made++;
    }
  }

  // ---- sectors and ports ----
  const sectors: SectorRecord[] = [];
  const ports: Array<{ sectorId: number; pattern: string }> = [];
  for (let id = 1; id <= TOTAL_SECTORS; id++) {
    const starbase = isStarbase(id);
    sectors.push({ id, quadrant: quadrantOf(id), kind: starbase ? "starbase" : "space" });
    if (starbase) {
      ports.push({ sectorId: id, pattern: STARBASE_PATTERN });
    } else if (rng() < QC.portChance) {
      ports.push({ sectorId: id, pattern: PORT_PATTERNS[pick(PORT_PATTERNS.length)] });
    }
  }

  lanes.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  return { sectors, lanes, ports };
}

export function adjacencyFromLanes(lanes: Array<[number, number]>): Map<number, number[]> {
  const adj = new Map<number, number[]>();
  const add = (a: number, b: number): void => {
    const list = adj.get(a);
    if (list) list.push(b);
    else adj.set(a, [b]);
  };
  for (const [a, b] of lanes) {
    add(a, b);
    add(b, a);
  }
  for (const list of adj.values()) list.sort((x, y) => x - y);
  return adj;
}

/**
 * The shortest route from `from` to `to` as the list of sectors to fly
 * through (excluding `from`, including `to`), or null if there is none.
 * A player only knows the lanes out of sectors they have visited, so a route
 * may only pass THROUGH sectors for which `canExpand` is true; the destination
 * itself need only be reachable from one.
 */
export function shortestPath(
  adj: Map<number, number[]>,
  from: number,
  to: number,
  canExpand: (sectorId: number) => boolean
): number[] | null {
  if (from === to) return [];
  const previous = new Map<number, number>();
  const seen = new Set<number>([from]);
  const queue: number[] = [from];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head];
    if (current !== from && !canExpand(current)) continue;
    for (const next of adj.get(current) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      previous.set(next, current);
      if (next === to) {
        const path: number[] = [to];
        let step = to;
        while (previous.get(step) !== from) {
          step = previous.get(step) as number;
          path.push(step);
        }
        return path.reverse();
      }
      queue.push(next);
    }
  }
  return null;
}
