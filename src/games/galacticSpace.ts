// Ported from GAMES_128_2.bas lines 6520-7685 ("Galactic Space") - a
// tactical simulation of ship-to-ship combat. Choose a system to patrol
// (which sets how dangerous the enemy is), a ship (Scout / Cruiser /
// Battleship: speed, cargo space, protection), spend the cargo space on
// weapons, and then duel one enemy vessel until one ship is destroyed
// (100 points of damage), you disengage, or it drifts out of sensor range.
//
// Weapons (cargo cost per unit, strength):
//   1 Phaser banks 12/4     2 Anti-matter missile 4/20   3 Hyperspace lance 4/16
//   4 Photon torpedo 2/10   5 Hyperon neutral field 20/6
// Each unit of #1 and #5 fires 100 times; every other unit fires once.
//
// Each turn you act (1-5 fire, 6 self-destruct, 7 change velocity, 8
// disengage, 9 proceed). Damage you deal is  strength * (base/range)^1.5,
// randomised to 40-100% (lines 7025-7035) - so heavy weapons are far better
// at long range. The enemy returns fire whenever you fire, or whenever the
// range is under 500; its damage rises steeply as the range closes
// (about (K/range)^1.85, lines 7070-7100), and firing big weapons close in
// hurts YOUR OWN ship too (lines 7105-7115, "a word of caution" in the
// instructions). Every turn the range closes by (velocity*8.3)^1.25.
//
// Deliberate differences from the original:
//   * THE HYPERON NEUTRAL FIELD COULD NEVER FIRE. Loading it (weapon 5) is
//     routed by line 6910 to the PHOTON TORPEDO counter, so it gave you 100
//     extra torpedoes and left the field itself empty. It loads its own
//     100 shots.
//   * PHASERS FIRED FOR FREE. Line 7280 ("no phaser banks left") jumps to
//     7385 instead of the "phaser banks drained" message at 7605, so an empty
//     phaser bank kept firing (with a stale strength). It is refused.
//   * Phaser banks are stocked with ONE shot per unit in the code, though the
//     instructions say 100; they get 100 as documented.
//   * NEGATIVE AMOUNTS. The original accepted an amount of zero or below when
//     loading, which ADDED cargo space and subtracted weapons; the amount
//     must be at least 1. (Weapon 5's typed amount was ignored - it always
//     loaded one 100-shot unit; the amount now means that many units.)
//   * A shot count from a previous battle (the field's) survived into the
//     next; every battle starts with fresh stores.
//   * Relative velocity cannot go below zero (a negative velocity fed a
//     negative number to a fractional power - a crash on the C128).
//   * Costs are whole numbers (0.2 x 100 in floating point was slightly
//     over 20 and could be wrongly "not enough space").
//   * A blank line at a prompt quits.

import { GameIO } from "./engine";
import { gauge, paint, ROLE } from "../screen";

export const NAME = "Galactic Space";
export const DESCRIPTION = "Ship-to-ship combat in deep space - choose a ship and arm it.";

interface Ship {
  name: string;
  speed: number;
  cargo: number;
  protection: number;
}

interface Weapon {
  name: string;
  cost: number;
  strength: number;
  base: number;
  shotsPerUnit: number;
}

interface System {
  name: string;
  mc: number;
  mh: number;
  mt: number;
  ns: number;
}

const SHIPS: Ship[] = [
  { name: "Scout", speed: 10, cargo: 16, protection: 1 },
  { name: "Cruiser", speed: 4, cargo: 24, protection: 2 },
  { name: "Battleship", speed: 2, cargo: 30, protection: 5 },
];

const WEAPONS: Weapon[] = [
  { name: "Phaser banks", cost: 12, strength: 4, base: 200, shotsPerUnit: 100 },
  { name: "Anti-matter missile", cost: 4, strength: 20, base: 500, shotsPerUnit: 1 },
  { name: "Hyperspace lance", cost: 4, strength: 16, base: 550, shotsPerUnit: 1 },
  { name: "Photon torpedo", cost: 2, strength: 10, base: 400, shotsPerUnit: 1 },
  { name: "Hyperon neutral field", cost: 20, strength: 6, base: 250, shotsPerUnit: 100 },
];

const SYSTEMS: System[] = [
  { name: "Orion", mc: 150, mh: 500, mt: 3, ns: 4 },
  { name: "Deneb", mc: 200, mh: 350, mt: 4, ns: 3 },
  { name: "Arcturus", mc: 150, mh: 400, mt: 5, ns: 2 },
];

const rand = (): number => Math.random();
const one = (n: number): string => String(Number(n.toFixed(1)));

async function instructions(io: GameIO): Promise<void> {
  io.println();
  io.println("You are one of a group of");
  io.println("captains assigned to patrol a");
  io.println("section of your star");
  io.println("empire's border against hostile");
  io.println("aliens.  All your encounters here");
  io.println("will be against hostile");
  io.println("vessels.  You will first be");
  io.println("required to select a vessel");
  io.println("from one of three types,");
  io.println("each with its own characteristics:");
  io.println();
  io.println("Type  Speed  Cargo space   Protection");
  io.println("1     Scout   10x   16   1");
  io.println("2    Cruiser  4x    24   2");
  io.println("3 Battleship  2x    30   5");
  await io.readLine("\r\nPress Enter to continue... ");
  io.println();
  io.println("Speed is given relative");
  io.println("to the other ships.");
  io.println("Cargo space is in units of");
  io.println("space aboard ship which can be");
  io.println("filled with weapons.");
  io.println("Protection is the relative");
  io.println("strength of the ship's armor");
  io.println("and force fields.");
  io.println();
  io.println("Once a ship has been selected,");
  io.println("you will be instructed to arm");
  io.println("it with weaponry from the following:");
  io.println();
  io.println("Type              Cargo space  Strength");
  io.println("1 Phaser banks            12       4");
  io.println("2 Anti-matter missile      4      20");
  io.println("3 Hyperspace lance         4      16");
  io.println("4 Photon torpedo           2      10");
  io.println("5 Hyperon neutral field   20       6");
  await io.readLine("\r\nPress Enter to continue... ");
  io.println();
  io.println("Weapons #1 & #5 can be fired");
  io.println("100 times each; all others can");
  io.println("be fired once for each on board.");
  io.println("A typical load for a cruiser");
  io.println("might consist of:");
  io.println("      1-#1 Phaser bank         = 12");
  io.println("      2-#3 Hyperspace lances   =  8");
  io.println("      2-#4 Photon torpedoes    =  4");
  io.println("                              -----");
  io.println("                Units of cargo   24");
  io.println();
  io.println("A word of caution:");
  io.println("Firing high yield weapons close (<100)");
  io.println("range can be dangerous to");
  io.println("your ship and minimal damage can");
  io.println("occur as far out as 200");
  io.println("in some circumstances.");
  await io.readLine("\r\nPress Enter to continue... ");
}

function chart(io: GameIO): void {
  io.println();
  io.println("     ************");
  io.println("     Maneuver chart");
  io.println(" 1   Fire phasers");
  io.println(" 2   Fire anti-matter missile");
  io.println(" 3   Fire hyperspace lance");
  io.println(" 4   Fire photon torpedo");
  io.println(" 5   Active hyperon neutralization field");
  io.println(" 6   Self-destruct");
  io.println(" 7   Change velocity");
  io.println(" 8   Disengage");
  io.println(" 9   Proceed");
}

/** Returns the ship's weapon stores, or null if the caller quit. */
async function loadWeapons(io: GameIO, ship: Ship): Promise<number[] | null> {
  const stores = [0, 0, 0, 0, 0];
  let cargo = ship.cargo;
  while (cargo > 1) {
    io.println();
    io.println(`You have ${cargo} units of`);
    io.println("cargo space to fill with weaponry.");
    const w = await io.readChoice("Choose a weapon> ", 1, 5);
    if (w === null) return null;

    let amount = 0;
    for (;;) {
      const n = await io.readNumber("Now the amount you wish> ");
      if (n === null) return null;
      if (n >= 1) {
        amount = n;
        break;
      }
      io.println("The amount must be at least 1.");
    }

    const weapon = WEAPONS[w - 1];
    if (weapon.cost * amount > cargo) {
      io.println();
      io.println("Not enough space. Reselect");
      continue;
    }
    cargo -= weapon.cost * amount;
    stores[w - 1] += amount * weapon.shotsPerUnit;
  }
  return stores;
}

/** One duel. Returns false if the caller quit. */
async function battle(io: GameIO, system: System, ship: Ship, stores: number[]): Promise<boolean> {
  let yourDamage = 0;
  let enemyDamage = 0;
  let baseUsed = 0; // the "BS" of the last weapon fired (stale otherwise)
  let velocity = ship.speed * rand();
  let range = (3 * rand() + 5) * 100;

  /** The enemy's return fire and your own backblast (lines 7070-7135).
   *  `dealt` is the damage you inflicted this turn. */
  const enemyFires = (dealt: number): void => {
    const k = system.mc + system.mh * rand();
    const e = system.mt + system.ns * rand() + (5 / ship.protection) * rand();
    const o2 = e * Math.pow(k / range, 1.85);
    yourDamage += (3 * o2 + 3 * o2 * rand()) / 5.5;
    if ((baseUsed * dealt) / (range * 500) <= 2.2) {
      yourDamage += (dealt * 2) / (range * range * ship.protection);
    }
    io.println();
    io.println("Damage control reports");
    io.println(`Your vessel damage at: ${one(yourDamage)}   hull ${gauge(100 - yourDamage, 100)}`);
  };

  /** Range update after a turn (lines 6955-7000). Returns true if the enemy
   *  has drifted out of range. */
  const closeRange = (): boolean => {
    if (velocity > 0) range -= Math.pow(velocity * 8.3, 1.25);
    if (range > 1500) {
      io.println(paint(ROLE.warn, "Out of sensor range."));
      io.println("Automatic disengage.");
      return true;
    }
    if (range <= 0) range = Math.max(1, -range);
    return false;
  };

  for (;;) {
    io.println();
    io.println(`Range to target: ${one(range)}`);
    io.println(`Relative velocity: ${one(velocity)}`);
    const action = await io.readChoice("Your action> ", 1, 9);
    if (action === null) return false;

    let dealt = 0;
    let fired = false;

    if (action >= 1 && action <= 5) {
      const w = WEAPONS[action - 1];
      if (stores[action - 1] <= 0) {
        io.println();
        io.println(`No ${w.name.toLowerCase()} left.`);
        io.println("Select another course of action");
        continue;
      }
      stores[action - 1] -= 1;
      baseUsed = w.base;
      const nn = w.strength * Math.pow(w.base / range, 1.5);
      dealt = (2 * nn + 3 * nn * rand()) / 5;
      enemyDamage += dealt;
      io.println();
      io.println(paint(ROLE.good, `Scanners report enemy damage now: ${one(enemyDamage)}`));
      if (enemyDamage > 99) {
        io.println();
        io.println(paint(ROLE.good, "Enemy vessel destroyed"));
      }
      fired = true;
    } else if (action === 6) {
      io.println();
      io.println("Self destruct failsafe activated!!");
      const confirm = await io.readNumber("Input 1 to release failsafe> ");
      if (confirm === null) return false;
      if (confirm === 1) {
        io.println();
        io.println("Self destruct accomplished");
        if (range > 60) {
          enemyDamage += 3200 / range;
          if (enemyDamage > 99) {
            io.println();
            io.println("Enemy vessel also destroyed");
          } else {
            io.println();
            io.println(`Enemy vessel survives with ${one(enemyDamage)} damage`);
          }
        } else {
          io.println();
          io.println("Enemy vessel also destroyed");
        }
        return true;
      }
      // Any other input: the failsafe holds and the turn proceeds.
    } else if (action === 7) {
      const change = await io.readDecimal("\r\nChange to be effected> ");
      if (change === null) return false;
      if (velocity + change > ship.speed) {
        io.println();
        io.println("Change beyond maximum possible");
        io.println("Increasing to maximum");
        velocity = ship.speed;
        if (closeRange()) return true;
        continue;
      }
      velocity = Math.max(0, velocity + change);
      continue; // changing velocity takes no time
    } else if (action === 8) {
      return true;
    }

    // Action 9 ("proceed"), a fired weapon, or a failed self-destruct.
    if (fired || range < 500) {
      enemyFires(dealt);
      if (yourDamage > 99) {
        io.println();
        io.println(paint(ROLE.bad, "Your vessel has been destroyed"));
        return true;
      }
    }
    if (enemyDamage > 99) return true;
    if (closeRange()) return true;
  }
}

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("A tactical simulation of ship to ship");
  io.println("combat in deep space.");

  if (await io.readYesNo("\r\nDo you wish instructions (Y/N)? ")) {
    await instructions(io);
    chart(io);
  } else if (await io.readYesNo("\r\nDo you wish a maneuver chart (Y/N)? ")) {
    chart(io);
  }

  for (;;) {
    io.println();
    io.println("You have a choice of");
    io.println("three systems to patrol.");
    SYSTEMS.forEach((s, i) => io.println(`${i + 1} ${s.name}`));
    const choice = await io.readChoice("\r\nSelect a system (1-3)> ", 1, 3);
    if (choice === null) return;
    const system = SYSTEMS[choice - 1];

    io.println();
    io.println("Which spacecraft");
    const shipChoice = await io.readChoice("would you like (1-3)> ", 1, 3);
    if (shipChoice === null) return;
    const ship = SHIPS[shipChoice - 1];

    const stores = await loadWeapons(io, ship);
    if (stores === null) return;

    if (!(await battle(io, system, ship, stores))) return;

    io.println();
    if (!(await io.readYesNo("Another battle (Y/N)? "))) {
      io.println();
      io.println("Try again later!");
      return;
    }
  }
}
