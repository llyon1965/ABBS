// Emberhold rules: PURE (no I/O, no clock, no database). Every random choice takes an Rng, so the
// self-check (`npm run check-all`) can replay fights exactly and run balance simulations.

import {
  ARMOURS, CALLINGS, Calling, FIGHTS_PER_DAY, MASTERS, MAX_LEVEL, MAX_SLAY_BONUS, MONSTERS, PVP_ATTACKS_PER_VICTIM_PER_DAY,
  PVP_MAX_LEVEL_GAP, PVP_PER_DAY, PVP_PROTECT_BELOW, REVIVE_HOURS, WEAPONS, XP_TO_CHALLENGE,
} from "./data";

// ---------------------------------------------------------------- randomness

export type Rng = () => number; // uniform in [0, 1)

/** A small seeded generator (mulberry32), so tests and simulations are repeatable. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- numbers

/** Attack bonus and price of each weapon, defence bonus and price of each armour (index 0 = nothing). */
export const WEAPON_ATK = [0, 3, 6, 10, 14, 19, 25, 32, 40, 49, 59, 70, 82];
export const ARMOUR_DEF = [0, 2, 3, 5, 8, 11, 15, 20, 26, 33, 41, 50, 60];
export const WEAPON_PRICE = WEAPON_ATK.map((_, i) => (i === 0 ? 0 : Math.round(55 * Math.pow(i, 2.5))));
export const ARMOUR_PRICE = ARMOUR_DEF.map((_, i) => (i === 0 ? 0 : Math.round(50 * Math.pow(i, 2.5))));

export interface Hero {
  level: number; // 1..12
  xp: number;
  hp: number;
  calling: Calling;
  weapon: number; // 0..12
  armour: number; // 0..12
  gold: number; // carried (can be lost)
  bank: number; // safe
  slays: number;
  fightsLeft: number;
  pvpLeft: number;
  day: string; // UTC date (YYYY-MM-DD) of the last daily reset
  deadUntil: number | null; // epoch ms while dead
}

const slayBonus = (h: Pick<Hero, "slays">) => Math.min(h.slays, MAX_SLAY_BONUS);
export const heroMaxHp = (level: number, slays = 0) => 40 + 12 * (level - 1) + 10 * Math.min(slays, MAX_SLAY_BONUS);
export const heroAttack = (h: Hero) => 4 + 2 * h.level + WEAPON_ATK[h.weapon] + 2 * slayBonus(h);
export const heroDefence = (h: Hero) => 2 + h.level + ARMOUR_DEF[h.armour] + slayBonus(h);

export interface Foe { name: string; tier: number; hp: number; atk: number; def: number; xp: number; gold: number; }

/** Stats of a monster of a tier (1..12). */
export function foeStats(tier: number): Omit<Foe, "name" | "tier"> {
  const t = tier;
  return {
    hp: Math.round(12 + 9 * t + 0.8 * t * t),
    atk: Math.round(3 + 2.2 * t + 0.1 * t * t),
    def: Math.round(1 + 1.3 * t),
    xp: Math.round(10 + 5.2 * Math.pow(t, 1.45)),
    gold: Math.round(14 * Math.pow(t, 1.6)),
  };
}

/** A random monster for a hero of `level`: mostly the same tier, sometimes one below or above. */
export function pickMonster(level: number, rng: Rng): Foe {
  const r = rng();
  let tier = r < 0.2 ? level - 1 : r > 0.8 ? level + 1 : level;
  tier = Math.max(1, Math.min(MAX_LEVEL, tier));
  const names = MONSTERS[tier - 1];
  const name = names[Math.floor(rng() * names.length)];
  return { name, tier, ...foeStats(tier) };
}

/** The master of a level (or the Wyrm at level 12): stronger than the monsters of that level. */
export function masterFor(level: number): Foe {
  const s = foeStats(level);
  const k = level === MAX_LEVEL ? 1.6 : 1.25;
  return {
    name: MASTERS[level - 1], tier: level,
    hp: Math.round(s.hp * k * 1.15), atk: Math.round(s.atk * k), def: Math.round(s.def * k), xp: 0, gold: 0,
  };
}

// ---------------------------------------------------------------- one fight

export type Action = "attack" | "special" | "run";
export interface Fight {
  foe: Foe;
  foeHp: number;
  heroHp: number;
  specialUsed: boolean;
  dodging: boolean; // Shadow's move: the foe's next blow misses
  doubleNext: boolean; // Blade's move: the next hit does double
  round: number;
  master?: boolean; // a fight with the master of the hero's level (no escape, no death, no spoils)
  over: null | "won" | "lost" | "fled";
}

export function startFight(hero: Hero, foe: Foe): Fight {
  return { foe, foeHp: foe.hp, heroHp: hero.hp, specialUsed: false, dodging: false, doubleNext: false, round: 0, over: null };
}

const roll = (rng: Rng, x: number) => Math.max(1, Math.round(x * (0.7 + rng() * 0.6)));
const blow = (rng: Rng, att: number, def: number) => Math.max(1, roll(rng, att) - Math.floor(def / 2));

export interface RoundResult { lines: string[]; }

/** Plays one round. Returns text lines for the screen; fight.over says if it ended. */
export function playRound(hero: Hero, fight: Fight, action: Action, rng: Rng): RoundResult {
  const lines: string[] = [];
  if (fight.over) return { lines };
  fight.round++;
  const foe = fight.foe;
  const heroAtk = heroAttack(hero);
  const heroDef = heroDefence(hero);

  if (action === "run") {
    const chance = foe.tier > hero.level ? 0.5 : 0.65;
    if (rng() < chance) {
      fight.over = "fled";
      lines.push(`You slip away from the ${foe.name}.`);
      return { lines };
    }
    lines.push(`The ${foe.name} blocks your escape!`);
  } else if (action === "special" && !fight.specialUsed) {
    fight.specialUsed = true;
    if (hero.calling === "blade") {
      fight.doubleNext = true;
      lines.push("You gather your strength for a power strike.");
    } else if (hero.calling === "shadow") {
      fight.dodging = true;
      lines.push("You slip into the shadows.");
    } else {
      const max = heroMaxHp(hero.level, hero.slays);
      const heal = Math.round(max / 3);
      const before = fight.heroHp;
      fight.heroHp = Math.min(max, fight.heroHp + heal);
      lines.push(`Your wounds close. (+${fight.heroHp - before} hit points)`);
    }
  }

  // The hero's blow (a special that only prepares, like Power strike, still lets you swing this round).
  if (action !== "run" && !(action === "special" && hero.calling === "sage")) {
    let dmg = blow(rng, heroAtk, foe.def);
    if (fight.doubleNext) { dmg *= 2; fight.doubleNext = false; }
    fight.foeHp -= dmg;
    lines.push(`You hit the ${foe.name} for ${dmg}.`);
    if (fight.foeHp <= 0) {
      fight.foeHp = 0;
      fight.over = "won";
      lines.push(`The ${foe.name} falls.`);
      return { lines };
    }
  }

  // The foe's blow.
  if (fight.dodging) {
    fight.dodging = false;
    lines.push(`The ${foe.name} strikes at empty air.`);
  } else {
    const dmg = blow(rng, foe.atk, heroDef);
    fight.heroHp -= dmg;
    lines.push(`The ${foe.name} hits you for ${dmg}.`);
    if (fight.heroHp <= 0) {
      fight.heroHp = 0;
      fight.over = "lost";
      lines.push("You collapse.");
    }
  }
  return { lines };
}

// ---------------------------------------------------------------- rewards, death, levelling

export function foeReward(foe: Foe, rng: Rng): { xp: number; gold: number } {
  return { xp: Math.max(1, Math.round(foe.xp * (0.9 + rng() * 0.2))), gold: Math.round(foe.gold * (0.6 + rng() * 0.8)) };
}

/** Death: the gold carried and a tenth of the experience are lost, and the hero is out for REVIVE_HOURS. */
export function applyDeath(hero: Hero, now: number): void {
  hero.gold = 0;
  hero.xp = Math.floor(hero.xp * 0.9);
  hero.hp = 0;
  hero.deadUntil = now + REVIVE_HOURS * 3600 * 1000;
}

export const isDead = (hero: Hero, now: number) => hero.deadUntil !== null && now < hero.deadUntil;

/** Brings a hero back once the time is up (half hit points). Returns true if it happened. */
export function reviveIfDue(hero: Hero, now: number): boolean {
  if (hero.deadUntil === null || now < hero.deadUntil) return false;
  hero.deadUntil = null;
  hero.hp = Math.max(1, Math.round(heroMaxHp(hero.level, hero.slays) / 2));
  return true;
}

/** The daily reset (UTC): fights and player fights are renewed and a living hero's hit points are restored. */
export function dailyReset(hero: Hero, today: string): boolean {
  if (hero.day === today) return false;
  hero.day = today;
  hero.fightsLeft = FIGHTS_PER_DAY;
  hero.pvpLeft = PVP_PER_DAY;
  if (hero.deadUntil === null) hero.hp = heroMaxHp(hero.level, hero.slays);
  return true;
}

export const canChallenge = (hero: Hero) => hero.xp >= XP_TO_CHALLENGE[hero.level - 1];

/** The master is beaten: the hero rises a level (or, at level 12, has slain the Wyrm: see slayReset). */
export function levelUp(hero: Hero): void {
  hero.level = Math.min(MAX_LEVEL, hero.level + 1);
  hero.hp = heroMaxHp(hero.level, hero.slays);
}

/** The Wyrm is slain: the hero starts again at level 1 (gear and carried gold gone, the bank kept), a slay
 *  richer, with the permanent bonus of one more slay (up to MAX_SLAY_BONUS). */
export function slayReset(hero: Hero): void {
  hero.slays += 1;
  hero.level = 1; hero.xp = 0; hero.weapon = 0; hero.armour = 0; hero.gold = 0;
  hero.hp = heroMaxHp(1, hero.slays);
}

/** What the healer charges to restore `points` hit points. */
export const healCost = (level: number, points: number) => (points <= 0 ? 0 : Math.max(1, Math.round(points * (0.3 + 0.12 * level))));

// ---------------------------------------------------------------- player fights

export interface PvpContext { defenderOnline: boolean; attacksOnDefenderToday: number; now: number; }

/** Why `attacker` may not attack `defender`, or null if they may. */
export function pvpRefusal(attacker: Hero, defender: Hero, ctx: PvpContext): string | null {
  if (isDead(attacker, ctx.now)) return "You are not well enough to fight.";
  if (attacker.pvpLeft <= 0) return "You have no player fights left today.";
  if (attacker.hp < Math.ceil(heroMaxHp(attacker.level, attacker.slays) * 0.3)) return "You are too hurt to start a fight.";
  if (defender.level < PVP_PROTECT_BELOW) return "That hero is too new to be attacked.";
  if (Math.abs(defender.level - attacker.level) > PVP_MAX_LEVEL_GAP) return "That hero is too far from your level.";
  if (ctx.defenderOnline) return "That hero is awake and on watch.";
  if (isDead(defender, ctx.now)) return "That hero is already down.";
  if (ctx.attacksOnDefenderToday >= PVP_ATTACKS_PER_VICTIM_PER_DAY) return "That hero has been attacked enough for one day.";
  return null;
}

export interface PvpResult { winner: "attacker" | "defender"; rounds: number; xp: number; gold: number; }

/** Plays a whole player fight (both sides fight to the end, attacker first) and applies the outcome to
 *  both heroes: the winner gets experience; a defender who loses is robbed of a quarter of the gold they
 *  carry; an attacker who loses dies like any hero and half of the gold carried goes to the defender. */
export function resolvePvp(attacker: Hero, defender: Hero, rng: Rng, now: number): PvpResult {
  attacker.pvpLeft--;
  let aHp = attacker.hp;
  let dHp = defender.hp;
  const aAtk = heroAttack(attacker), aDef = heroDefence(attacker);
  const dAtk = heroAttack(defender), dDef = heroDefence(defender);
  let rounds = 0;
  while (aHp > 0 && dHp > 0 && rounds < 60) {
    rounds++;
    dHp -= blow(rng, aAtk, dDef);
    if (dHp <= 0) break;
    aHp -= blow(rng, dAtk, aDef);
  }
  const attackerWins = dHp <= 0 || (aHp > 0 && dHp / heroMaxHp(defender.level, defender.slays) < aHp / heroMaxHp(attacker.level, attacker.slays));
  if (attackerWins) {
    const xp = Math.round(12 * Math.pow(defender.level, 1.5));
    const gold = Math.floor(defender.gold / 4);
    attacker.hp = Math.max(1, aHp);
    attacker.xp += xp;
    attacker.gold += gold;
    defender.gold -= gold;
    defender.hp = Math.max(1, dHp);
    return { winner: "attacker", rounds, xp, gold };
  }
  const gold = Math.floor(attacker.gold / 2);
  defender.gold += gold;
  defender.xp += Math.round(8 * Math.pow(attacker.level, 1.5));
  defender.hp = Math.max(1, dHp);
  applyDeath(attacker, now);
  return { winner: "defender", rounds, xp: 0, gold };
}

// ---------------------------------------------------------------- new heroes

export function newHero(calling: Calling, today: string): Hero {
  return {
    level: 1, xp: 0, hp: heroMaxHp(1), calling, weapon: 0, armour: 0, gold: 50, bank: 0, slays: 0,
    fightsLeft: FIGHTS_PER_DAY, pvpLeft: PVP_PER_DAY, day: today, deadUntil: null,
  };
}

export const callingName = (c: Calling) => CALLINGS[c].name;
export const weaponName = (i: number) => WEAPONS[i];
export const armourName = (i: number) => ARMOURS[i];
