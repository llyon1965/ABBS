// Emberhold woodland events. PURE (no I/O). An event is plain DATA - text, who it suits, and effects drawn from a
// small fixed vocabulary (gold, hit points, experience) whose size is capped by the hero's level - so the built-in
// events and any module a sysop adds later share one format and one set of limits. An event can never do anything
// the vocabulary does not allow: no code, no item grants, no kills.

import { Calling, MAX_LEVEL } from "./data";
import { Hero, heroMaxHp, Rng } from "./rules";

export type EffectKind = "gold" | "hp" | "xp";
export interface EventEffect { kind: EffectKind; base: number; perLevel: number; }
export interface EmberEvent {
  id: string; // letters, digits, dot, dash, underscore
  text: string; // one or two short lines shown to the player
  minLevel: number;
  maxLevel: number;
  calling?: Calling; // only for this calling, if set
  oncePerDay: boolean;
  effects: EventEffect[];
}

/** A choice inside a building: what it says and what it does (effects may be empty: pure flavour). */
export interface EmberChoice { label: string; text: string; effects: EventEffect[]; }
/** An extra place in the town square (from a sysop module). A hero can use each building once a day. */
export interface EmberBuilding {
  id: string;
  key: string; // one capital letter, not one the game itself uses
  name: string;
  text: string;
  minLevel: number;
  maxLevel: number;
  calling?: Calling;
  choices: EmberChoice[];
}

/** The largest change one effect can make at a level (signed amounts are clamped to plus or minus this). */
export function effectCap(kind: EffectKind, level: number): number {
  const l = Math.max(1, Math.min(MAX_LEVEL, level));
  if (kind === "gold") return 30 + 30 * l;
  if (kind === "xp") return 10 + 8 * l;
  return Math.round(heroMaxHp(l) * 0.4);
}

/** The amount an effect really has for a hero of `level`, as a whole number inside the cap. */
export function effectAmount(e: EventEffect, level: number): number {
  const raw = Math.trunc(e.base + e.perLevel * level);
  const cap = effectCap(e.kind, level);
  const v = Math.max(-cap, Math.min(cap, Number.isFinite(raw) ? raw : 0));
  return e.kind === "xp" ? Math.max(0, v) : v; // experience is never taken away
}

/** Whether an event may happen to this hero (level range and calling; the once-a-day rule is the store's). */
export function eventSuits(e: EmberEvent, hero: Pick<Hero, "level" | "calling">): boolean {
  return hero.level >= e.minLevel && hero.level <= e.maxLevel && (!e.calling || e.calling === hero.calling);
}

/** Applies the effects to the hero and returns the lines to show. Gold and experience never go below zero and a
 *  hero is never killed by an event: hit points stop at 1. */
export function applyEvent(hero: Hero, e: EmberEvent): string[] {
  const lines = [e.text];
  const max = heroMaxHp(hero.level, hero.slays);
  for (const eff of e.effects) {
    const amt = effectAmount(eff, hero.level);
    if (eff.kind === "gold") {
      const before = hero.gold;
      hero.gold = Math.max(0, hero.gold + amt);
      const d = hero.gold - before;
      if (d > 0) lines.push(`You gain ${d} gold.`); else if (d < 0) lines.push(`You lose ${-d} gold.`);
    } else if (eff.kind === "xp") {
      hero.xp += amt;
      if (amt > 0) lines.push(`You gain ${amt} experience.`);
    } else {
      const before = hero.hp;
      hero.hp = Math.max(1, Math.min(max, hero.hp + amt));
      const d = hero.hp - before;
      if (d > 0) lines.push(`You recover ${d} hit points.`); else if (d < 0) lines.push(`You lose ${-d} hit points.`);
    }
  }
  return lines;
}

/** Picks one event that suits the hero and is not already used today (for once-a-day ones), or null. */
export function pickEvent(events: EmberEvent[], hero: Pick<Hero, "level" | "calling">, usedToday: Set<string>, rng: Rng): EmberEvent | null {
  const ok = events.filter((e) => eventSuits(e, hero) && !(e.oncePerDay && usedToday.has(e.id)));
  return ok.length === 0 ? null : ok[Math.floor(rng() * ok.length)];
}

const ev = (id: string, text: string, effects: EventEffect[], o: Partial<EmberEvent> = {}): EmberEvent =>
  ({ id, text, minLevel: 1, maxLevel: MAX_LEVEL, oncePerDay: false, effects, ...o });
const g = (base: number, perLevel: number): EventEffect => ({ kind: "gold", base, perLevel });
const h = (base: number, perLevel: number): EventEffect => ({ kind: "hp", base, perLevel });
const x = (base: number, perLevel: number): EventEffect => ({ kind: "xp", base, perLevel });

/** Chance that a trip into the Thornwood meets an event instead of a monster. */
export const EVENT_CHANCE = 0.12;

export const BUILT_IN_EVENTS: EmberEvent[] = [
  ev("ember.purse", "Half hidden in the leaf litter lies a drover's lost purse.", [g(10, 8)]),
  ev("ember.spring", "You find a clear spring under an old oak and drink deeply.", [h(6, 3)]),
  ev("ember.shrine", "A moss-covered shrine hums softly as you pass. You feel wiser for it.", [x(4, 3)], { oncePerDay: true }),
  ev("ember.thorns", "You push through a wall of thorns and come out bleeding.", [h(-5, -2)]),
  ev("ember.cutpurse", "A shadow slips from the trees, lightens your belt and is gone.", [g(-8, -6)]),
  ev("ember.trader", "A travelling tinker trades you a few coins for some old tales.", [g(6, 5), x(2, 1)]),
  ev("ember.hermit", "A hermit shares his fire and his stew, and a story or two.", [h(8, 3), x(2, 2)], { oncePerDay: true }),
  ev("ember.sinkhole", "The ground gives way and you tumble into a muddy hollow.", [h(-6, -2), g(2, 2)]),
  ev("ember.stag", "A white stag watches you from a clearing, then bounds away. Your heart lifts.", [h(5, 2)], { maxLevel: 8 }),
  ev("ember.cairn", "You find an old cairn with a few coins left beneath the topmost stone.", [g(14, 10)], { minLevel: 3 }),
  ev("ember.whisper", "A whisper in the leaves teaches you something of the Sage's craft.", [x(6, 4)], { calling: "sage", oncePerDay: true }),
  ev("ember.whetstone", "You find a good whetstone and spend a quiet hour sharpening your edge.", [x(6, 4)], { calling: "blade", oncePerDay: true }),
  ev("ember.hollow", "You rest unseen in a hollow tree while hunters pass below.", [x(6, 4)], { calling: "shadow", oncePerDay: true }),
];
