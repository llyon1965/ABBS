// Ported from GAMES_128_1.bas lines 902-926 ("Gambling"). A single even-money
// bet: you stake an amount, spin, and either win that amount on top of your
// stake or lose it. The original was a Russian-roulette conceit ("ready to pull
// trigger?... bang! you lost / click! you won") with the chance of losing set by
// the sysop (a threshold compared with a hardware random register); the
// mechanics are an even-money bet whatever the picture.
//
// PLAY MONEY ONLY. The original staked the caller's real BBS credit balance
// (V); that is not implemented in this port. A visit starts with 100 Credits
// of play money, which are worth nothing and are not the BBS credit balance.
//
// Deliberate differences from the original:
//   * RE-THEMED. The gun-and-trigger picture is replaced by a spin of a wheel
//     ("Bust!" / "Winner!"), and the game is called "Double or Nothing" rather
//     than "Gambling". The betting, odds structure and prompts are the same.
//   * The odds are fixed: you win 48% of spins (the house keeps a 4% edge on an
//     even-money bet), where the original's came from a sysop setting.
//   * A bet over your stake is refused with a message and asked again (the
//     original said "nope" and dropped you out of the game); a bet of 0, or a
//     blank line, leaves, as in the original.
//   * Winnings are capped at 9,999 Credits.
//   * Going bust offers a fresh 100, as the other play-money games here do. The
//     original's separate instructions file is not in the archive, so a short
//     explanation is shown instead.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Double or Nothing";
export const DESCRIPTION = "Bet play-money Credits on a spin of the wheel at even money.";

const STARTING_CREDITS = 100;
const WIN_CHANCE = 0.48;
const CAP = 9999;

/** Runs the game and, when the visit ends, reports the most Credits held (only if it beat the starting stake). */
export async function run(io: GameIO): Promise<void> {
  const peak = { credits: STARTING_CREDITS };
  try {
    await play(io, peak);
  } finally {
    if (peak.credits > STARTING_CREDITS) io.reportScore("double", peak.credits);
  }
}

async function play(io: GameIO, peak: { credits: number }): Promise<void> {
  io.println();
  io.println("You bet an amount of Credits on a spin of");
  io.println("the wheel at EVEN MONEY: win and you gain");
  io.println("what you bet, lose and it is gone.  The");
  io.println(`wheel favours the house slightly: you win about ${Math.round(WIN_CHANCE * 100)}%`);
  io.println("of spins.");
  io.println();
  io.println("These are play-money Credits: they are not");
  io.println("real money and not your BBS credits.");

  let credits = STARTING_CREDITS;
  for (;;) {
    if (credits < 1) {
      io.println();
      io.println(paint(ROLE.bad, "You are out of Credits!"));
      if (!(await io.readYesNo("\r\nStart again with a fresh 100 Credits (Y/N)? "))) return;
      credits = STARTING_CREDITS;
    }

    io.println();
    io.println(`You have ${paint(ROLE.key, String(credits))} Credits.`);
    const bet = await io.readNumber("Amount to bet (0 to leave)> ");
    if (bet === null || bet < 1) return;
    if (bet > credits) {
      io.println();
      io.println("The house doesn't take IOUs!");
      continue;
    }
    if (!(await io.readYesNo("\r\nReady to spin the wheel (Y/N)? "))) continue;

    io.println();
    io.println("Spinning the wheel...");
    io.println();
    if (Math.random() < WIN_CHANCE) {
      credits = Math.min(CAP, credits + bet);
      peak.credits = Math.max(peak.credits, credits);
      io.println(paint(ROLE.good, `Winner! You won ${bet} Credits...`));
    } else {
      credits -= bet;
      io.println(paint(ROLE.bad, `Bust! You lost ${bet} Credits...`));
    }

    if (credits < 1) continue; // the top of the loop offers a fresh stake
    if (!(await io.readYesNo("\r\nAgain (Y/N)? "))) return;
  }
}
