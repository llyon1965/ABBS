// Ported from GAMES_128_1.bas lines 12505-12625 ("X-Potion"). A chemistry
// estimation puzzle: the fictitious acid must be diluted at exactly 7 parts
// water to 3 parts acid. Given the litres of acid, the caller says how much
// water to add; getting it more than 5% wrong costs one of nine lives.
//
// Traced from lines 12535-12550: water needed W = 7 * acid / 3, and an
// answer R is accepted when |W - R| <= W / 20. Lives are counted up from 0
// (G), and after the 9th mistake the game ends with the "Club of Heroes"
// send-off (line 12615). A correct answer, or a wrong one with lives left,
// just deals a fresh problem - there is no "play again?", the caller quits
// with a blank/non-numeric answer (GOSUB 930's usual "FL" exit).
//
// Deliberate difference: the original picks the acid amount as
// INT(RND*50), i.e. 0-49 litres, but the digits-only answer parser (GOSUB
// 930) only accepts WHOLE numbers. For 1 or 2 litres the correct answer
// (2.33 / 4.67) has no whole number within 5%, so the caller would lose a
// life through no fault of their own; 0 litres is a pointless problem. So
// the acid amount here is 3-49 litres, where a whole-number answer within
// tolerance always exists.

import { GameIO } from "./engine";
import { gauge, paint, ROLE } from "../screen";

export const NAME = "X-Potion";
export const DESCRIPTION = "Dilute the acid at exactly 7:3 - or lose a life. Nine lives.";

const MAX_LIVES = 9;

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("The fictitious chemical KRYPTOCYANIC");
  io.println("ACID can only be diluted by the");
  io.println("ratio of 7 parts water to 3 parts acid.");
  io.println();
  io.println("If any other ratio is attempted, the");
  io.println("acid becomes unstable and soon");
  io.println("explodes.  Given the amount of acid, you");
  io.println("must decide how much water to add for");
  io.println("dilution.  If you miss");
  io.println("you face the consequences.");

  let livesUsed = 0;

  for (;;) {
    const acid = 3 + Math.floor(Math.random() * 47); // 3-49 litres
    const water = (7 * acid) / 3;

    io.println();
    io.println(paint(ROLE.heading, `${acid} LITERS OF KRYPTOCYANIC ACID.`));
    io.println(`Lives ${gauge(MAX_LIVES - livesUsed, MAX_LIVES)} ${MAX_LIVES - livesUsed}/${MAX_LIVES}`);
    const answer = await io.readNumber("How much water> ");
    if (answer === null) return; // blank/non-numeric: quit

    if (Math.abs(water - answer) <= water / 20) {
      io.println();
      io.println(paint(ROLE.good, "Good job!  You may breathe now,"));
      io.println("but don't inhale the fumes!");
      continue;
    }

    io.println();
    io.println(paint(ROLE.bad, "Sizzle!  You have just been desalinated"));
    io.println("into a blob of quivering protoplasm!");
    livesUsed++;

    if (livesUsed >= MAX_LIVES) {
      io.println();
      io.println("Your 9 lives are used, but you will be");
      io.println("long remembered for your");
      io.println("contributions to the field of comic");
      io.println("book chemistry and Club of Heroes.");
      return;
    }
    io.println();
    io.println("However, you may try again with another life.");
  }
}
