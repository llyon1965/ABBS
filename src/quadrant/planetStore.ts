// Quadrant Conflict - the planets database layer (Stages 3 and 3b). Owns the
// `qc_planets` table. Like store.ts, every change runs in one transaction and
// re-reads what it depends on; claiming a planet is a single atomic
// `UPDATE ... WHERE owner_id IS NULL`, so two captains claiming the same
// planet at the same instant cannot both win (the Wordstar pattern).
//
// Planets are created the first time anyone needs them, from the galaxy's
// stored seed, so they can be added to a galaxy that already exists without
// touching any player's progress. Everything about a colony's past is lazy: its
// stockpile - production AND pirate raids - is replayed from the UTC day
// number whenever it is looked at (see planets.replayDays).

import { getDb } from "../db";
import { COMMODITIES, QC } from "./config";
import * as planets from "./planets";
import * as store from "./store";
import { quadrantOf } from "./universe";

const db = getDb();

db.exec(`
  CREATE TABLE IF NOT EXISTS qc_planets (
    sector_id INTEGER PRIMARY KEY,
    kind INTEGER NOT NULL,
    richness INTEGER NOT NULL,
    owner_id INTEGER,
    level INTEGER NOT NULL DEFAULT 0,
    stock INTEGER NOT NULL DEFAULT 0,
    updated_day INTEGER NOT NULL,
    claimed_at TEXT,
    defense INTEGER NOT NULL DEFAULT 0,
    raid_count INTEGER NOT NULL DEFAULT 0,
    raid_loss INTEGER NOT NULL DEFAULT 0
  );
`);

// Stage 3b added three columns. CREATE TABLE IF NOT EXISTS does nothing to a
// table that already exists, so an existing database is migrated here - safe
// to run on every start (the same pattern db.ts uses for its own columns).
{
  const columns = (db.prepare("PRAGMA table_info(qc_planets)").all() as Array<{ name: string }>).map((c) => c.name);
  if (!columns.includes("defense")) {
    db.exec("ALTER TABLE qc_planets ADD COLUMN defense INTEGER NOT NULL DEFAULT 0");
    console.log("Migrated: added qc_planets.defense.");
  }
  if (!columns.includes("raid_count")) {
    db.exec("ALTER TABLE qc_planets ADD COLUMN raid_count INTEGER NOT NULL DEFAULT 0");
    console.log("Migrated: added qc_planets.raid_count.");
  }
  if (!columns.includes("raid_loss")) {
    db.exec("ALTER TABLE qc_planets ADD COLUMN raid_loss INTEGER NOT NULL DEFAULT 0");
    console.log("Migrated: added qc_planets.raid_loss.");
  }
}

const today = (): number => Math.floor(Date.now() / 86400000);

let staticCache: Map<number, { kind: number; richness: number }> | null = null;

/** Creates the planets on first use. Idempotent. */
export function ensurePlanets(): void {
  store.ensureUniverse();
  if (db.prepare("SELECT value FROM qc_meta WHERE key = 'planets_generated'").get()) return;

  db.transaction(() => {
    if (db.prepare("SELECT value FROM qc_meta WHERE key = 'planets_generated'").get()) return;
    const row = db.prepare("SELECT value FROM qc_meta WHERE key = 'seed'").get() as { value: string };
    const insert = db.prepare(
      "INSERT INTO qc_planets (sector_id, kind, richness, updated_day) VALUES (?, ?, ?, ?)"
    );
    for (const p of planets.generatePlanets(parseInt(row.value, 10))) {
      insert.run(p.sectorId, p.kind, p.richness, today());
    }
    db.prepare("INSERT INTO qc_meta (key, value) VALUES ('planets_generated', ?)").run(new Date().toISOString());
  })();
  staticCache = null;
}

function staticPlanets(): Map<number, { kind: number; richness: number }> {
  ensurePlanets();
  if (staticCache) return staticCache;
  const map = new Map<number, { kind: number; richness: number }>();
  for (const r of db.prepare("SELECT sector_id, kind, richness FROM qc_planets").all() as Array<{
    sector_id: number;
    kind: number;
    richness: number;
  }>) {
    map.set(r.sector_id, { kind: r.kind, richness: r.richness });
  }
  staticCache = map;
  return map;
}

/** The planet in a sector (its type and richness), or null. Unchanging. */
export function planetAt(sectorId: number): { kind: number; richness: number } | null {
  return staticPlanets().get(sectorId) ?? null;
}

/** Every planet sector, in order. */
export function allPlanetSectors(): number[] {
  return [...staticPlanets().keys()].sort((a, b) => a - b);
}

export interface PlanetView {
  sectorId: number;
  kind: number;
  richness: number;
  ownerId: number | null;
  ownerHandle: string | null;
  level: number;
  /** The stockpile, already brought up to date. */
  stock: number;
  capacity: number;
  /** Units the colony makes per day (0 if unowned). */
  output: number;
  /** Defense rating, 0-5. */
  defense: number;
  /** Chance per day that pirates raid this colony, with its defense. */
  raidChance: number;
  /** Raids, and units carried off, since the owner last looked. */
  raidCount: number;
  raidLoss: number;
}

interface PlanetRow {
  sector_id: number;
  kind: number;
  richness: number;
  owner_id: number | null;
  level: number;
  stock: number;
  updated_day: number;
  defense: number;
  raid_count: number;
  raid_loss: number;
  handle: string | null;
}

/** Reads a planet, first replaying any days since the last look (production
 *  and raids). Call inside a transaction when the result will be acted on. */
function readPlanetFresh(sectorId: number): PlanetView | null {
  const r = db
    .prepare(
      "SELECT p.sector_id, p.kind, p.richness, p.owner_id, p.level, p.stock, p.updated_day, " +
        "p.defense, p.raid_count, p.raid_loss, u.handle " +
        "FROM qc_planets p LEFT JOIN users u ON u.id = p.owner_id WHERE p.sector_id = ?"
    )
    .get(sectorId) as PlanetRow | undefined;
  if (!r) return null;

  let stock = r.stock;
  let raidCount = r.raid_count;
  let raidLoss = r.raid_loss;
  const days = today() - r.updated_day;
  if (r.owner_id !== null && days > 0) {
    const replay = planets.replayDays(
      stock,
      r.kind,
      r.level,
      r.richness,
      quadrantOf(sectorId),
      r.defense,
      days,
      Math.random
    );
    stock = replay.stock;
    raidCount += replay.raids;
    raidLoss += replay.lost;
    db.prepare(
      "UPDATE qc_planets SET stock = ?, updated_day = ?, raid_count = ?, raid_loss = ? WHERE sector_id = ?"
    ).run(stock, today(), raidCount, raidLoss, sectorId);
  }
  const owned = r.owner_id !== null;
  return {
    sectorId,
    kind: r.kind,
    richness: r.richness,
    ownerId: r.owner_id,
    ownerHandle: r.handle,
    level: r.level,
    stock,
    capacity: owned ? planets.storageCap(r.level) : 0,
    output: owned ? planets.dailyOutput(r.kind, r.level, r.richness) : 0,
    defense: r.defense,
    raidChance: owned ? planets.raidChance(quadrantOf(sectorId), r.defense) : 0,
    raidCount,
    raidLoss,
  };
}

export function getPlanet(sectorId: number): PlanetView | null {
  ensurePlanets();
  return db.transaction(() => readPlanetFresh(sectorId))();
}

/** The colonies a captain owns, with stockpiles up to date. */
export function ownedPlanets(userId: number): PlanetView[] {
  ensurePlanets();
  return db.transaction(() => {
    const rows = db
      .prepare("SELECT sector_id FROM qc_planets WHERE owner_id = ? ORDER BY sector_id")
      .all(userId) as Array<{ sector_id: number }>;
    return rows.map((r) => readPlanetFresh(r.sector_id) as PlanetView);
  })();
}

const ownedCount = (userId: number): number =>
  (db.prepare("SELECT COUNT(*) AS n FROM qc_planets WHERE owner_id = ?").get(userId) as { n: number }).n;

const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

export type PlanetResult = { ok: true; player: store.Player; planet: PlanetView; detail: number } | { ok: false; reason: string };

/**
 * The shared checks for any action on the planet in the player's CURRENT
 * sector: not under attack, a planet here, and (when `mine`) that it is yours.
 */
function context(userId: number, mine: boolean): { p: store.Player; planet: PlanetView } | { error: string } {
  store.refreshTurns(userId);
  if (store.isUnderAttack(userId)) return { error: store.UNDER_ATTACK };
  const p = store.readPlayer(userId);
  const planet = readPlanetFresh(p.sector);
  if (!planet) return { error: "There is no planet in this sector." };
  if (mine && planet.ownerId !== userId) return { error: "That is not your colony." };
  return { p, planet };
}

/** Claims the unowned planet in this sector. `detail` = credits paid. */
export function claimPlanet(userId: number): PlanetResult {
  ensurePlanets();
  return db.transaction((): PlanetResult => {
    const c = context(userId, false);
    if ("error" in c) return fail(c.error);
    if (c.planet.ownerId !== null) return fail("Somebody has already claimed this planet.");
    if (ownedCount(userId) >= QC.planets.maxOwned) {
      return fail(`You already own ${QC.planets.maxOwned} planets, the most a captain may hold.`);
    }
    const cost = QC.planets.claimCost;
    if (c.p.credits < cost) return fail("You cannot afford that.");

    const r = db
      .prepare(
        "UPDATE qc_planets SET owner_id = ?, level = 1, stock = 0, defense = 0, raid_count = 0, raid_loss = 0, " +
          "updated_day = ?, claimed_at = datetime('now') WHERE sector_id = ? AND owner_id IS NULL"
      )
      .run(userId, today(), c.p.sector);
    if (r.changes !== 1) return fail("Somebody has already claimed this planet.");

    db.prepare("UPDATE qc_players SET credits = credits - ?, invested = invested + ? WHERE user_id = ?").run(
      cost,
      cost,
      userId
    );
    return {
      ok: true,
      player: store.readPlayer(userId),
      planet: readPlanetFresh(c.p.sector) as PlanetView,
      detail: cost,
    };
  })();
}

/** Loads as much of the stockpile as fits into your cargo holds.
 *  `detail` = units moved. */
export function collectPlanet(userId: number): PlanetResult {
  ensurePlanets();
  return db.transaction((): PlanetResult => {
    const c = context(userId, true);
    if ("error" in c) return fail(c.error);
    if (c.planet.stock < 1) return fail("There is nothing in the stockpile yet.");
    const free = c.p.holds - store.cargoUsed(c.p);
    if (free < 1) return fail("You have no free cargo space.");
    const qty = Math.min(c.planet.stock, free);

    db.prepare("UPDATE qc_planets SET stock = stock - ? WHERE sector_id = ?").run(qty, c.p.sector);
    db.prepare(`UPDATE qc_players SET cargo${c.planet.kind} = cargo${c.planet.kind} + ? WHERE user_id = ?`).run(
      qty,
      userId
    );
    return {
      ok: true,
      player: store.readPlayer(userId),
      planet: readPlanetFresh(c.p.sector) as PlanetView,
      detail: qty,
    };
  })();
}

/** Raises the colony one level. `detail` = credits paid. */
export function upgradePlanet(userId: number): PlanetResult {
  ensurePlanets();
  return db.transaction((): PlanetResult => {
    const c = context(userId, true);
    if ("error" in c) return fail(c.error);
    const cost = planets.levelUpCost(c.planet.level);
    if (cost === null) return fail("This colony is already at its maximum level.");
    if (c.p.credits < cost) return fail("You cannot afford that.");

    // The stockpile was brought up to date by readPlanetFresh above, so the
    // higher output applies only from now on.
    db.prepare("UPDATE qc_planets SET level = level + 1 WHERE sector_id = ?").run(c.p.sector);
    db.prepare("UPDATE qc_players SET credits = credits - ?, invested = invested + ? WHERE user_id = ?").run(
      cost,
      cost,
      userId
    );
    return {
      ok: true,
      player: store.readPlayer(userId),
      planet: readPlanetFresh(c.p.sector) as PlanetView,
      detail: cost,
    };
  })();
}

/** Raises the colony's defense one level (Stage 3b). `detail` = credits paid. */
export function defendPlanet(userId: number): PlanetResult {
  ensurePlanets();
  return db.transaction((): PlanetResult => {
    const c = context(userId, true);
    if ("error" in c) return fail(c.error);
    const cost = planets.defenseCost(c.planet.defense);
    if (cost === null) return fail("This colony's defenses are already at their maximum.");
    if (c.p.credits < cost) return fail("You cannot afford that.");

    db.prepare("UPDATE qc_planets SET defense = defense + 1 WHERE sector_id = ?").run(c.p.sector);
    db.prepare("UPDATE qc_players SET credits = credits - ?, invested = invested + ? WHERE user_id = ?").run(
      cost,
      cost,
      userId
    );
    return {
      ok: true,
      player: store.readPlayer(userId),
      planet: readPlanetFresh(c.p.sector) as PlanetView,
      detail: cost,
    };
  })();
}

/** Clears the raid report (raids and units lost since the owner last looked)
 *  once the owner has seen it. */
export function acknowledgeRaids(userId: number): PlanetResult {
  ensurePlanets();
  return db.transaction((): PlanetResult => {
    const c = context(userId, true);
    if ("error" in c) return fail(c.error);
    db.prepare("UPDATE qc_planets SET raid_count = 0, raid_loss = 0 WHERE sector_id = ?").run(c.p.sector);
    return {
      ok: true,
      player: store.readPlayer(userId),
      planet: readPlanetFresh(c.p.sector) as PlanetView,
      detail: 0,
    };
  })();
}

/** Gives the colony up: the planet becomes unclaimed and its stockpile,
 *  upgrades and defenses are lost. */
export function abandonPlanet(userId: number): PlanetResult {
  ensurePlanets();
  return db.transaction((): PlanetResult => {
    const c = context(userId, true);
    if ("error" in c) return fail(c.error);
    db.prepare(
      "UPDATE qc_planets SET owner_id = NULL, level = 0, stock = 0, defense = 0, raid_count = 0, raid_loss = 0, " +
        "claimed_at = NULL WHERE sector_id = ? AND owner_id = ?"
    ).run(c.p.sector, userId);
    return {
      ok: true,
      player: store.readPlayer(userId),
      planet: readPlanetFresh(c.p.sector) as PlanetView,
      detail: 0,
    };
  })();
}

/** The commodity a planet of this kind produces. */
export const productOf = (kind: number): string => COMMODITIES[kind].name;
