// Ported from GAMES_128_4.bas lines 6000-6385 ("Dice" - a craps game). The
// caller wagers dollars against a running win/loss total (there is no
// bank, so it is NOT the BBS credit balance - it fits the "no credits
// anywhere" decision) and the computer rolls two dice:
//   first roll 7 or 11  - a natural, wins even money;
//   first roll 2        - snake eyes, loses;
//   first roll 3 or 12  - craps, loses;
//   anything else       - becomes the "point"; the computer keeps rolling:
//                         a 7 loses, rolling the point again wins TWO to
//                         one, anything else rolls again.
// After each game the caller enters 5 to play again (any other number
// ends the session) and sees whether they are ahead, behind or even.
//
// Deliberate differences from the original:
//   * THE DICE WERE 0-6. Lines 6055/6060/6205/6210 use INT(7*RND(1)), which
//     gives 0-6 for each die (seven faces), with hacks (lines 6080/6090/
//     6220/6230) to re-roll totals of 0 and 1. Real dice are 1-6; that is
//     used here (which also makes the odds those of real craps - 7 comes up
//     6 times in 36, not 6 in 49).
//   * Wagers of zero or below are refused: the original took any number, so
//     a NEGATIVE wager turned every loss into a win.
//   * The opening "Pick a number to roll dice" only ever burned that many
//     random numbers (lines 6025-6035) - it had no effect on play and none
//     here; it is kept as the original's ritual. A blank line still quits.
//   * The point-rolling loop is capped (it ends with probability 1, but a
//     loop that "cannot" run forever is not one to trust on a shared server).

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Dice";
export const DESCRIPTION = "Craps against the computer - bet dollars, play for a running total.";

const rand = (n: number): number => Math.floor(Math.random() * n);
const die = (): number => 1 + rand(6);
const dollars = (n: number): string => String(Number(n.toFixed(2)));

/** Runs the game and, when the visit ends, reports the biggest running total ahead (at least $1). */
export async function run(io: GameIO): Promise<void> {
  const peak = { total: 0 };
  try {
    await play(io, peak);
  } finally {
    if (peak.total >= 1) io.reportScore("craps", peak.total);
  }
}

async function play(io: GameIO, peak: { total: number }): Promise<void> {
  io.println();
  io.println("2,3,12 are losers");
  io.println("4,5,6,7,9,10 points");
  io.println();
  const ritual = await io.readLine("Pick a number to roll dice> ");
  if (ritual.trim() === "") return;

  let total = 0;

  for (;;) {
    let wager = 0;
    for (;;) {
      io.println();
      const w = await io.readDecimal("Input the amount of your wager> ");
      if (w === null) return;
      if (w > 0) {
        wager = w;
        break;
      }
      io.println("Your wager must be more than zero.");
    }

    io.println();
    io.println("I will now throw the dice.");
    const first = die() + die();
    let change = 0;

    if (first === 7 || first === 11) {
      io.println(paint(ROLE.good, `${first} NATURAL....a winner!!!!`));
      io.println(`${first} pays even money, you win`);
      io.println(`${dollars(wager)} dollars`);
      change = wager;
    } else if (first === 2) {
      io.println(paint(ROLE.bad, `${first} SNAKE EYES....you lose`));
      io.println(`You lose ${dollars(wager)} dollars`);
      change = -wager;
    } else if (first === 3 || first === 12) {
      io.println(paint(ROLE.bad, `${first} CRAPS...you lose`));
      io.println(`You lose ${dollars(wager)} dollars`);
      change = -wager;
    } else {
      io.println(`${first} POINT I will roll again`);
      change = -wager; // if it never resolves, the house wins
      for (let rolls = 0; rolls < 10000; rolls++) {
        const next = die() + die();
        if (next === 7) {
          io.println(paint(ROLE.bad, `${next} CRAPS you lose`));
          io.println(`You lose $${dollars(wager)}`);
          change = -wager;
          break;
        }
        if (next === first) {
          io.println(paint(ROLE.good, `${first} a winner......CONGRATS!!!!`));
          io.println(`${first} at 2 to 1 odds pays you...`);
          io.println(`...let me see...${dollars(2 * wager)} dollars`);
          change = 2 * wager;
          break;
        }
        io.println(`${next} no point I will roll again`);
      }
    }
    total += change;
    peak.total = Math.max(peak.total, total);

    io.println();
    io.println("If you want to play again enter 5");
    const again = await io.readNumber("If not enter 2> ");
    if (again === null) return;

    io.println();
    if (total < 0) io.println(paint(ROLE.bad, `You are now under $${dollars(-total)}`));
    else if (total > 0) io.println(paint(ROLE.good, `You are now ahead $${dollars(total)}`));
    else io.println("You are now even at 0");

    if (again !== 5) {
      io.println();
      if (total < 0) {
        io.println("Too bad, you are in the hole.");
        io.println("Come again.");
      } else if (total > 0) {
        io.println("Congratulations---you came out");
        io.println("a winner.  Come again!");
      } else {
        io.println("Congratulations---you came out even,");
        io.println("not bad for an amateur");
      }
      return;
    }
  }
}
