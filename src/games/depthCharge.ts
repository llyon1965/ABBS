// Ported from GAMES_128_3.bas lines 8025-8170 ("Depth Charge"). The caller
// is a destroyer captain hunting a submarine hidden somewhere in a 3-D
// search area. Each shot is a trio of coordinates (two surface coordinates
// plus a depth); sonar reports which way the sub is from the shot. The
// number of shots is the binary search bound: floor(log2(size)) + 1 (line
// 8030), so a smart caller can always find it by halving the space.
//
// Coordinates run 0 to size-1 (line 8075: INT(G*RND(1))). "NORTH" means the
// second surface coordinate is too large, "EAST" that the first is (lines
// 8130-8145); "TOO LOW" means the depth is too large (line 8155). Sonar's
// original wording printed each word on its own line; here they are joined
// on one ("Sonar reports shot was NORTH EAST AND TOO LOW.") since that is
// how the pieces were clearly meant to read.
//
// After a game the original asks "Another game (Y/N)?" - and then ALSO
// "Are you sure (Y/N)?" (line 8110 calls the generic confirm routine GOSUB
// 76 on top of its own prompt); one prompt is used here. A new game keeps
// the same search size, as in the original.
//
// Deliberate differences: a blank line still quits, but a non-number no
// longer crashes (the original took VAL() of the search size, so a letter
// gave 0 and LOG(0) is a BASIC error) - anything that isn't a whole number
// just re-asks.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Depth Charge";
export const DESCRIPTION = "Hunt an enemy submarine in a 3-D search area - sonar points the way.";

const MAX_SIZE = 999;

function randomBelow(n: number): number {
  return Math.floor(Math.random() * n);
}

/** Returns null on a blank line (quit). Re-asks on anything that isn't a
 *  whole number of up to 3 characters (a leading minus is allowed, as the
 *  original's VAL() did). */
async function askCoordinate(io: GameIO, prompt: string): Promise<number | null> {
  for (;;) {
    const raw = (await io.readLine(prompt)).trim();
    if (raw === "") return null;
    if (/^-?\d{1,3}$/.test(raw) && raw.length <= 3) return parseInt(raw, 10);
    io.println("Please enter a whole number.");
  }
}

export async function run(io: GameIO): Promise<void> {
  let size = 0;
  for (;;) {
    io.println();
    const raw = (await io.readLine("Dimension of search area> ")).trim();
    if (raw === "") return;
    if (/^\d{1,3}$/.test(raw) && parseInt(raw, 10) >= 1) {
      size = parseInt(raw, 10);
      break;
    }
    io.println(`Please enter a whole number from 1 to ${MAX_SIZE}.`);
  }

  const shots = Math.floor(Math.log2(size)) + 1;

  io.println();
  io.println("You are the captain of the destroyer USS");
  io.println("Computer.  An enemy sub has been causing");
  io.println("you trouble.  Your mission is to destroy");
  io.println(`it.  You have ${shots} shots.  Specify depth`);
  io.println("charge explosion point with a trio of");
  io.println("numbers -- the first two are the surface");
  io.println("coordinates; the third is the depth.");

  for (;;) {
    io.println();
    io.println("Good luck!");
    const subX = randomBelow(size);
    const subY = randomBelow(size);
    const subDepth = randomBelow(size);

    let found = false;
    for (let trial = 1; trial <= shots; trial++) {
      io.println();
      io.println(paint(ROLE.heading, `Trial #${trial}`));
      const x = await askCoordinate(io, "1st Coordinate> ");
      if (x === null) return;
      const y = await askCoordinate(io, "2nd Coordinate> ");
      if (y === null) return;
      const depth = await askCoordinate(io, "3rd Coordinate> ");
      if (depth === null) return;

      if (x === subX && y === subY && depth === subDepth) {
        io.println();
        io.println(paint(ROLE.good, `B O O M ! !  You found it in ${trial} tries!`));
        found = true;
        break;
      }

      const words: string[] = [];
      if (y > subY) words.push("NORTH");
      if (y < subY) words.push("SOUTH");
      if (x > subX) words.push("EAST");
      if (x < subX) words.push("WEST");
      if (words.length > 0) words.push("AND");
      if (depth > subDepth) words.push("TOO LOW.");
      else if (depth < subDepth) words.push("TOO HIGH.");
      else words.push("DEPTH OK.");
      io.println();
      io.println(paint(ROLE.warn, `Sonar reports shot was ${words.join(" ")}`));
    }

    if (!found) {
      io.println();
      io.println(paint(ROLE.bad, "You have been torpedoed!  Abandon ship!"));
      io.println(`The submarine was at ${subX}, ${subY}, ${subDepth}`);
    }

    if (!(await io.readYesNo("\r\nAnother game (Y/N)? "))) {
      io.println("OK.  Hope you enjoyed yourself.");
      return;
    }
  }
}
