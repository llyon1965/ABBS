// Ported from GAMES_128_4.bas lines 10800-11210 ("Hurkle"). A Hurkle is
// hiding somewhere on a 10-by-10 grid (homebase 0,0); the caller has five
// tries to find it, and after each miss is told the compass direction to
// search in. As in the original (line 11060 / 11100), a found or missed
// Hurkle is followed straight away by a new round with a fresh hiding
// place - there is no "play again?" - and the way out is a blank line at a
// coordinate prompt (the original's "FL" exit).
//
// Direction hints (lines 11110-11210): "North" if the guess's Y is BELOW
// the Hurkle's, "South" if above; "East" if the guess's X is left of it,
// "West" if right. If a coordinate is right, that half of the hint is
// omitted. The original printed the words on separate lines ("Go" /
// "NORTH" / "EAST"); they are joined here ("Go NORTHEAST") as in the
// well-known published version of the game.
//
// This file's number parser (GOSUB 930 in GAMES_128_4.bas) is the variant
// that also accepts "." and "-", so decimals and negatives are valid
// guesses (they simply can never be exactly right) - see
// GameIO.readDecimal().

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Hurkle";
export const DESCRIPTION = "Find the hidden Hurkle on a 10x10 grid using compass hints.";

const GRID = 10;
const TRIES = 5;

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println(`A Hurkle is hiding on a ${GRID}`);
  io.println(`by ${GRID} grid.  Homebase`);
  io.println("on the grid is point  0,0  and");
  io.println("any gridpoint is a");
  io.println("pair of whole numbers separated");
  io.println("by a comma.  Try to");
  io.println("guess the Hurkle's gridpoint.");
  io.println(`You get ${TRIES} tries.`);
  io.println("After each try, I will tell");
  io.println("you the approximate");
  io.println("direction to go to look for the Hurkle.");

  for (;;) {
    const hurkleX = Math.floor(Math.random() * GRID);
    const hurkleY = Math.floor(Math.random() * GRID);

    let found = false;
    for (let guess = 1; guess <= TRIES; guess++) {
      io.println();
      io.println(paint(ROLE.heading, `Guess #${guess}`));
      const x = await io.readDecimal("First coordinate> ");
      if (x === null) return;
      const y = await io.readDecimal("Second coordinate> ");
      if (y === null) return;

      if (x === hurkleX && y === hurkleY) {
        io.println();
        io.println(paint(ROLE.good, `You found him in ${guess} guesses!`));
        found = true;
        break;
      }

      let direction = "";
      if (y !== hurkleY) direction += y < hurkleY ? "NORTH" : "SOUTH";
      if (x !== hurkleX) direction += x < hurkleX ? "EAST" : "WEST";
      io.println(paint(ROLE.warn, `Go ${direction}`));
    }

    if (!found) {
      io.println();
      io.println(paint(ROLE.bad, `Sorry, that's ${TRIES} guesses.`));
      io.println(`The Hurkle is at ${hurkleX},${hurkleY}`);
    }

    io.println();
    io.println("Let's play again.  Hurkle is hiding.");
  }
}
