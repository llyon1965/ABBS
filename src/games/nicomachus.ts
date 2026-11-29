// Ported from GAMES_128_1.bas lines 6600-6692 ("Nicomachus"). The caller
// thinks of a number from 7 to 105 and reports its remainders when divided
// by 3, 5 and 7; the computer works the number out. This is the classic
// Chinese-remainder trick attributed to Nicomachus:
//     number = (70*r3 + 21*r5 + 15*r7) mod 105        (line 6640)
//
// The original reads each remainder with GOSUB 46/930, so a blank or
// non-numeric answer quits the game (readNumber() returns null). It does
// NOT check that a remainder is in range (0-2, 0-4, 0-6); bad remainders
// just produce a wrong number, after which the original says "I feel your
// arithmetic is in error" - which is the natural response, so that is
// kept as-is.
//
// Two deliberate corrections:
//   1. The original reduces the result with a subtraction loop (lines
//      6650-6660, "Q=Q-105 until Q<=105"). Remainders can be up to 11
//      digits, so that loop could run tens of billions of times - fine as
//      a one-caller quirk on a C128, but here it would block Node's single
//      thread and freeze the server for EVERY caller. A modulo gives the
//      identical answer instantly.
//   2. If all three remainders are 0 (the caller thought of 105, the top
//      of the stated range), the original's loop leaves Q at 0 and says
//      "your number was 0". Here that correctly reports 105.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Nicomachus";
export const DESCRIPTION = "Think of a number - I'll work it out from three remainders.";

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("Think of a number between 7 and 105.");
  io.println();
  io.println("Your number divided by 3");
  const r3 = await io.readNumber("has a remainder of? > ");
  if (r3 === null) return;

  io.println();
  io.println("Your number divided by 5");
  const r5 = await io.readNumber("has a remainder of? > ");
  if (r5 === null) return;

  io.println();
  io.println("Your number divided by 7");
  const r7 = await io.readNumber("has a remainder of? > ");
  if (r7 === null) return;

  io.println();
  io.println("Let me think a moment...");

  const sum = 70 * r3 + 21 * r5 + 15 * r7;
  // Result in 1..105 (never 0): identical to the original's subtraction
  // loop for every positive sum, and 105 instead of 0 for a sum of 0.
  const guess = sum === 0 ? 105 : ((sum - 1) % 105) + 1;

  const right = await io.readYesNo(`\r\nYour number was ${guess} - right (Y/N)? `);
  io.println();
  io.println(right ? paint(ROLE.good, "How about that!!") : paint(ROLE.warn, "I feel your arithmetic is in error."));
}
