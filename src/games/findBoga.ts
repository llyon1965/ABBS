// Ported from GAMES_128_4.bas lines 35050-36160 ("Find Boga"). A two-sided
// hide-and-seek on a grid: you choose the grid size (up to 20) and a secret
// square to hide in; the "Boga" hides in a random square. You take turns
// guessing each other's square, and after each of YOUR misses you are told
// which way the Boga lies (first coordinate: north/south, second:
// east/west). The Boga's guesses home in on you - it starts at the middle
// of the grid and steps one or two squares toward your hiding place each
// turn, moving faster when it is further off. First to guess the other's
// square wins; nine guesses each, then it's a draw.
//
// Coordinates run 0 to the grid size (line 35470), while the Boga hides
// in 0 to size-1 (line 35490) - an asymmetry in the original, kept.
//
// Deliberate differences from the original:
//   * THE NINTH GUESS WAS NEVER CHECKED. The limit test (line 35560) runs
//     after the guess counter is incremented but BEFORE the guess is
//     compared, so of nine prompted guesses only eight counted. All nine
//     are now checked.
//   * THE BOGA QUIT THE GAME. When the Boga's first coordinate stepped past
//     the edge, line 35980 jumped to 36140/36150, which ends in a bare
//     RETURN - leaving the whole game (back to the menu). That overshoot
//     cannot actually happen, since the Boga only steps toward you by no
//     more than the gap, so it is a guard here, not a game-ender.
//   * The Boga stepped 1 or 2 squares in its second coordinate but always
//     1 in the first when moving down (line 35950 used a literal 1 where
//     every other step used the step size); both directions use the step
//     size now.
//   * Coordinates must be whole numbers (the original's parser also took
//     decimals, which let you hide at 2.5 where the Boga - stepping in
//     whole numbers - could never land, making you unbeatable).

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Find Boga";
export const DESCRIPTION = "Hide-and-seek on a grid - you hunt the Boga while it hunts you.";

const MAX_GUESSES = 9;
const rand = (n: number): number => Math.floor(Math.random() * n);

/** Reads a coordinate pair, both 0..size. Null if the caller quit. */
async function askPair(
  io: GameIO,
  size: number,
  first: string,
  second: string
): Promise<[number, number] | null> {
  for (;;) {
    io.println();
    const a = await io.readNumber(first);
    if (a === null) return null;
    const b = await io.readNumber(second);
    if (b === null) return null;
    if (a <= size && b <= size) return [a, b];
  }
}

function sampleGrid(io: GameIO, size: number): void {
  io.println();
  if (size >= 10) {
    let tens = "    ";
    for (let x = 0; x <= size; x++) tens += x >= 10 ? `${Math.floor(x / 10)} ` : "  ";
    io.println(tens);
  }
  let units = "    ";
  for (let x = 0; x <= size; x++) units += `${x % 10} `;
  io.println(units);
  const stars = "* ".repeat(size + 1);
  for (let x = 0; x <= size; x++) io.println(`${String(x).padStart(2)}  ${stars}`);
}

export async function run(io: GameIO): Promise<void> {
  if (await io.readYesNo("\r\nDo you want instructions (Y/N)? ")) {
    io.println();
    io.println("The Boga is hiding on a grid");
    io.println("(you specify the length");
    io.println("and width).  Try to guess his");
    io.println("position using the hints");
    io.println("I give you.  Each guess is two");
    io.println("numbers.  Please keep");
    io.println("in mind that the Boga is also");
    io.println("searching for you!!!!");
  }

  for (;;) {
    let size = 0;
    for (;;) {
      io.println();
      io.println("How big should the grid be");
      const n = await io.readNumber("(20 maximum)> ");
      if (n === null) return;
      if (n >= 1 && n <= 20) {
        size = n;
        break;
      }
    }

    if (await io.readYesNo("\r\nWould you like a sample grid (Y/N)? ")) sampleGrid(io, size);

    const hide = await askPair(io, size, "Choose your first coordinate> ", "Choose your second coordinate> ");
    if (hide === null) return;
    const [hideX, hideY] = hide;

    io.println();
    io.println("The Boga picks his position!");
    const bogaX = rand(size);
    const bogaY = rand(size);

    // The Boga's guess: starts in the middle, then steps toward you.
    let guessX = Math.floor(size / 2);
    let guessY = Math.floor(size / 2);
    let outcome: "you" | "boga" | "none" = "none";
    let yourGuesses = 0;
    let bogaGuesses = 0;

    for (let k = 1; k <= MAX_GUESSES; k++) {
      const pair = await askPair(io, size, `Guess #${k} first> `, `Guess #${k} second> `);
      if (pair === null) return;
      const [mc, q1] = pair;
      yourGuesses++;

      if (mc === bogaX && q1 === bogaY) {
        outcome = "you";
        break;
      }

      io.println();
      io.println(`You guessed ${mc} ,${q1}`);
      const words: string[] = [];
      if (bogaX !== mc) words.push(bogaX > mc ? "SOUTH" : "NORTH");
      if (bogaY !== q1) words.push(bogaY > q1 ? "EAST" : "WEST");
      io.println(paint(ROLE.warn, `He's more to the ${words.join(" ")}`));

      io.println();
      io.println(`The Boga guesses ${guessX} ,${guessY}`);
      bogaGuesses++;
      if (guessX === hideX && guessY === hideY) {
        outcome = "boga";
        break;
      }

      // Step the guess toward your hiding place (1 square if close, else 2).
      if (guessY !== hideY) {
        const step = Math.abs(guessY - hideY) < 2 ? 1 : 2;
        guessY += guessY < hideY ? step : -step;
        if (guessY > size) guessY = Math.floor(size / 2);
      }
      if (guessX !== hideX) {
        const step = Math.abs(guessX - hideX) < 2 ? 1 : 2;
        guessX += guessX < hideX ? step : -step;
        if (guessX > size) guessX = Math.floor(size / 2);
      }
    }

    io.println();
    if (outcome === "boga") {
      io.println(paint(ROLE.bad, "The Boga guessed your position"));
      io.println(paint(ROLE.bad, `in ${bogaGuesses} guess(es)!`));
    } else if (outcome === "you") {
      io.println(paint(ROLE.good, "You guessed the Boga's position"));
      io.println(paint(ROLE.good, `in ${yourGuesses} guess(es)`));
    } else {
      io.println("You used up all of your guesses.");
    }
    io.println();
    io.println(`The Boga was at ${bogaX} ,${bogaY}`);

    if (!(await io.readYesNo("\r\nDo you want to play again (Y/N)? "))) return;
  }
}
