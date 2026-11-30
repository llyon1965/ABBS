// Emberhold - the database layer. Takes the database as a PARAMETER (like dataRetention.ts), so the same code runs
// against the real database and against a throwaway in-memory one in `npm run check-all`. It is the ONLY code that
// touches the ember_* tables. Every change is one transaction that re-reads the hero first, so nothing the screen
// "remembers" can be used to cheat, and closing the browser in the middle of a fight does not escape it: the fight
// is saved after every round and resumed next time.
//
// Time is lazy (no background jobs): the daily reset (UTC date) and the revive-after-three-hours are applied the
// moment a hero is next loaded.

import type Database from "better-sqlite3";
import { Calling, CALLINGS, MAX_LEVEL } from "./data";
import { applyEvent, BUILT_IN_EVENTS, EVENT_CHANCE, EmberBuilding, EmberEvent, eventSuits, pickEvent } from "./events";
import {
  Action, ARMOUR_PRICE, Fight, Foe, Hero, Rng, WEAPON_PRICE, applyDeath, canChallenge, dailyReset, foeReward, healCost, heroMaxHp,
  isDead, levelUp, masterFor, newHero, pickMonster, playRound, pvpRefusal, resolvePvp, reviveIfDue, slayReset, startFight,
} from "./rules";

export const NEWS_DAYS = 14;
const DAY_MS = 24 * 3600 * 1000;

export const utcDay = (now: number): string => new Date(now).toISOString().slice(0, 10);

export type Fail = { ok: false; reason: string };
export type Ok<T = object> = { ok: true } & T;

export type ThornwoodResult =
  | Ok<{ kind: "fight"; foe: Foe }>
  | Ok<{ kind: "event"; lines: string[] }>
  | Fail;
export interface HeroListing { userId: number; handle: string; level: number; calling: Calling; slays: number; dead: boolean; xp: number; }
export interface PvpOutcome { winner: "attacker" | "defender"; xp: number; gold: number; defenderHandle: string; attackerDied: boolean; }
export interface SlayerListing { handle: string; slayNo: number; days: number; at: number; }
export interface RoundOutcome { lines: string[]; over: Fight["over"]; xp: number; gold: number; fight: Fight; leveledTo: number | null; slain: { days: number; slays: number } | null; }

interface Row {
  user_id: number; calling: string; level: number; xp: number; hp: number; weapon: number; armour: number; gold: number;
  bank: number; slays: number; fights_left: number; pvp_left: number; day: string; dead_until: number | null;
  fight: string | null; events_used: string; created_at: number; run_started: number | null;
}

const isFoe = (f: unknown): f is Foe => {
  const o = f as Foe;
  return !!o && typeof o.name === "string" && [o.tier, o.hp, o.atk, o.def, o.xp, o.gold].every((n) => Number.isInteger(n));
};
/** A saved fight is trusted only if every number in it is a whole number in a sane range. */
function parseFight(text: string | null): Fight | null {
  if (!text) return null;
  try {
    const f = JSON.parse(text) as Fight;
    if (!isFoe(f.foe) || ![f.foeHp, f.heroHp, f.round].every((n) => Number.isInteger(n) && n >= 0 && n < 100000)) return null;
    return { foe: f.foe, foeHp: f.foeHp, heroHp: f.heroHp, specialUsed: !!f.specialUsed, dodging: !!f.dodging, doubleNext: !!f.doubleNext, round: f.round, master: !!f.master, over: null };
  } catch { return null; }
}

export function createStore(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ember_heroes (
      user_id INTEGER PRIMARY KEY,
      calling TEXT NOT NULL,
      level INTEGER NOT NULL,
      xp INTEGER NOT NULL,
      hp INTEGER NOT NULL,
      weapon INTEGER NOT NULL,
      armour INTEGER NOT NULL,
      gold INTEGER NOT NULL,
      bank INTEGER NOT NULL,
      slays INTEGER NOT NULL DEFAULT 0,
      fights_left INTEGER NOT NULL,
      pvp_left INTEGER NOT NULL,
      day TEXT NOT NULL,
      dead_until INTEGER,
      fight TEXT,
      events_used TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      last_played_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS ember_attacks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      attacker_id INTEGER NOT NULL,
      defender_id INTEGER NOT NULL,
      day TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ember_attacks_def ON ember_attacks (defender_id, day);
    CREATE TABLE IF NOT EXISTS ember_notices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      at INTEGER NOT NULL,
      text TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ember_slayings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      slay_no INTEGER NOT NULL,
      days INTEGER NOT NULL,
      at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ember_news (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      text TEXT NOT NULL
    );
  `);

  // Added after the first version of the table (safe to run again).
  if (!(db.prepare("PRAGMA table_info(ember_heroes)").all() as Array<{ name: string }>).some((c) => c.name === "run_started")) {
    db.exec("ALTER TABLE ember_heroes ADD COLUMN run_started INTEGER");
  }

  const tx = <T>(fn: () => T): T => db.transaction(fn)();
  const rowOf = (userId: number) => db.prepare("SELECT * FROM ember_heroes WHERE user_id = ?").get(userId) as Row | undefined;
  const toHero = (r: Row): Hero => ({
    level: r.level, xp: r.xp, hp: r.hp, calling: r.calling as Calling, weapon: r.weapon, armour: r.armour, gold: r.gold, bank: r.bank,
    slays: r.slays, fightsLeft: r.fights_left, pvpLeft: r.pvp_left, day: r.day, deadUntil: r.dead_until,
  });
  const save = (userId: number, h: Hero, now: number, fight: Fight | null | undefined, eventsUsed?: string[]): void => {
    db.prepare(
      "UPDATE ember_heroes SET calling=?, level=?, xp=?, hp=?, weapon=?, armour=?, gold=?, bank=?, slays=?, fights_left=?, pvp_left=?, day=?, " +
        "dead_until=?, last_played_at=?" +
        (fight === undefined ? "" : ", fight=?") + (eventsUsed === undefined ? "" : ", events_used=?") + " WHERE user_id=?"
    ).run(
      ...([h.calling, h.level, h.xp, h.hp, h.weapon, h.armour, h.gold, h.bank, h.slays, h.fightsLeft, h.pvpLeft, h.day, h.deadUntil, now] as Array<string | number | null>),
      ...(fight === undefined ? [] : [fight === null ? null : JSON.stringify(fight)]),
      ...(eventsUsed === undefined ? [] : [JSON.stringify(eventsUsed)]),
      userId
    );
  };
  const handleOf = (userId: number): string => {
    const r = db.prepare("SELECT handle FROM users WHERE id = ?").get(userId) as { handle: string } | undefined;
    return r ? r.handle : "A hero";
  };

  /** Loads a hero with the daily reset and the revive applied (and saved), or null if there is none. */
  function load(userId: number, now: number): { hero: Hero; row: Row } | null {
    const row = rowOf(userId);
    if (!row) return null;
    const hero = toHero(row);
    const today = utcDay(now);
    let changed = false;
    let eventsUsed: string[] | undefined;
    if (dailyReset(hero, today)) { changed = true; eventsUsed = []; }
    if (reviveIfDue(hero, now)) changed = true;
    if (changed) save(userId, hero, now, undefined, eventsUsed);
    return { hero, row: changed ? (rowOf(userId) as Row) : row };
  }

  const fail = (reason: string): Fail => ({ ok: false, reason });
  /** Runs `fn` on a loaded hero that is not in the middle of a fight. */
  function withHero<T>(userId: number, now: number, fn: (h: Hero) => T | Fail, allowFight = false): T | Fail {
    return tx(() => {
      const l = load(userId, now);
      if (!l) return fail("You have no hero yet.");
      if (!allowFight && parseFight(l.row.fight)) return fail("You are in the middle of a fight!");
      return fn(l.hero);
    });
  }

  const addNews = (text: string, now = Date.now()): void => {
    const clean = text.replace(/[^\x20-\x7e]/g, "").slice(0, 120);
    if (!clean) return;
    db.prepare("INSERT INTO ember_news (at, text) VALUES (?, ?)").run(now, clean);
    db.prepare("DELETE FROM ember_news WHERE at < ?").run(now - NEWS_DAYS * DAY_MS);
  };

  return {
    /** The hero (reset for the day and revived if due), or null. */
    getHero(userId: number, now = Date.now()): Hero | null {
      return tx(() => load(userId, now)?.hero ?? null);
    },

    createHero(userId: number, calling: Calling, now = Date.now()): Ok<{ hero: Hero }> | Fail {
      if (!Object.prototype.hasOwnProperty.call(CALLINGS, calling)) return fail("That is not a calling.");
      return tx(() => {
        if (rowOf(userId)) return fail("You already have a hero.");
        const h = newHero(calling, utcDay(now));
        db.prepare(
          "INSERT INTO ember_heroes (user_id, calling, level, xp, hp, weapon, armour, gold, bank, slays, fights_left, pvp_left, day, dead_until, created_at, last_played_at, run_started) " +
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
        ).run(userId, h.calling, h.level, h.xp, h.hp, h.weapon, h.armour, h.gold, h.bank, h.slays, h.fightsLeft, h.pvpLeft, h.day, null, now, now, now);
        return { ok: true, hero: h };
      });
    },

    /** Moves gold between the purse and the bank. `amount` must be a whole number of at least 1. */
    bank(userId: number, dir: "deposit" | "withdraw", amount: number, now = Date.now()): Ok<{ hero: Hero }> | Fail {
      if (!Number.isInteger(amount) || amount < 1) return fail("Enter a whole number of gold.");
      return withHero(userId, now, (h) => {
        if (dir === "deposit") {
          if (amount > h.gold) return fail("You are not carrying that much.");
          h.gold -= amount; h.bank += amount;
        } else {
          if (amount > h.bank) return fail("You have not got that much in the bank.");
          h.bank -= amount; h.gold += amount;
        }
        save(userId, h, now, undefined);
        return { ok: true as const, hero: h };
      }, true);
    },

    /** Buys a weapon or armour of `tier` (1..12) with carried gold; half the price of what you now wear is allowed back. */
    buy(userId: number, what: "weapon" | "armour", tier: number, now = Date.now()): Ok<{ hero: Hero; paid: number }> | Fail {
      if (!Number.isInteger(tier) || tier < 1 || tier > MAX_LEVEL) return fail("There is no such thing for sale.");
      return withHero(userId, now, (h) => {
        const prices = what === "weapon" ? WEAPON_PRICE : ARMOUR_PRICE;
        const cur = what === "weapon" ? h.weapon : h.armour;
        if (tier <= cur) return fail("You already have something as good.");
        const cost = prices[tier] - Math.floor(prices[cur] / 2);
        if (h.gold < cost) return fail("You cannot afford that.");
        h.gold -= cost;
        if (what === "weapon") h.weapon = tier; else h.armour = tier;
        save(userId, h, now, undefined);
        return { ok: true as const, hero: h, paid: cost };
      });
    },

    /** The healer restores up to `points` hit points for carried gold. Not for the dead. */
    heal(userId: number, points: number, now = Date.now()): Ok<{ hero: Hero; healed: number; paid: number }> | Fail {
      if (!Number.isInteger(points) || points < 1) return fail("Enter a whole number of hit points.");
      return withHero(userId, now, (h) => {
        if (isDead(h, now)) return fail("The healer cannot help the dead.");
        const missing = heroMaxHp(h.level, h.slays) - h.hp;
        if (missing <= 0) return fail("You are not hurt.");
        let n = Math.min(points, missing);
        while (n > 0 && healCost(h.level, n) > h.gold) n--;
        if (n <= 0) return fail("You cannot afford even a little healing.");
        const paid = healCost(h.level, n);
        h.gold -= paid; h.hp += n;
        save(userId, h, now, undefined);
        return { ok: true as const, hero: h, healed: n, paid };
      });
    },

    currentFight(userId: number): Fight | null {
      const r = rowOf(userId);
      return r ? parseFight(r.fight) : null;
    },

    /** Spends one woodland fight: usually a monster appears (the fight is saved), sometimes an event happens. */
    thornwood(userId: number, rng: Rng, now = Date.now(), events: EmberEvent[] = BUILT_IN_EVENTS): ThornwoodResult {
      return withHero(userId, now, (h): ThornwoodResult => {
        if (isDead(h, now)) return fail("You are dead. You must wait to be revived.");
        if (h.fightsLeft <= 0) return fail("You have no fights left today. Come back tomorrow.");
        if (h.hp < 1) return fail("You are too weak to go into the Thornwood. Visit the healer.");
        h.fightsLeft--;
        if (rng() < EVENT_CHANCE) {
          const used = new Set<string>(JSON.parse((rowOf(userId) as Row).events_used) as string[]);
          const e = pickEvent(events, h, used, rng);
          if (e) {
            const lines = applyEvent(h, e);
            if (e.oncePerDay) used.add(e.id);
            save(userId, h, now, null, [...used]);
            return { ok: true, kind: "event", lines };
          }
        }
        const foe = pickMonster(h.level, rng);
        save(userId, h, now, startFight(h, foe));
        return { ok: true, kind: "fight", foe };
      }) as ThornwoodResult;
    },

    /** Challenges the master of the hero's level (when the experience is enough). Costs no woodland fight. */
    challenge(userId: number, now = Date.now()): Ok<{ foe: Foe }> | Fail {
      return withHero(userId, now, (h): Ok<{ foe: Foe }> | Fail => {
        if (isDead(h, now)) return fail("You are dead. You must wait to be revived.");
        if (!canChallenge(h)) return fail(h.level >= MAX_LEVEL ? "You are not yet ready to face the Cinder Wyrm." : "You are not yet ready to face the master.");
        if (h.hp < 1) return fail("You are too weak. Visit the healer first.");
        const foe = masterFor(h.level);
        save(userId, h, now, { ...startFight(h, foe), master: true });
        return { ok: true, foe };
      }) as Ok<{ foe: Foe }> | Fail;
    },

    /** Uses a module building (once a day each): applies the chosen choice's effects. Costs no woodland fight. */
    visitBuilding(userId: number, building: EmberBuilding, choice: number, now = Date.now()): Ok<{ lines: string[]; hero: Hero }> | Fail {
      const c = building.choices[choice];
      if (!c) return fail("There is no such choice.");
      return withHero(userId, now, (h): Ok<{ lines: string[]; hero: Hero }> | Fail => {
        if (isDead(h, now)) return fail("You are dead. You must wait to be revived.");
        if (!eventSuits({ minLevel: building.minLevel, maxLevel: building.maxLevel, calling: building.calling } as EmberEvent, h)) return fail("There is nothing for you there.");
        const used = new Set<string>(JSON.parse((rowOf(userId) as Row).events_used) as string[]);
        const mark = `b:${building.id}`;
        if (used.has(mark)) return fail("You have already been here today. Come back tomorrow.");
        used.add(mark);
        const lines = applyEvent(h, { id: building.id, text: c.text, minLevel: 1, maxLevel: MAX_LEVEL, oncePerDay: true, effects: c.effects });
        save(userId, h, now, undefined, [...used]);
        return { ok: true, lines, hero: h };
      }) as Ok<{ lines: string[]; hero: Hero }> | Fail;
    },

    /** Plays one round of the saved fight. A win pays experience and gold; a loss is death (news line). */
    fightRound(userId: number, action: Action, rng: Rng, now = Date.now()): Ok<RoundOutcome> | Fail {
      return withHero(userId, now, (h) => {
        const row = rowOf(userId) as Row;
        const fight = parseFight(row.fight);
        if (!fight) return fail("You are not in a fight.");
        if (fight.master && action === "run") return fail("There is no running from a master. Fight!");
        const res = playRound(h, fight, action, rng);
        h.hp = fight.heroHp;
        let xp = 0, gold = 0;
        let leveledTo: number | null = null;
        let slain: { days: number; slays: number } | null = null;
        if (fight.over === "won" && fight.master && h.level >= MAX_LEVEL) {
          const started = row.run_started ?? row.created_at;
          const days = Math.max(1, Math.ceil((now - started) / DAY_MS));
          slayReset(h);
          slain = { days, slays: h.slays };
          db.prepare("UPDATE ember_heroes SET run_started = ? WHERE user_id = ?").run(now, userId);
          db.prepare("INSERT INTO ember_slayings (user_id, slay_no, days, at) VALUES (?, ?, ?, ?)").run(userId, h.slays, days, now);
          addNews(`${handleOf(userId)} has slain ${fight.foe.name}, after ${days} day${days === 1 ? "" : "s"}!`, now);
        } else if (fight.over === "won" && fight.master) {
          levelUp(h);
          leveledTo = h.level;
          addNews(`${handleOf(userId)} defeated ${fight.foe.name} and reached level ${h.level}.`, now);
        } else if (fight.over === "lost" && fight.master) {
          h.hp = 1; // beaten, not killed: the master spares you
        } else if (fight.over === "won") {
          const r = foeReward(fight.foe, rng);
          xp = r.xp; gold = r.gold; h.xp += xp; h.gold += gold;
        } else if (fight.over === "lost") {
          applyDeath(h, now);
          addNews(`${handleOf(userId)} was slain by a ${fight.foe.name} in the Thornwood.`, now);
        }
        save(userId, h, now, fight.over ? null : fight);
        return { ok: true as const, lines: res.lines, over: fight.over, xp, gold, fight, leveledTo, slain };
      }, true) as Ok<RoundOutcome> | Fail;
    },

    addNews,

    /** Every hero, strongest first (not reset for the day: for listing only). */
    heroList(limit = 50): HeroListing[] {
      const rows = db.prepare(
        "SELECT h.user_id, u.handle, h.level, h.calling, h.slays, h.dead_until, h.xp FROM ember_heroes h JOIN users u ON u.id = h.user_id " +
          "WHERE u.handle NOT LIKE 'deleted\\_%' ESCAPE '\\' ORDER BY h.level DESC, h.xp DESC, h.user_id LIMIT ?"
      ).all(limit) as Array<{ user_id: number; handle: string; level: number; calling: string; slays: number; dead_until: number | null; xp: number }>;
      const now = Date.now();
      return rows.map((r) => ({
        userId: r.user_id, handle: r.handle, level: r.level, calling: r.calling as Calling, slays: r.slays, xp: r.xp,
        dead: r.dead_until !== null && now < r.dead_until,
      }));
    },

    /** An ambush on a sleeping hero. `defenderOnline` is told by the caller (it knows who is logged in). */
    attack(attackerId: number, defenderId: number, defenderOnline: boolean, rng: Rng, now = Date.now()): Ok<PvpOutcome> | Fail {
      return tx((): Ok<PvpOutcome> | Fail => {
        if (attackerId === defenderId) return fail("You cannot attack yourself.");
        const la = load(attackerId, now);
        if (!la) return fail("You have no hero yet.");
        const ld = load(defenderId, now);
        if (!ld) return fail("There is no such hero.");
        if (parseFight(la.row.fight)) return fail("You are in the middle of a fight!");
        const day = utcDay(now);
        const used = (db.prepare("SELECT COUNT(*) AS n FROM ember_attacks WHERE defender_id = ? AND day = ?").get(defenderId, day) as { n: number }).n;
        const refusal = pvpRefusal(la.hero, ld.hero, { defenderOnline, attacksOnDefenderToday: used, now });
        if (refusal) return fail(refusal);
        const a = la.hero, d = ld.hero;
        const res = resolvePvp(a, d, rng, now);
        db.prepare("INSERT INTO ember_attacks (attacker_id, defender_id, day) VALUES (?, ?, ?)").run(attackerId, defenderId, day);
        save(attackerId, a, now, undefined);
        save(defenderId, d, now, null); // a sleeper's half-finished fight is over
        const an = handleOf(attackerId), dn = handleOf(defenderId);
        const note = (text: string) => {
          db.prepare("INSERT INTO ember_notices (user_id, at, text) VALUES (?, ?, ?)").run(defenderId, now, text);
          db.prepare("DELETE FROM ember_notices WHERE user_id = ? AND id NOT IN (SELECT id FROM ember_notices WHERE user_id = ? ORDER BY id DESC LIMIT 20)").run(defenderId, defenderId);
        };
        if (res.winner === "attacker") {
          addNews(`${an} ambushed ${dn} in their sleep${res.gold > 0 ? ` and took ${res.gold} gold` : ""}.`, now);
          note(`${an} ambushed you while you slept${res.gold > 0 ? ` and stole ${res.gold} gold` : ""}.`);
        } else {
          addNews(`${an} was slain trying to ambush ${dn}.`, now);
          note(`${an} tried to ambush you while you slept, but you beat them off${res.gold > 0 ? ` and took ${res.gold} gold` : ""}.`);
        }
        return { ok: true, winner: res.winner, xp: res.xp, gold: res.gold, defenderHandle: dn, attackerDied: res.winner === "defender" };
      });
    },

    /** The Wyrm-slayings, quickest first. */
    slayers(limit = 15): SlayerListing[] {
      return (db.prepare(
        "SELECT u.handle, s.slay_no AS slayNo, s.days, s.at FROM ember_slayings s JOIN users u ON u.id = s.user_id " +
          "WHERE u.handle NOT LIKE 'deleted\\_%' ESCAPE '\\' ORDER BY s.days ASC, s.at ASC LIMIT ?"
      ).all(limit) as SlayerListing[]);
    },

    /** What happened to a hero while away (returned once, then forgotten). */
    takeNotices(userId: number): string[] {
      return tx(() => {
        const rows = db.prepare("SELECT id, text FROM ember_notices WHERE user_id = ? ORDER BY id").all(userId) as Array<{ id: number; text: string }>;
        db.prepare("DELETE FROM ember_notices WHERE user_id = ?").run(userId);
        return rows.map((r) => r.text);
      });
    },

    recentNews(limit = 10, now = Date.now()): Array<{ at: number; text: string }> {
      return db.prepare("SELECT at, text FROM ember_news WHERE at >= ? ORDER BY id DESC LIMIT ?").all(now - NEWS_DAYS * DAY_MS, limit) as Array<{ at: number; text: string }>;
    },
  };
}

export type EmberStore = ReturnType<typeof createStore>;
