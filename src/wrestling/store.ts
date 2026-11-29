// All American Wrestling - the database layer (design doc WRESTLING_DESIGN.md
// sections 5-7). Owns its own tables (see getDb() in db.ts) and is the only code
// that touches them. Every change runs in one transaction and re-reads what it
// depends on, so two members acting at once cannot corrupt a record or get
// round a safeguard.
//
// THE SAFEGUARDS live here, not in the screens (so no screen can forget them):
//   * you may only fight wrestlers within 2 divisions of yours;
//   * once a day per (challenger, defender) pair;
//   * a wrestler may START 5 bouts and be CHALLENGED 3 times a UTC day;
//   * a defender that loses records NO loss (it can only gain);
//   * a bout is RESERVED when it starts and an abandoned one is settled as a
//     loss for the challenger on their next visit - closing the tab is no escape.

import { getDb } from "../db";
import * as engine from "./engine";
import { BAD_WORD_MESSAGE, containsBadWord } from "../wordFilter";

const db = getDb();

db.exec(`
  CREATE TABLE IF NOT EXISTS wrestlers (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    name TEXT NOT NULL,
    strength INTEGER NOT NULL,
    agility INTEGER NOT NULL,
    skill INTEGER NOT NULL,
    execution INTEGER NOT NULL,
    flexibility INTEGER NOT NULL,
    endurance INTEGER NOT NULL,
    height INTEGER NOT NULL,
    weight INTEGER NOT NULL,
    finisher INTEGER NOT NULL,
    wins INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    division INTEGER NOT NULL DEFAULT 1,
    champion INTEGER NOT NULL DEFAULT 0,
    fights_day INTEGER NOT NULL DEFAULT 0,
    fights_today INTEGER NOT NULL DEFAULT 0,
    challenged_day INTEGER NOT NULL DEFAULT 0,
    challenged_today INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS wrestling_bouts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    day INTEGER NOT NULL,
    attacker_id INTEGER NOT NULL,
    defender_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    started_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_wrestling_bouts_pair ON wrestling_bouts (day, attacker_id, defender_id);
  CREATE TABLE IF NOT EXISTS wrestling_news (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL DEFAULT (datetime('now')),
    text TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS wrestling_fame (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL DEFAULT (datetime('now')),
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL
  );
`);

/** The safeguard numbers (design doc section 6). */
export const RULES = {
  divisionRange: 2,
  startsPerDay: 5,
  challengesPerDay: 3,
  listLength: 20,
  newsKept: 200,
} as const;

const today = (): number => Math.floor(Date.now() / 86400000);

export interface Wrestler {
  userId: number;
  /** The member's handle (the wrestler's "manager"). */
  handle: string;
  name: string;
  strength: number;
  agility: number;
  skill: number;
  execution: number;
  flexibility: number;
  endurance: number;
  height: number;
  weight: number;
  finisher: number;
  wins: number;
  losses: number;
  division: number;
  champion: boolean;
  /** Bouts started today, and challenges received today. */
  fightsToday: number;
  challengedToday: number;
}

interface WrestlerRow {
  user_id: number;
  handle: string;
  name: string;
  strength: number;
  agility: number;
  skill: number;
  execution: number;
  flexibility: number;
  endurance: number;
  height: number;
  weight: number;
  finisher: number;
  wins: number;
  losses: number;
  division: number;
  champion: number;
  fights_day: number;
  fights_today: number;
  challenged_day: number;
  challenged_today: number;
}

const SELECT_WRESTLER =
  "SELECT w.*, u.handle AS handle FROM wrestlers w JOIN users u ON u.id = w.user_id";

function toWrestler(r: WrestlerRow): Wrestler {
  const day = today();
  return {
    userId: r.user_id,
    handle: r.handle,
    name: r.name,
    strength: r.strength,
    agility: r.agility,
    skill: r.skill,
    execution: r.execution,
    flexibility: r.flexibility,
    endurance: r.endurance,
    height: r.height,
    weight: r.weight,
    finisher: r.finisher,
    wins: r.wins,
    losses: r.losses,
    division: r.division,
    champion: r.champion === 1,
    fightsToday: r.fights_day === day ? r.fights_today : 0,
    challengedToday: r.challenged_day === day ? r.challenged_today : 0,
  };
}

export function getWrestler(userId: number): Wrestler | null {
  const r = db.prepare(`${SELECT_WRESTLER} WHERE w.user_id = ?`).get(userId) as WrestlerRow | undefined;
  return r ? toWrestler(r) : null;
}

/** A fighter for the engine. */
export function toFighter(w: Wrestler): engine.Fighter {
  return {
    name: w.name,
    strength: w.strength,
    agility: w.agility,
    skill: w.skill,
    execution: w.execution,
    flexibility: w.flexibility,
    weight: w.weight,
    endurance: w.endurance,
  };
}

function addNews(text: string): void {
  db.prepare("INSERT INTO wrestling_news (text) VALUES (?)").run(text);
  db.prepare("DELETE FROM wrestling_news WHERE id <= (SELECT MAX(id) FROM wrestling_news) - ?").run(RULES.newsKept);
}

// ------------------------------------------------------------------- creating

export type CreateResult = { ok: true; wrestler: Wrestler } | { ok: false; reason: string };

/** Creates a member's wrestler (one per member). `abilities` come from
 *  engine.rollAbilities. */
export function createWrestler(
  userId: number,
  rawName: string,
  abilities: engine.Abilities,
  finisher: number
): CreateResult {
  const name = engine.normalizeName(rawName);
  if (!engine.validWrestlerName(name)) {
    return {
      ok: false,
      reason: "A name is 3-24 characters: letters, digits, spaces and . ' - ! only.",
    };
  }
  // The name is shown to every member (listings, news, the Hall of Fame), so the
  // word filter applies here as well as on the screen: this is the check that
  // cannot be bypassed.
  if (containsBadWord(name)) return { ok: false, reason: BAD_WORD_MESSAGE };
  if (!Number.isInteger(finisher) || finisher < 1 || finisher > 6) return { ok: false, reason: "Choose a finishing move." };

  return db.transaction((): CreateResult => {
    if (getWrestler(userId)) return { ok: false, reason: "You already have a wrestler." };
    db.prepare(
      "INSERT INTO wrestlers (user_id, name, strength, agility, skill, execution, flexibility, endurance, height, weight, finisher) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(
      userId,
      name,
      abilities.strength,
      abilities.agility,
      abilities.skill,
      abilities.execution,
      abilities.flexibility,
      abilities.endurance,
      abilities.height,
      abilities.weight,
      finisher
    );
    addNews(`NEW WRESTLER ON THE BLOCK! ${name.toUpperCase()}`);
    return { ok: true, wrestler: getWrestler(userId) as Wrestler };
  })();
}

// ------------------------------------------------------------------ opponents

/** The wrestlers this member may challenge right now: within the division
 *  range, not already fought today, not yet challenged the maximum number of
 *  times today. Strongest first. */
export function eligibleOpponents(userId: number): Wrestler[] {
  const me = getWrestler(userId);
  if (!me) return [];
  const day = today();
  const rows = db
    .prepare(
      `${SELECT_WRESTLER} WHERE w.user_id <> ? AND ABS(w.division - ?) <= ? ` +
        "AND NOT EXISTS (SELECT 1 FROM wrestling_bouts b WHERE b.day = ? AND b.attacker_id = ? AND b.defender_id = w.user_id) " +
        "AND (CASE WHEN w.challenged_day = ? THEN w.challenged_today ELSE 0 END) < ? " +
        "ORDER BY w.division DESC, (w.wins - w.losses) DESC, w.user_id ASC LIMIT ?"
    )
    .all(userId, me.division, RULES.divisionRange, day, userId, day, RULES.challengesPerDay, RULES.listLength) as WrestlerRow[];
  return rows.map(toWrestler);
}

/** Everyone, strongest first (for the listings screen). */
export function listWrestlers(limit: number): Wrestler[] {
  const rows = db
    .prepare(`${SELECT_WRESTLER} ORDER BY w.division DESC, (w.wins - w.losses) DESC, w.user_id ASC LIMIT ?`)
    .all(limit) as WrestlerRow[];
  return rows.map(toWrestler);
}

// ---------------------------------------------------------------------- bouts

export type StartResult =
  | { ok: true; boutId: number; attacker: Wrestler; defender: Wrestler }
  | { ok: false; reason: string };

/** Marks any bout this member left unfinished as abandoned: a LOSS for the
 *  challenger (the defender gets nothing). Returns how many were settled. */
export function settleAbandoned(userId: number): number {
  return db.transaction((): number => {
    const open = db
      .prepare("SELECT id FROM wrestling_bouts WHERE attacker_id = ? AND status = 'open'")
      .all(userId) as Array<{ id: number }>;
    for (const b of open) {
      db.prepare("UPDATE wrestling_bouts SET status = 'abandoned' WHERE id = ?").run(b.id);
      db.prepare("UPDATE wrestlers SET losses = losses + 1 WHERE user_id = ?").run(userId);
    }
    return open.length;
  })();
}

/**
 * Reserves a bout: checks every safeguard, counts it against both wrestlers'
 * daily limits and records it as open - all in one transaction. The bout is
 * then played, and finishBout() settles it.
 */
export function startBout(attackerId: number, defenderId: number): StartResult {
  return db.transaction((): StartResult => {
    // An earlier unfinished bout is settled first (and costs a loss).
    settleAbandoned(attackerId);

    const attacker = getWrestler(attackerId);
    const defender = getWrestler(defenderId);
    if (!attacker) return { ok: false, reason: "You have no wrestler yet." };
    if (!defender || attackerId === defenderId) return { ok: false, reason: "There is no such opponent." };

    const day = today();
    if (attacker.fightsToday >= RULES.startsPerDay) {
      return { ok: false, reason: `MAX FIGHTS TODAY! (${RULES.startsPerDay})` };
    }
    if (Math.abs(attacker.division - defender.division) > RULES.divisionRange) {
      return { ok: false, reason: `You may only fight wrestlers within ${RULES.divisionRange} divisions of yours.` };
    }
    if (defender.challengedToday >= RULES.challengesPerDay) {
      return { ok: false, reason: "That wrestler has been challenged enough for one day." };
    }
    const already = db
      .prepare("SELECT 1 FROM wrestling_bouts WHERE day = ? AND attacker_id = ? AND defender_id = ?")
      .get(day, attackerId, defenderId);
    if (already) return { ok: false, reason: "YOU ALREADY WRESTLED HIM TODAY!" };

    const info = db
      .prepare("INSERT INTO wrestling_bouts (day, attacker_id, defender_id) VALUES (?, ?, ?)")
      .run(day, attackerId, defenderId);
    db.prepare(
      "UPDATE wrestlers SET fights_today = CASE WHEN fights_day = ? THEN fights_today + 1 ELSE 1 END, fights_day = ? WHERE user_id = ?"
    ).run(day, day, attackerId);
    db.prepare(
      "UPDATE wrestlers SET challenged_today = CASE WHEN challenged_day = ? THEN challenged_today + 1 ELSE 1 END, challenged_day = ? WHERE user_id = ?"
    ).run(day, day, defenderId);

    return {
      ok: true,
      boutId: Number(info.lastInsertRowid),
      attacker: getWrestler(attackerId) as Wrestler,
      defender: getWrestler(defenderId) as Wrestler,
    };
  })();
}

export interface BoutResult {
  attacker: Wrestler;
  defender: Wrestler;
  attackerWon: boolean;
  /** The divisions the challenger climbed to (empty if none). */
  attackerPromotions: number[];
  attackerChampion: boolean;
  /** The defender's promotions or title, if it won. */
  defenderPromotions: number[];
  defenderChampion: boolean;
}

/** Applies any promotion, and the championship, to a wrestler that has just
 *  gained a win. Returns the new divisions and whether it just became champion. */
function applyProgress(userId: number): { promotions: number[]; champion: boolean } {
  const w = getWrestler(userId) as Wrestler;
  const result = engine.promote(w.wins, w.losses, w.division);
  const promotions: number[] = [];
  if (result.promotions > 0) {
    db.prepare(
      "UPDATE wrestlers SET division = ?, strength = strength + ?, agility = agility + ?, skill = skill + ?, " +
        "execution = execution + ?, flexibility = flexibility + ?, endurance = endurance + ? WHERE user_id = ?"
    ).run(
      result.division,
      result.promotions,
      result.promotions,
      result.promotions,
      result.promotions,
      result.promotions,
      5 * result.promotions,
      userId
    );
    for (let d = w.division + 1; d <= result.division; d++) {
      promotions.push(d);
      addNews(`${w.name.toUpperCase()} ADVANCES TO DIVISION ${d}!`);
    }
  }
  let champion = false;
  if (!w.champion && engine.isChampion(result.division, w.wins, w.losses)) {
    db.prepare("UPDATE wrestlers SET champion = 1 WHERE user_id = ?").run(userId);
    db.prepare("INSERT INTO wrestling_fame (user_id, name) VALUES (?, ?)").run(userId, w.name);
    addNews(`${w.name.toUpperCase()} IS THE NEW AAWF CHAMPION!`);
    champion = true;
  }
  return { promotions, champion };
}

export type FinishResult = { ok: true; result: BoutResult } | { ok: false; reason: string };

/** Settles a bout the challenger has played to its end. */
export function finishBout(boutId: number, attackerId: number, attackerWon: boolean): FinishResult {
  return db.transaction((): FinishResult => {
    const bout = db
      .prepare("SELECT id, defender_id FROM wrestling_bouts WHERE id = ? AND attacker_id = ? AND status = 'open'")
      .get(boutId, attackerId) as { id: number; defender_id: number } | undefined;
    if (!bout) return { ok: false, reason: "That bout is not open." };
    const defenderId = bout.defender_id;

    db.prepare("UPDATE wrestling_bouts SET status = ? WHERE id = ?").run(attackerWon ? "won" : "lost", boutId);

    const before = {
      attacker: getWrestler(attackerId) as Wrestler,
      defender: getWrestler(defenderId) as Wrestler,
    };
    let attackerProgress = { promotions: [] as number[], champion: false };
    let defenderProgress = { promotions: [] as number[], champion: false };

    if (attackerWon) {
      // A defender that loses records no loss (safeguard).
      db.prepare("UPDATE wrestlers SET wins = wins + 1 WHERE user_id = ?").run(attackerId);
      addNews(`${before.attacker.name.toUpperCase()} BASHES ${before.defender.name.toUpperCase()}!`);
      attackerProgress = applyProgress(attackerId);
    } else {
      db.prepare("UPDATE wrestlers SET losses = losses + 1 WHERE user_id = ?").run(attackerId);
      db.prepare("UPDATE wrestlers SET wins = wins + 1 WHERE user_id = ?").run(defenderId);
      addNews(`${before.defender.name.toUpperCase()} BASHES ${before.attacker.name.toUpperCase()}!`);
      defenderProgress = applyProgress(defenderId);
    }

    return {
      ok: true,
      result: {
        attacker: getWrestler(attackerId) as Wrestler,
        defender: getWrestler(defenderId) as Wrestler,
        attackerWon,
        attackerPromotions: attackerProgress.promotions,
        attackerChampion: attackerProgress.champion,
        defenderPromotions: defenderProgress.promotions,
        defenderChampion: defenderProgress.champion,
      },
    };
  })();
}

// ----------------------------------------------------------------------- news

export interface NewsLine {
  at: string;
  text: string;
}

export function recentNews(limit: number): NewsLine[] {
  return db.prepare("SELECT at, text FROM wrestling_news ORDER BY id DESC LIMIT ?").all(limit) as NewsLine[];
}

export interface Champion {
  at: string;
  name: string;
  handle: string;
}

export function hallOfFame(limit: number): Champion[] {
  return db
    .prepare(
      "SELECT f.at AS at, f.name AS name, u.handle AS handle FROM wrestling_fame f JOIN users u ON u.id = f.user_id " +
        "ORDER BY f.id DESC LIMIT ?"
    )
    .all(limit) as Champion[];
}
