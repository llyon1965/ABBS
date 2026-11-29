// Ported from GAMES_128_7.bas lines 27040-27510 ("Gunner"). The caller is
// an artillery officer who must hit five enemy targets. For each target the
// range is announced and the caller gives an elevation angle in degrees
// (1-89); the shell lands at  range = maxRange * sin(2 * elevation)  (the
// textbook projectile formula - lines 27410, using 57.3 degrees per radian).
// A shell that lands within 100 yards destroys the target. Five shots per
// target; the sixth attempt means the enemy destroys YOU. Use 18 rounds or
// fewer across all five targets for "Nice shooting"; more sends you back to
// Fort Sill for refresher training.
//
// The gun's maximum range is a random 20,000-59,999 yards each game; each
// target sits 10%-90% of that range away (lines 27080, 27130).
//
// Deliberate differences from the original:
//   * A shell exactly 100 yards short fell through both the "destroyed"
//     test (needs under 100) and the "short" test (needs over 100) and was
//     reported as OVER target. It is short.
//   * A non-number at the elevation prompt said "no can do!" and ENDED the
//     game (line 27332 jumps to the print routine's RETURN); it says so and
//     re-asks. A blank line still quits.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Gunner";
export const DESCRIPTION = "Artillery - choose the elevation to hit five targets in as few shots as you can.";

const TARGETS = 5;
const MAX_SHOTS_PER_TARGET = 5;

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("You are the officer-in-charge,");
  io.println("giving orders to a gun");
  io.println("crew, telling them the degrees");
  io.println("of elevation you estimate");
  io.println("will place a projectile on target.");
  io.println("A hit within 100 yards");
  io.println("of the target will destroy it.");

  for (;;) {
    const maxRange = Math.floor(40000 * Math.random() + 20000);
    io.println();
    io.println("Maximum range of your gun is ");
    io.println(`${maxRange}  yards.`);

    let totalRounds = 0;
    let destroyed = false;

    for (let target = 1; target <= TARGETS && !destroyed; target++) {
      if (target > 1) {
        io.println();
        io.println("The forward observer has sighted");
        io.println("more enemy activity...");
      }
      const distance = Math.floor(maxRange * (0.1 + 0.8 * Math.random()));
      io.println();
      io.println(`Distance to the target is ${distance} yards.`);

      let shots = 0;
      for (;;) {
        io.println();
        const raw = (await io.readLine("Elevation> ")).trim();
        if (raw === "") return;
        if (!/^\d+(\.\d+)?$/.test(raw) || raw.length > 6) {
          io.println();
          io.println("No can do!");
          continue;
        }
        const elevation = Number(raw);
        if (elevation > 89) {
          io.println();
          io.println("Maximum elevation is 89 degrees.");
          continue;
        }
        if (elevation < 1) {
          io.println();
          io.println("Minimum elevation is one degree.");
          continue;
        }

        shots += 1;
        if (shots > MAX_SHOTS_PER_TARGET) {
          io.println();
          io.println(paint(ROLE.bad, "Boom!!!!  You have just"));
          io.println(paint(ROLE.bad, "been destroyed "));
          io.println(paint(ROLE.bad, "by the enemy."));
          destroyed = true;
          break;
        }

        const landed = maxRange * Math.sin((2 * elevation) / 57.3);
        const miss = Math.floor(distance - landed);
        if (Math.abs(miss) < 100) {
          io.println();
          io.println(paint(ROLE.good, `*** Target destroyed ***  ${shots} rounds of ammunition expended`));
          totalRounds += shots;
          break;
        }
        io.println();
        if (miss >= 100) io.println(paint(ROLE.warn, `Short of target by ${Math.abs(miss)} yards.`));
        else io.println(paint(ROLE.warn, `Over target by ${Math.abs(miss)} yards.`));
      }
    }

    if (!destroyed) {
      io.println();
      io.println(`Total rounds expended were:${totalRounds}`);
    }
    if (destroyed || totalRounds > 18) {
      io.println();
      io.println(paint(ROLE.bad, "Better go back to Fort Sill"));
      io.println(paint(ROLE.bad, "for refresher training!"));
    } else {
      io.println();
      io.println(paint(ROLE.good, "Nice shooting !!"));
    }

    if (!(await io.readYesNo("\r\nTry again (Y/N)? "))) {
      io.println("Ok.  Return to base camp.");
      return;
    }
  }
}
