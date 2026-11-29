// Ported from GAMES_128_1.bas lines 11020-11840 ("Win a Number" - a Nim-
// style "battle of numbers" against the computer).
//
// The caller sets up the game: a pile size N, whether TAKING the last
// object wins (option 1) or LOSES (option 2), a minimum and maximum number
// of objects removable per turn, and who moves first. Players alternate
// removing objects. Games repeat, re-asking every option, until the caller
// enters a blank line or a pile of 0 at the pile-size prompt.
//
// The computer's strategy, traced from lines 11410-11590:
//   * Cycle length C = min + max (line 11340).
//   * "Take last wins" (X=1): if the pile is <= max, take it all and win.
//     Otherwise take (pile mod C).
//   * "Avoid last" (X=2): if the pile is <= min, it is forced to take it
//     all and loses. Otherwise take ((pile - 1) mod C).
//   * The take is then clamped into [min, max].
//
// Legality of the CALLER's move (lines 11670-11840): a move is legal when
// min <= move <= max and it doesn't exceed the pile; OR when it is smaller
// than min but takes exactly the whole remaining pile. A move of 0 is a
// forfeit ("I told you not to use zero!").
//
// Deliberate differences from the original:
//   * At "Your move>" a blank line (or, in the original, one over 3
//     characters) does a plain RETURN from the move routine - which lands
//     back in the main loop, so the COMPUTER simply moves again. That is a
//     free "pass", and it is exploitable: the computer's own follow-up move
//     from the position it just left breaks its winning strategy. Here a
//     blank line quits the game, like every other game. The 3-character
//     limit is dropped too - piles can be up to 11 digits, so moves have to
//     be able to be that long.
//   * Non-numeric text at "Your move>" was parsed by VAL() as 0 and treated
//     as a forfeit. Here only a literal 0 forfeits; text is just an
//     illegal move to re-enter.
//   * Illegal min/max combinations re-ask silently in the original; here
//     they say why.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Win a Number";
export const DESCRIPTION = "A Nim-style battle of numbers against the computer.";

/** Asks a "1 or 2" question. Blank quits (returns null); anything else that
 *  isn't 1 or 2 re-asks, as in the original. */
async function askOneOrTwo(io: GameIO, lines: string[]): Promise<1 | 2 | null> {
  for (;;) {
    io.println();
    for (const line of lines) io.println(line);
    const raw = (await io.readLine("> ")).trim();
    if (raw === "") return null;
    if (raw === "1") return 1;
    if (raw === "2") return 2;
  }
}

function computerMove(
  io: GameIO,
  pile: number,
  takeLastWins: boolean,
  min: number,
  max: number
): { pile: number; over: boolean } {
  if (takeLastWins) {
    if (pile <= max) {
      io.println(paint(ROLE.bad, `Computer takes ${pile} and wins.`));
      return { pile: 0, over: true };
    }
  } else if (pile <= min) {
    io.println(paint(ROLE.good, `Computer takes ${pile} and loses.`));
    return { pile: 0, over: true };
  }

  const cycle = min + max;
  const q = takeLastWins ? pile : pile - 1;
  let take = q % cycle;
  if (take < min) take = min;
  if (take > max) take = max;

  const remaining = pile - take;
  io.println(`Computer takes ${take} and leaves ${remaining}`);
  return { pile: remaining, over: false };
}

/** Returns null if the caller quit (blank line). */
async function callerMove(
  io: GameIO,
  pile: number,
  takeLastWins: boolean,
  min: number,
  max: number
): Promise<{ pile: number; over: boolean } | null> {
  for (;;) {
    const raw = (await io.readLine("Your move> ")).trim();
    if (raw === "") return null;
    if (!/^\d{1,11}$/.test(raw)) {
      io.println("Illegal move, reenter it!");
      continue;
    }

    const take = parseInt(raw, 10);
    if (take === 0) {
      io.println(paint(ROLE.bad, "I told you not to use zero!  Computer wins by forfeit."));
      return { pile, over: true };
    }

    const legal =
      (take >= min && take <= max && take <= pile) || (take < min && take === pile);
    if (!legal) {
      io.println("Illegal move, reenter it!");
      continue;
    }

    const remaining = pile - take;
    if (remaining === 0) {
      io.println(takeLastWins ? paint(ROLE.good, "Congratulations, you win.") : paint(ROLE.bad, "Tough luck, you lose."));
      return { pile: 0, over: true };
    }
    return { pile: remaining, over: false };
  }
}

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("This program is a 'battle of numbers'");
  io.println("game, where the computer is your");
  io.println("opponent.");
  io.println();
  io.println("The game starts with an assumed pile of");
  io.println("objects.  You and your opponent");
  io.println("alternately remove objects from the pile.");
  io.println("Winning is defined in advance as taking the");
  io.println("last object or not.  You can also");
  io.println("specify some other beginning conditions.");
  io.println("Don't use zero, however, in playing the game.");

  for (;;) {
    io.println();
    const pileSize = await io.readNumber("Enter pile size> ");
    if (pileSize === null || pileSize === 0) return;
    let pile = pileSize;

    const winOption = await askOneOrTwo(io, [
      "Enter WIN option - 1 to take last",
      "                 - 2 to avoid last",
    ]);
    if (winOption === null) return;
    const takeLastWins = winOption === 1;

    let min = 0;
    let max = 0;
    for (;;) {
      io.println();
      const minInput = await io.readNumber("Enter minimum> ");
      if (minInput === null) return;
      const maxInput = await io.readNumber("Enter maximum> ");
      if (maxInput === null) return;
      if (minInput >= 1 && minInput <= maxInput) {
        min = minInput;
        max = maxInput;
        break;
      }
      io.println("The minimum must be at least 1 and no more than the maximum.");
    }

    const startOption = await askOneOrTwo(io, [
      "Enter START option - 1 computer",
      "                   - 2 you first",
    ]);
    if (startOption === null) return;

    io.println();
    let computerTurn = startOption === 1;
    for (let over = false; !over; computerTurn = !computerTurn) {
      if (computerTurn) {
        const result = computerMove(io, pile, takeLastWins, min, max);
        pile = result.pile;
        over = result.over;
      } else {
        const result = await callerMove(io, pile, takeLastWins, min, max);
        if (result === null) return; // blank line: quit
        pile = result.pile;
        over = result.over;
      }
    }
  }
}
