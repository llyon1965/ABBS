// Ported from GAMES_128_1.bas lines 13035-13260 ("Invalid #" - the
// original's own menu label for it, line 363: "iNVALID #"). A number-
// guessing game: the computer picks 1-100, the caller gets 7 guesses,
// and instead of "higher/lower" gets 1-7 STARS based on how close the
// guess was.
//
// Chosen as the pilot for the async input layer (see engine.ts) because
// it uses NONE of the original's real credit system (V) - several other
// games in this file do (the slot machine, the gambling game), and
// porting one of those first would have reopened the "no credits
// anywhere" decision already made for "D - Downloads".
//
// Star-distance mapping, traced directly from the BASIC's fall-through
// GOTO structure (lines 13140-13210, each unjumped line prints one more
// "*" as execution falls through it):
//   distance >= 64          -> 1 star
//   32 <= distance < 64     -> 2 stars
//   16 <= distance < 32     -> 3 stars
//    8 <= distance < 16     -> 4 stars
//    4 <= distance < 8      -> 5 stars
//    2 <= distance < 4      -> 6 stars
//    0 <= distance < 2      -> 7 stars (i.e. off by 0 or 1)
//
// Exit condition, traced from line 13120 (GOSUB 930 then "IF FL THEN
// RETURN"): the original's generic number-parser sets FL (fail) on an
// EMPTY or non-numeric line, and the game exits immediately in that
// case - so leaving a guess blank quits the game, the same "blank line
// aborts" convention used throughout the original BBS. There is no
// explicit "play again? (Y/N)" - after a win OR running out of guesses,
// the original just loops straight into a fresh round (GOTO 13095),
// forever, until the caller quits that way. Reproduced exactly as-is.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Invalid #";
export const DESCRIPTION =
  "Guess my number from 1-100 in 7 tries - stars show how close you are.";

const RANGE = 100;
const MAX_GUESSES = 7;

function starsForDistance(distance: number): number {
  if (distance >= 64) return 1;
  if (distance >= 32) return 2;
  if (distance >= 16) return 3;
  if (distance >= 8) return 4;
  if (distance >= 4) return 5;
  if (distance >= 2) return 6;
  return 7;
}

export async function run(io: GameIO): Promise<void> {
  io.println();
  const wantInstructions = await io.readYesNo("Do you want instructions (Y/N)? ");
  if (wantInstructions) {
    io.println();
    io.println(`I am thinking of a whole number from 1 to ${RANGE}.`);
    io.println("Try to guess my number. After you guess, I");
    io.println("will type one or more stars (*). The more");
    io.println("stars I type, the closer you are to my number.");
    io.println("One star (*) means far away, seven stars (*******)");
    io.println(`means really close! You get ${MAX_GUESSES} guesses.`);
  }

  for (;;) {
    const target = 1 + Math.floor(Math.random() * RANGE);
    io.println();
    io.println("OK, I am thinking of a number, start guessing.");

    let guesses = 0;
    let won = false;

    while (guesses < MAX_GUESSES) {
      const raw = (await io.readLine("\r\nYour guess> ")).trim();
      if (raw === "" || !/^\d+$/.test(raw)) {
        io.println();
        io.println("Thanks for playing!");
        return;
      }

      guesses++;
      const guess = parseInt(raw, 10);
      if (guess === target) {
        won = true;
        break;
      }
      const stars = starsForDistance(Math.abs(guess - target));
      const shown = paint(stars >= 5 ? ROLE.good : stars >= 3 ? ROLE.warn : ROLE.bad, "*".repeat(stars));
      io.print(shown);
    }

    io.println();
    if (won) {
      io.println(paint(ROLE.good, "*".repeat(38)));
      io.println();
      io.println(paint(ROLE.good, `You got it in ${guesses} guesses!!! Let's play again...`));
    } else {
      io.println(paint(ROLE.bad, `Sorry, that's ${MAX_GUESSES} guesses,`));
      io.println(`number was ${target}.`);
    }
    // No explicit "play again?" here - matches the original exactly (see
    // header comment). Loop continues into a fresh round automatically.
  }
}
