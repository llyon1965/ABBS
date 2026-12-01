// Ported from GAMES_128_1.bas lines 6205-6300 ("Slot Machine"). A three-reel
// machine: each pull costs 5 and three matching symbols on the line win the
// jackpot. The reels are drawn exactly as the original drew them:
//
//   +---+
//   !*-#!/
//   +---+
//   !  =!
//   !   !
//   +---+
//
// PLAY MONEY ONLY. The original staked the caller's real BBS credit balance
// (V); that is not implemented in this port. Here a visit starts with 100
// Credits of play money which are not worth anything and are not the BBS
// credit balance. "Credits" is the original's own word for the unit.
//
// Odds: each reel is one of three symbols, so three alike is 3 in 27 = 1 in 9.
// The original paid a jackpot set by the sysop (PEEK 2943); here it is 40, so a
// 5-Credit pull returns 40/9 = about 4.4 on average (the house keeps ~11%).
//
// Deliberate differences from the original:
//   * After the machine has taken your 5 the original asked "Ready to pull
//     handle (Y/N)?" and, on N, simply asked AGAIN - you could never decline
//     once you had paid. Here saying N gives the 5 Credits back.
//   * Winnings are capped at 9,999 (the original's cap for this game).
//   * Going bust offers a fresh 100, as the other play-money games here do.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Slot Machine";
export const DESCRIPTION = "Pull the handle on a three-reel slot machine (play-money Credits).";

const STARTING_CREDITS = 100;
const COST = 5;
const JACKPOT = 40;
const CAP = 9999;
const SYMBOLS = ["*", "-", "#"];

const reel = (): number => Math.floor(Math.random() * SYMBOLS.length);

/** Runs the game and, when the visit ends, reports the most Credits held (only if it beat the starting stake). */
export async function run(io: GameIO): Promise<void> {
  const peak = { credits: STARTING_CREDITS };
  try {
    await play(io, peak);
  } finally {
    if (peak.credits > STARTING_CREDITS) io.reportScore("slot", peak.credits);
  }
}

async function play(io: GameIO, peak: { credits: number }): Promise<void> {
  io.println();
  io.println("These are play-money Credits: they are not");
  io.println("real money and not your BBS credits.");

  let credits = STARTING_CREDITS;
  for (;;) {
    if (credits < COST) {
      io.println();
      io.println(paint(ROLE.error, `Not enough Credits! (${COST} or more)`));
      if (!(await io.readYesNo("\r\nStart again with a fresh 100 Credits (Y/N)? "))) return;
      credits = STARTING_CREDITS;
    }

    io.println();
    io.println(`You have ${credits} Credits.`);
    io.println(`Each game costs ${COST} Credits.`);
    io.println(`3 in a row wins ${JACKPOT} Credits.`);
    if (!(await io.readYesNo("\r\nShall we play (Y/N)? "))) return;

    // One or more pulls.
    for (;;) {
      credits -= COST;
      io.println();
      io.println(`The machine just took ${COST} of your Credits!`);
      if (!(await io.readYesNo("\r\nReady to pull the handle (Y/N)? "))) {
        credits += COST;
        io.println();
        io.println(`The machine gives your ${COST} Credits back.`);
        break;
      }

      io.println();
      io.println("The machine rattles!");
      const a = reel();
      const b = reel();
      const c = reel();
      io.println();
      io.println("+---+");
      io.println(`!${SYMBOLS[a]}${SYMBOLS[b]}${SYMBOLS[c]}!/`);
      io.println("+---+");
      io.println("!  =!");
      io.println("!   !");
      io.println("+---+");

      io.println();
      if (a === b && b === c) {
        credits = Math.min(CAP, credits + JACKPOT);
        peak.credits = Math.max(peak.credits, credits);
        io.println(paint(ROLE.good, `Jackpot!, you won ${JACKPOT} Credits!`));
      } else {
        io.println(paint(ROLE.bad, "Sorry, you lost!"));
      }

      if (credits < COST) break;
      io.println();
      io.println(`You have ${credits} Credits.`);
      if (!(await io.readYesNo("\r\nPlay again (Y/N)? "))) return;
    }
  }
}
