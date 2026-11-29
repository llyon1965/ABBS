// Quadrant Conflict - the database layer. Owns its own tables (see the note
// on getDb() in db.ts) and is the ONLY code that touches them. Every change
// runs inside one transaction and re-reads the state it depends on (turns,
// position, credits, cargo, the port's stock, any pirate encounter), so
// simultaneous players, or one player in two sessions, can never corrupt
// anything or beat a price that has since moved - the same discipline as
// Wordstar's compare-and-set.
//
// Time is lazy: there are no background jobs. A player's daily turns and a
// port's stock are brought up to date from timestamps (a UTC day number) at
// the moment somebody next touches them.
//
// PIRATE ENCOUNTERS ARE PERSISTED the instant they begin (in the same
// transaction as the jump that triggered them) and resumed when the player
// returns. Otherwise closing the browser tab would be a free escape from any
// fight you were losing. While an encounter is open you cannot jump, trade,
// upgrade or repair.

import crypto from "crypto";
import { getDb } from "../db";
import * as combat from "./combat";
import { COMMODITIES, QC } from "./config";
import * as events from "./events";
import * as market from "./market";
import * as seasons from "./seasons";
import { adjacencyFromLanes, generateGalaxy, mulberry32, quadrantOf, shortestPath } from "./universe";

const db = getDb();

db.exec(`
  CREATE TABLE IF NOT EXISTS qc_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS qc_sectors (
    id INTEGER PRIMARY KEY,
    quadrant INTEGER NOT NULL,
    kind TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS qc_lanes (
    a INTEGER NOT NULL,
    b INTEGER NOT NULL,
    PRIMARY KEY (a, b)
  );
  CREATE TABLE IF NOT EXISTS qc_ports (
    sector_id INTEGER PRIMARY KEY,
    pattern TEXT NOT NULL,
    stock0 INTEGER NOT NULL,
    stock1 INTEGER NOT NULL,
    stock2 INTEGER NOT NULL,
    updated_day INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS qc_players (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    sector INTEGER NOT NULL,
    credits INTEGER NOT NULL,
    holds INTEGER NOT NULL,
    cargo0 INTEGER NOT NULL DEFAULT 0,
    cargo1 INTEGER NOT NULL DEFAULT 0,
    cargo2 INTEGER NOT NULL DEFAULT 0,
    hull INTEGER NOT NULL,
    max_hull INTEGER NOT NULL,
    lasers INTEGER NOT NULL,
    shields INTEGER NOT NULL DEFAULT 0,
    turns INTEGER NOT NULL,
    turn_day INTEGER NOT NULL,
    kills INTEGER NOT NULL DEFAULT 0,
    deaths INTEGER NOT NULL DEFAULT 0,
    invested INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_played_at TEXT
  );
  CREATE TABLE IF NOT EXISTS qc_known (
    user_id INTEGER NOT NULL,
    sector_id INTEGER NOT NULL,
    PRIMARY KEY (user_id, sector_id)
  );
  -- Seasons (Stage 4): each captain's net worth at the start of a season, and
  -- the prize winners of each closed one (seen = 0 until told on next entry).
  CREATE TABLE IF NOT EXISTS qc_season_scores (
    season INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    start_worth INTEGER NOT NULL,
    PRIMARY KEY (season, user_id)
  );
  CREATE TABLE IF NOT EXISTS qc_season_results (
    season INTEGER NOT NULL,
    place INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    gain INTEGER NOT NULL,
    prize INTEGER NOT NULL,
    seen INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (season, place)
  );
  -- A pirate fight in progress: at most one per player.
  CREATE TABLE IF NOT EXISTS qc_encounters (
    user_id INTEGER PRIMARY KEY,
    level INTEGER NOT NULL,
    attack INTEGER NOT NULL,
    hull INTEGER NOT NULL,
    max_hull INTEGER NOT NULL,
    rounds INTEGER NOT NULL DEFAULT 0
  );
`);

/** The current UTC day number (days since 1970-01-01). */
const today = (): number => Math.floor(Date.now() / 86400000);

// ---------------------------------------------------------------- the galaxy

/** Builds the galaxy the first time anyone plays. Idempotent. */
export function ensureUniverse(): void {
  if (db.prepare("SELECT value FROM qc_meta WHERE key = 'generated'").get()) return;

  db.transaction(() => {
    // Re-check inside the transaction: two first callers cannot both build it.
    if (db.prepare("SELECT value FROM qc_meta WHERE key = 'generated'").get()) return;

    const seed = crypto.randomInt(1, 2147483647);
    const galaxy = generateGalaxy(seed);
    const stockRng = mulberry32(seed ^ 0x9e3779b9);

    const insertSector = db.prepare("INSERT INTO qc_sectors (id, quadrant, kind) VALUES (?, ?, ?)");
    for (const s of galaxy.sectors) insertSector.run(s.id, s.quadrant, s.kind);

    const insertLane = db.prepare("INSERT INTO qc_lanes (a, b) VALUES (?, ?)");
    for (const [a, b] of galaxy.lanes) insertLane.run(a, b);

    const kindOf = new Map(galaxy.sectors.map((s) => [s.id, s.kind]));
    const insertPort = db.prepare(
      "INSERT INTO qc_ports (sector_id, pattern, stock0, stock1, stock2, updated_day) VALUES (?, ?, ?, ?, ?, ?)"
    );
    for (const p of galaxy.ports) {
      const capacity = kindOf.get(p.sectorId) === "starbase" ? QC.starbaseCapacity : QC.capacity;
      insertPort.run(
        p.sectorId,
        p.pattern,
        market.openingStock(p.pattern[0], capacity, stockRng),
        market.openingStock(p.pattern[1], capacity, stockRng),
        market.openingStock(p.pattern[2], capacity, stockRng),
        today()
      );
    }

    db.prepare("INSERT INTO qc_meta (key, value) VALUES ('seed', ?)").run(String(seed));
    db.prepare("INSERT INTO qc_meta (key, value) VALUES ('generated', ?)").run(new Date().toISOString());
  })();
  cache = null;
}

interface StaticData {
  adjacency: Map<number, number[]>;
  kind: Map<number, "space" | "starbase">;
  patterns: Map<number, string>;
  /** Starbase sectors and the sectors next to them: pirates never come here. */
  safe: Set<number>;
}
let cache: StaticData | null = null;

/** The parts of the galaxy that never change, loaded once. */
function staticData(): StaticData {
  ensureUniverse();
  if (cache) return cache;
  const lanes = (db.prepare("SELECT a, b FROM qc_lanes").all() as Array<{ a: number; b: number }>).map(
    (r): [number, number] => [r.a, r.b]
  );
  const kind = new Map<number, "space" | "starbase">();
  for (const r of db.prepare("SELECT id, kind FROM qc_sectors").all() as Array<{
    id: number;
    kind: "space" | "starbase";
  }>) {
    kind.set(r.id, r.kind);
  }
  const patterns = new Map<number, string>();
  for (const r of db.prepare("SELECT sector_id, pattern FROM qc_ports").all() as Array<{
    sector_id: number;
    pattern: string;
  }>) {
    patterns.set(r.sector_id, r.pattern);
  }
  const adjacency = adjacencyFromLanes(lanes);
  const safe = new Set<number>();
  for (const [id, k] of kind) {
    if (k !== "starbase") continue;
    safe.add(id);
    for (const n of adjacency.get(id) ?? []) safe.add(n);
  }
  cache = { adjacency, kind, patterns, safe };
  return cache;
}

export interface SectorInfo {
  id: number;
  quadrant: number;
  kind: "space" | "starbase";
  lanes: number[];
  /** The port's pattern ("SBB" ...), or null if there is no port. */
  pattern: string | null;
  /** True in a starbase sector and the sectors next to one. */
  safe: boolean;
}

export function sectorInfo(id: number): SectorInfo {
  const data = staticData();
  return {
    id,
    quadrant: quadrantOf(id),
    kind: data.kind.get(id) ?? "space",
    lanes: data.adjacency.get(id) ?? [],
    pattern: data.patterns.get(id) ?? null,
    safe: data.safe.has(id),
  };
}

// ---------------------------------------------------------------- the player

export interface Player {
  userId: number;
  sector: number;
  credits: number;
  holds: number;
  /** Units carried, in COMMODITIES order. */
  cargo: [number, number, number];
  hull: number;
  maxHull: number;
  lasers: number;
  shields: number;
  turns: number;
  kills: number;
  deaths: number;
  invested: number;
}

interface PlayerRow {
  user_id: number;
  sector: number;
  credits: number;
  holds: number;
  cargo0: number;
  cargo1: number;
  cargo2: number;
  hull: number;
  max_hull: number;
  lasers: number;
  shields: number;
  turns: number;
  kills: number;
  deaths: number;
  invested: number;
}

export function readPlayer(userId: number): Player {
  const r = db.prepare("SELECT * FROM qc_players WHERE user_id = ?").get(userId) as PlayerRow;
  return {
    userId: r.user_id,
    sector: r.sector,
    credits: r.credits,
    holds: r.holds,
    cargo: [r.cargo0, r.cargo1, r.cargo2],
    hull: r.hull,
    maxHull: r.max_hull,
    lasers: r.lasers,
    shields: r.shields,
    turns: r.turns,
    kills: r.kills,
    deaths: r.deaths,
    invested: r.invested,
  };
}

/** Restores a full day's turns if the UTC day has changed since last play. */
export function refreshTurns(userId: number): void {
  // Every action that can change a captain's net worth starts here, so the
  // season rollover is hooked in here: the FIRST action after a season boundary
  // closes the old season before it can change anything.
  ensureSeason();
  db.prepare(
    "UPDATE qc_players SET turns = ?, turn_day = ? WHERE user_id = ? AND turn_day <> ?"
  ).run(QC.turnsPerDay, today(), userId, today());
  db.prepare("UPDATE qc_players SET last_played_at = datetime('now') WHERE user_id = ?").run(userId);
}

/** Finds (or creates, on first play) the player's ship, with turns up to date. */
export function loadPlayer(userId: number): Player {
  ensureUniverse();
  return db.transaction((): Player => {
    db.prepare(
      "INSERT OR IGNORE INTO qc_players " +
        "(user_id, sector, credits, holds, hull, max_hull, lasers, turns, turn_day) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(
      userId,
      QC.start.sector,
      QC.start.credits,
      QC.start.holds,
      QC.start.hull,
      QC.start.hull,
      QC.start.lasers,
      QC.turnsPerDay,
      today()
    );
    db.prepare("INSERT OR IGNORE INTO qc_known (user_id, sector_id) VALUES (?, ?)").run(
      userId,
      QC.start.sector
    );
    refreshTurns(userId);
    ensureSeasonRow(userId);
    return readPlayer(userId);
  })();
}

export function cargoUsed(p: Player): number {
  return p.cargo[0] + p.cargo[1] + p.cargo[2];
}

/** The cargo valued at base prices (what tempts pirates and counts in rankings). */
export function cargoValue(p: Player): number {
  return p.cargo.reduce((sum, n, i) => sum + n * COMMODITIES[i].base, 0);
}

/** Credits + cargo at base prices + half of what was spent on upgrades. */
export function netWorth(p: Player): number {
  return p.credits + cargoValue(p) + Math.floor(p.invested / 2);
}

// ---------------------------------------------------------------- encounters

export interface Encounter {
  level: number;
  attack: number;
  hull: number;
  maxHull: number;
  rounds: number;
}

interface EncounterRow {
  level: number;
  attack: number;
  hull: number;
  max_hull: number;
  rounds: number;
}

function readEncounter(userId: number): Encounter | null {
  const r = db.prepare("SELECT level, attack, hull, max_hull, rounds FROM qc_encounters WHERE user_id = ?").get(
    userId
  ) as EncounterRow | undefined;
  return r ? { level: r.level, attack: r.attack, hull: r.hull, maxHull: r.max_hull, rounds: r.rounds } : null;
}

export const isUnderAttack = (userId: number): boolean => readEncounter(userId) !== null;

export const UNDER_ATTACK = "Pirates are on you - deal with them first!";

/** The fight in progress, if any. */
export function getEncounter(userId: number): Encounter | null {
  return readEncounter(userId);
}

// ------------------------------------------------------------------ movement

export type JumpResult =
  | { ok: true; player: Player; encounter: Encounter | null }
  | { ok: false; reason: string };

/** One warp jump along a lane: costs one turn, and may run into pirates. */
export function jump(userId: number, to: number): JumpResult {
  const data = staticData();
  return db.transaction((): JumpResult => {
    refreshTurns(userId);
    if (isUnderAttack(userId)) return { ok: false, reason: UNDER_ATTACK };
    const p = readPlayer(userId);
    if (!data.adjacency.get(p.sector)?.includes(to)) {
      return { ok: false, reason: "There is no warp lane from here to that sector." };
    }
    const active = galacticEvents();
    const cost = events.jumpTurnCost(active, quadrantOf(p.sector), quadrantOf(to));
    if (p.turns < cost) {
      return {
        ok: false,
        reason:
          p.turns < 1
            ? "You are out of turns for today. They are restored at midnight UTC."
            : `A blockade makes that jump cost ${cost} turns, and you have only ${p.turns}.`,
      };
    }
    db.prepare("UPDATE qc_players SET sector = ?, turns = turns - ? WHERE user_id = ?").run(to, cost, userId);
    db.prepare("INSERT OR IGNORE INTO qc_known (user_id, sector_id) VALUES (?, ?)").run(userId, to);

    let encounter: Encounter | null = null;
    if (
      !data.safe.has(to) &&
      Math.random() < combat.encounterChance(quadrantOf(to), cargoValue(p)) * events.encounterMultiplier(active, quadrantOf(to))
    ) {
      const pirate = combat.makePirate(quadrantOf(to), Math.random);
      db.prepare(
        "INSERT INTO qc_encounters (user_id, level, attack, hull, max_hull, rounds) VALUES (?, ?, ?, ?, ?, 0)"
      ).run(userId, pirate.level, pirate.attack, pirate.hull, pirate.maxHull);
      encounter = { level: pirate.level, attack: pirate.attack, hull: pirate.hull, maxHull: pirate.maxHull, rounds: 0 };
    }
    return { ok: true, player: readPlayer(userId), encounter };
  })();
}

/** The sectors this player has visited. */
export function visitedSectors(userId: number): Set<number> {
  const rows = db.prepare("SELECT sector_id FROM qc_known WHERE user_id = ?").all(userId) as Array<{
    sector_id: number;
  }>;
  return new Set(rows.map((r) => r.sector_id));
}

/** A sector is "known" if visited, or next to one that was (its number is
 *  then on the charts, though its own lanes are not). */
export function isKnown(userId: number, sectorId: number): boolean {
  const visited = visitedSectors(userId);
  if (visited.has(sectorId)) return true;
  return (staticData().adjacency.get(sectorId) ?? []).some((n) => visited.has(n));
}

/** The shortest route through charted space, or null if none is known. */
export function plotCourse(userId: number, from: number, to: number): number[] | null {
  const visited = visitedSectors(userId);
  return shortestPath(staticData().adjacency, from, to, (id) => visited.has(id));
}

// -------------------------------------------------------------------- combat

export type CombatAction = "fight" | "flee" | "pay";

export type CombatResult =
  | { kind: "none" }
  | {
      kind: "continue";
      player: Player;
      encounter: Encounter;
      dealt: number;
      taken: number;
      note: "" | "flee-failed" | "tribute-refused" | "cannot-pay";
    }
  | { kind: "victory"; player: Player; dealt: number; bounty: number; salvage: { commodity: number; qty: number } | null }
  | { kind: "fled"; player: Player }
  | { kind: "paid"; player: Player; amount: number }
  | { kind: "destroyed"; player: Player; dealt: number; taken: number; lostCredits: number };

/** Plays one round of the fight in progress. */
export function combatRound(userId: number, action: CombatAction): CombatResult {
  return db.transaction((): CombatResult => {
    ensureSeason(); // a fight's bounty or losses change net worth
    const enc = readEncounter(userId);
    if (!enc) return { kind: "none" };
    const p = readPlayer(userId);
    const rng = Math.random;

    let dealt = 0;
    let note: "" | "flee-failed" | "tribute-refused" | "cannot-pay" = "";

    if (action === "fight") {
      dealt = combat.laserDamage(p.lasers, rng);
      enc.hull -= dealt;
      if (enc.hull <= 0) {
        const bounty = combat.bountyFor(enc.level, rng);
        let salvage = combat.salvageRoll(rng);
        if (salvage) {
          salvage.qty = Math.min(salvage.qty, p.holds - cargoUsed(p));
          if (salvage.qty < 1) salvage = null;
        }
        db.prepare("UPDATE qc_players SET credits = credits + ?, kills = kills + 1 WHERE user_id = ?").run(
          bounty,
          userId
        );
        if (salvage) {
          db.prepare(`UPDATE qc_players SET cargo${salvage.commodity} = cargo${salvage.commodity} + ? WHERE user_id = ?`).run(
            salvage.qty,
            userId
          );
        }
        db.prepare("DELETE FROM qc_encounters WHERE user_id = ?").run(userId);
        return { kind: "victory", player: readPlayer(userId), dealt, bounty, salvage };
      }
    } else if (action === "flee") {
      if (combat.fleeSucceeds(rng)) {
        db.prepare("DELETE FROM qc_encounters WHERE user_id = ?").run(userId);
        return { kind: "fled", player: readPlayer(userId) };
      }
      note = "flee-failed";
    } else {
      const amount = combat.tributeFor(p.credits);
      if (amount === null) {
        note = "cannot-pay";
      } else if (combat.tributeAccepted(rng)) {
        db.prepare("UPDATE qc_players SET credits = credits - ? WHERE user_id = ?").run(amount, userId);
        db.prepare("DELETE FROM qc_encounters WHERE user_id = ?").run(userId);
        return { kind: "paid", player: readPlayer(userId), amount };
      } else {
        note = "tribute-refused";
      }
    }

    // The pirate strikes back.
    const taken = combat.pirateStrike(enc.attack, p.shields, rng);
    const hull = p.hull - taken;
    if (hull <= 0) {
      const lostCredits = combat.creditsLostOnDeath(p.credits);
      db.prepare(
        "UPDATE qc_players SET credits = credits - ?, cargo0 = 0, cargo1 = 0, cargo2 = 0, " +
          "hull = max_hull, sector = ?, deaths = deaths + 1 WHERE user_id = ?"
      ).run(lostCredits, QC.start.sector, userId);
      db.prepare("DELETE FROM qc_encounters WHERE user_id = ?").run(userId);
      return { kind: "destroyed", player: readPlayer(userId), dealt, taken, lostCredits };
    }
    db.prepare("UPDATE qc_players SET hull = ? WHERE user_id = ?").run(hull, userId);
    db.prepare("UPDATE qc_encounters SET hull = ?, rounds = rounds + 1 WHERE user_id = ?").run(enc.hull, userId);
    return {
      kind: "continue",
      player: readPlayer(userId),
      encounter: { ...enc, rounds: enc.rounds + 1 },
      dealt,
      taken,
      note,
    };
  })();
}

// ---------------------------------------------------------------- the ports

export interface PortView {
  sectorId: number;
  kind: "space" | "starbase";
  pattern: string;
  /** Current stock, in COMMODITIES order (already brought up to date). */
  stock: [number, number, number];
  capacity: number;
}

interface PortRow {
  pattern: string;
  stock0: number;
  stock1: number;
  stock2: number;
  updated_day: number;
  kind: "space" | "starbase";
}

/** Reads a port, first drifting its stock for any days that have passed.
 *  Must be called inside a transaction when the result will be acted on. */
function readPortFresh(sectorId: number): PortView | null {
  const r = db
    .prepare(
      "SELECT p.pattern, p.stock0, p.stock1, p.stock2, p.updated_day, s.kind " +
        "FROM qc_ports p JOIN qc_sectors s ON s.id = p.sector_id WHERE p.sector_id = ?"
    )
    .get(sectorId) as PortRow | undefined;
  if (!r) return null;

  const capacity = r.kind === "starbase" ? QC.starbaseCapacity : QC.capacity;
  let stock: [number, number, number] = [r.stock0, r.stock1, r.stock2];
  const days = today() - r.updated_day;
  if (days > 0) {
    stock = stock.map((s, i) => market.regenerate(s, market.targetStock(r.pattern[i], capacity), days)) as [
      number,
      number,
      number
    ];
    db.prepare(
      "UPDATE qc_ports SET stock0 = ?, stock1 = ?, stock2 = ?, updated_day = ? WHERE sector_id = ?"
    ).run(stock[0], stock[1], stock[2], today(), sectorId);
  }
  return { sectorId, kind: r.kind, pattern: r.pattern, stock, capacity };
}

export function getPort(sectorId: number): PortView | null {
  ensureUniverse();
  return db.transaction(() => readPortFresh(sectorId))();
}

// ------------------------------------------------------------------- trading

export type TradeResult =
  | { ok: true; total: number; player: Player; port: PortView }
  | { ok: false; reason: string; newTotal?: number };

const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

const validCommodity = (i: number): boolean => Number.isInteger(i) && i >= 0 && i < COMMODITIES.length;

/**
 * Buys `qty` of a commodity from the port in the player's CURRENT sector.
 * `quotedTotal` is the price the player saw and agreed to: if the real price
 * (recomputed here, now) is higher, nothing happens and the new total is
 * reported so the player can decide again; a lower or equal price is honoured.
 */
export function buy(userId: number, commodity: number, qty: number, quotedTotal: number): TradeResult {
  if (!validCommodity(commodity) || !Number.isInteger(qty) || qty < 1) return fail("That is not a valid order.");
  ensureUniverse();
  return db.transaction((): TradeResult => {
    refreshTurns(userId);
    if (isUnderAttack(userId)) return fail(UNDER_ATTACK);
    const p = readPlayer(userId);
    const port = readPortFresh(p.sector);
    if (!port) return fail("There is no port in this sector.");
    if (!market.portSells(port.pattern, commodity)) return fail("This port does not sell that.");
    if (qty > port.stock[commodity]) return fail("The port does not have that much in stock.");
    if (cargoUsed(p) + qty > p.holds) return fail("You do not have enough free cargo space.");

    const total = market.buyCost(priceBase(p.sector, commodity), port.stock[commodity], port.capacity, qty);
    if (total > quotedTotal) {
      return { ok: false, reason: "The price moved while you were deciding.", newTotal: total };
    }
    if (p.credits < total) return fail("You cannot afford that.");

    db.prepare(`UPDATE qc_players SET credits = credits - ?, cargo${commodity} = cargo${commodity} + ? WHERE user_id = ?`).run(
      total,
      qty,
      userId
    );
    db.prepare(`UPDATE qc_ports SET stock${commodity} = stock${commodity} - ? WHERE sector_id = ?`).run(
      qty,
      p.sector
    );
    return { ok: true, total, player: readPlayer(userId), port: readPortFresh(p.sector) as PortView };
  })();
}

/** The mirror of buy(): sells to the port, honouring `quotedTotal` as a
 *  floor - a higher real payout is fine, a lower one is reported instead. */
export function sell(userId: number, commodity: number, qty: number, quotedTotal: number): TradeResult {
  if (!validCommodity(commodity) || !Number.isInteger(qty) || qty < 1) return fail("That is not a valid order.");
  ensureUniverse();
  return db.transaction((): TradeResult => {
    refreshTurns(userId);
    if (isUnderAttack(userId)) return fail(UNDER_ATTACK);
    const p = readPlayer(userId);
    const port = readPortFresh(p.sector);
    if (!port) return fail("There is no port in this sector.");
    if (!market.portBuys(port.pattern, commodity)) return fail("This port does not buy that.");
    if (qty > p.cargo[commodity]) return fail("You are not carrying that much.");
    if (port.stock[commodity] + qty > port.capacity) return fail("The port has no room for that much.");

    const total = market.sellProceeds(priceBase(p.sector, commodity), port.stock[commodity], port.capacity, qty);
    if (total < quotedTotal) {
      return { ok: false, reason: "The price moved while you were deciding.", newTotal: total };
    }

    db.prepare(`UPDATE qc_players SET credits = credits + ?, cargo${commodity} = cargo${commodity} - ? WHERE user_id = ?`).run(
      total,
      qty,
      userId
    );
    db.prepare(`UPDATE qc_ports SET stock${commodity} = stock${commodity} + ? WHERE sector_id = ?`).run(
      qty,
      p.sector
    );
    return { ok: true, total, player: readPlayer(userId), port: readPortFresh(p.sector) as PortView };
  })();
}

// ----------------------------------------------------- starbase: the shipyard

export type UpgradeKind = "holds" | "lasers" | "shields" | "armour";

/** What the next holds block would cost, or null at the maximum. */
export function holdsUpgradeCost(holds: number): number | null {
  if (holds + QC.holds.step > QC.holds.max) return null;
  return QC.holds.costPerTenHolds * (holds / QC.holds.step);
}

/** How many armour upgrades the ship has already had. */
export function armourLevel(p: Player): number {
  return Math.round((p.maxHull - QC.start.hull) / QC.upgrades.armour.step);
}

/** The price of the next upgrade of a kind, or null if it is maxed out. */
export function upgradeCost(p: Player, kind: UpgradeKind): number | null {
  if (kind === "holds") return holdsUpgradeCost(p.holds);
  if (kind === "lasers") return p.lasers >= QC.upgrades.lasers.max ? null : QC.upgrades.lasers.costPer * p.lasers;
  if (kind === "shields") {
    return p.shields >= QC.upgrades.shields.max ? null : QC.upgrades.shields.costPer * (p.shields + 1);
  }
  const level = armourLevel(p);
  return level >= QC.upgrades.armour.max ? null : QC.upgrades.armour.costPer * (level + 1);
}

export type UpgradeResult = { ok: true; cost: number; player: Player } | { ok: false; reason: string };

/** Buys the next upgrade of a kind. Starbase only. */
export function buyUpgrade(userId: number, kind: UpgradeKind): UpgradeResult {
  const data = staticData();
  return db.transaction((): UpgradeResult => {
    refreshTurns(userId);
    if (isUnderAttack(userId)) return { ok: false, reason: UNDER_ATTACK };
    const p = readPlayer(userId);
    if (data.kind.get(p.sector) !== "starbase") return { ok: false, reason: "Upgrades are sold at starbases." };
    const cost = upgradeCost(p, kind);
    if (cost === null) return { ok: false, reason: "That is already at its maximum." };
    if (p.credits < cost) return { ok: false, reason: "You cannot afford that." };

    db.prepare("UPDATE qc_players SET credits = credits - ?, invested = invested + ? WHERE user_id = ?").run(
      cost,
      cost,
      userId
    );
    if (kind === "holds") {
      db.prepare("UPDATE qc_players SET holds = holds + ? WHERE user_id = ?").run(QC.holds.step, userId);
    } else if (kind === "lasers") {
      db.prepare("UPDATE qc_players SET lasers = lasers + 1 WHERE user_id = ?").run(userId);
    } else if (kind === "shields") {
      db.prepare("UPDATE qc_players SET shields = shields + 1 WHERE user_id = ?").run(userId);
    } else {
      const step = QC.upgrades.armour.step;
      db.prepare("UPDATE qc_players SET max_hull = max_hull + ?, hull = hull + ? WHERE user_id = ?").run(
        step,
        step,
        userId
      );
    }
    return { ok: true, cost, player: readPlayer(userId) };
  })();
}

export type RepairResult = { ok: true; points: number; cost: number; player: Player } | { ok: false; reason: string };

/** Repairs up to `requested` hull points at a starbase (8 credits a point),
 *  as many as the player can afford. */
export function repairHull(userId: number, requested: number): RepairResult {
  const data = staticData();
  return db.transaction((): RepairResult => {
    refreshTurns(userId);
    if (isUnderAttack(userId)) return { ok: false, reason: UNDER_ATTACK };
    const p = readPlayer(userId);
    if (data.kind.get(p.sector) !== "starbase") return { ok: false, reason: "Repairs are done at starbases." };
    const missing = p.maxHull - p.hull;
    if (missing < 1) return { ok: false, reason: "Your hull is undamaged." };
    const affordable = Math.floor(p.credits / QC.upgrades.repairPerPoint);
    const points = Math.min(Math.max(0, Math.floor(requested)), missing, affordable);
    if (points < 1) return { ok: false, reason: "You cannot afford any repairs." };
    const cost = points * QC.upgrades.repairPerPoint;
    db.prepare("UPDATE qc_players SET credits = credits - ?, hull = hull + ? WHERE user_id = ?").run(
      cost,
      points,
      userId
    );
    return { ok: true, points, cost, player: readPlayer(userId) };
  })();
}

// ------------------------------------------------------------------ rankings

export interface RankRow {
  handle: string;
  worth: number;
  credits: number;
}

const WORTH_SQL =
  `(p.credits + p.cargo0 * ${COMMODITIES[0].base} + p.cargo1 * ${COMMODITIES[1].base} + ` +
  `p.cargo2 * ${COMMODITIES[2].base} + p.invested / 2)`;

export function rankings(limit: number): RankRow[] {
  return db
    .prepare(
      `SELECT u.handle AS handle, ${WORTH_SQL} AS worth, p.credits AS credits ` +
        "FROM qc_players p JOIN users u ON u.id = p.user_id " +
        "ORDER BY worth DESC, p.user_id ASC LIMIT ?"
    )
    .all(limit) as RankRow[];
}

/** The player's place in the standings (1 = richest). */
export function rankOf(userId: number): number {
  const r = db
    .prepare(
      "SELECT COUNT(*) + 1 AS rank FROM qc_players p WHERE " +
        `${WORTH_SQL} > (SELECT ${WORTH_SQL.replace(/p\./g, "q.")} FROM qc_players q WHERE q.user_id = ?)`
    )
    .get(userId) as { rank: number };
  return r.rank;
}

// ------------------------------------------------ galactic events (Stage 4)

let seedCache: number | null = null;

function galaxySeed(): number {
  ensureUniverse();
  if (seedCache === null) {
    const r = db.prepare("SELECT value FROM qc_meta WHERE key = 'seed'").get() as { value: string };
    seedCache = parseInt(r.value, 10);
  }
  return seedCache;
}

/** The current UTC day number. */
export function currentDay(): number {
  return today();
}

/** The events in force today: computed, never stored (see events.ts). */
export function galacticEvents(): events.GalacticEvent[] {
  return events.activeEvents(galaxySeed(), today());
}

/** The last few events that have already ended, most recent first. */
export function recentGalacticEvents(limit: number): events.GalacticEvent[] {
  return events.recentEvents(galaxySeed(), today(), limit);
}

export function eventsInQuadrant(quadrant: number): events.GalacticEvent[] {
  return galacticEvents().filter((e) => e.quadrant === quadrant);
}

/** The factor events put on a commodity's base price in a sector's quadrant. */
export function priceMultiplier(sector: number, commodity: number): number {
  return events.priceMultiplier(galacticEvents(), quadrantOf(sector), commodity);
}

/** The base price the market maths should use: base x any event factor. */
function priceBase(sector: number, commodity: number): number {
  return COMMODITIES[commodity].base * priceMultiplier(sector, commodity);
}

/** The turns a route will cost (a blockaded quadrant costs more to enter). */
export function routeTurns(from: number, route: number[]): number {
  const active = galacticEvents();
  let total = 0;
  let at = from;
  for (const hop of route) {
    total += events.jumpTurnCost(active, quadrantOf(at), quadrantOf(hop));
    at = hop;
  }
  return total;
}

// ------------------------------------------------------------ seasons (Stage 4)

/** Gives a captain a starting net worth for the season under way, if they do
 *  not have one yet (a new player, or one who joined mid-season). */
function ensureSeasonRow(userId: number): void {
  db.prepare(
    `INSERT OR IGNORE INTO qc_season_scores (season, user_id, start_worth) ` +
      `SELECT ?, p.user_id, ${WORTH_SQL} FROM qc_players p WHERE p.user_id = ?`
  ).run(seasons.seasonOf(today()), userId);
}

/** Closes the season that has just ended: ranks the gains, pays the prizes and
 *  records the winners. Net worth only changes inside store functions, every
 *  one of which calls ensureSeason() first, so the standings read here ARE the
 *  standings at the boundary. */
function closeSeason(season: number): void {
  const rows = db
    .prepare(
      `SELECT s.user_id AS userId, (${WORTH_SQL} - s.start_worth) AS gain ` +
        "FROM qc_season_scores s JOIN qc_players p ON p.user_id = s.user_id WHERE s.season = ?"
    )
    .all(season) as seasons.Score[];
  for (const r of seasons.rankSeason(rows)) {
    db.prepare("UPDATE qc_players SET credits = credits + ? WHERE user_id = ?").run(r.prize, r.userId);
    db.prepare(
      "INSERT OR REPLACE INTO qc_season_results (season, place, user_id, gain, prize, seen) VALUES (?, ?, ?, ?, ?, 0)"
    ).run(season, r.place, r.userId, r.gain, r.prize);
  }
}

/** Brings the season bookkeeping up to date. Cheap when nothing has changed
 *  (one small read). Seasons in which nobody played record no winners. */
function ensureSeason(): void {
  const current = seasons.seasonOf(today());
  const row = db.prepare("SELECT value FROM qc_meta WHERE key = 'season_open'").get() as
    | { value: string }
    | undefined;
  if (row && parseInt(row.value, 10) === current) return;

  if (row) closeSeason(parseInt(row.value, 10));
  // Prizes are paid BEFORE the new starting snapshot, so a prize does not
  // count as a gain in the next season.
  db.prepare(
    `INSERT OR IGNORE INTO qc_season_scores (season, user_id, start_worth) SELECT ?, p.user_id, ${WORTH_SQL} FROM qc_players p`
  ).run(current);
  db.prepare("INSERT OR IGNORE INTO qc_meta (key, value) VALUES ('season_first', ?)").run(String(current));
  db.prepare(
    "INSERT INTO qc_meta (key, value) VALUES ('season_open', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(String(current));
}

/** "Season 3" rather than an absolute count from 1970. */
export function seasonNumber(season: number): number {
  const r = db.prepare("SELECT value FROM qc_meta WHERE key = 'season_first'").get() as { value: string } | undefined;
  return season - (r ? parseInt(r.value, 10) : season) + 1;
}

export interface SeasonInfo {
  /** The absolute season index; show seasonNumber() to players. */
  season: number;
  daysLeft: number;
}

export function seasonInfo(): SeasonInfo {
  return { season: seasons.seasonOf(today()), daysLeft: seasons.daysLeft(today()) };
}

export interface SeasonRow {
  handle: string;
  gain: number;
}

/** This season's best gains so far (positive ones only). */
export function seasonStandings(limit: number): SeasonRow[] {
  return db
    .prepare(
      `SELECT u.handle AS handle, (${WORTH_SQL} - s.start_worth) AS gain ` +
        "FROM qc_players p JOIN users u ON u.id = p.user_id " +
        "JOIN qc_season_scores s ON s.user_id = p.user_id AND s.season = ? " +
        `WHERE (${WORTH_SQL} - s.start_worth) > 0 ORDER BY gain DESC, p.user_id ASC LIMIT ?`
    )
    .all(seasons.seasonOf(today()), limit) as SeasonRow[];
}

export function seasonGainOf(userId: number): number {
  const r = db
    .prepare(
      `SELECT (${WORTH_SQL} - s.start_worth) AS gain FROM qc_players p ` +
        "JOIN qc_season_scores s ON s.user_id = p.user_id AND s.season = ? WHERE p.user_id = ?"
    )
    .get(seasons.seasonOf(today()), userId) as { gain: number } | undefined;
  return r ? r.gain : 0;
}

/** The captain's place in this season's standings, or null with no gain yet. */
export function seasonRankOf(userId: number): number | null {
  const gain = seasonGainOf(userId);
  if (gain <= 0) return null;
  const r = db
    .prepare(
      "SELECT COUNT(*) + 1 AS rank FROM qc_players p " +
        "JOIN qc_season_scores s ON s.user_id = p.user_id AND s.season = ? " +
        `WHERE (${WORTH_SQL} - s.start_worth) > ?`
    )
    .get(seasons.seasonOf(today()), gain) as { rank: number };
  return r.rank;
}

export interface Champion {
  season: number;
  place: number;
  handle: string;
  gain: number;
  prize: number;
}

/** The prize winners of the last `count` seasons that had any. */
export function hallOfChampions(count: number): Champion[] {
  return db
    .prepare(
      "SELECT r.season AS season, r.place AS place, u.handle AS handle, r.gain AS gain, r.prize AS prize " +
        "FROM qc_season_results r JOIN users u ON u.id = r.user_id " +
        "WHERE r.season IN (SELECT DISTINCT season FROM qc_season_results ORDER BY season DESC LIMIT ?) " +
        "ORDER BY r.season DESC, r.place ASC"
    )
    .all(count) as Champion[];
}

export interface SeasonNotice {
  season: number;
  place: number;
  prize: number;
}

/** Prizes this captain has won but not yet been told about (and marks them told). */
export function takeSeasonNotices(userId: number): SeasonNotice[] {
  return db.transaction((): SeasonNotice[] => {
    const rows = db
      .prepare("SELECT season, place, prize FROM qc_season_results WHERE user_id = ? AND seen = 0 ORDER BY season, place")
      .all(userId) as SeasonNotice[];
    if (rows.length > 0) db.prepare("UPDATE qc_season_results SET seen = 1 WHERE user_id = ? AND seen = 0").run(userId);
    return rows;
  })();
}

export interface HunterRow {
  handle: string;
  kills: number;
}

/** The captains who have destroyed the most pirates. */
export function pirateHunters(limit: number): HunterRow[] {
  return db
    .prepare(
      "SELECT u.handle AS handle, p.kills AS kills FROM qc_players p JOIN users u ON u.id = p.user_id " +
        "WHERE p.kills > 0 ORDER BY p.kills DESC, p.user_id ASC LIMIT ?"
    )
    .all(limit) as HunterRow[];
}
