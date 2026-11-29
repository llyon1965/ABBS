// Ported from GAMES_128_4.bas lines 9140-10720 ("Play Cube"). The field is
// a 3x3x3 cube. You start at 1,1,1 and must reach 3,3,3, moving one square
// at a time, while the computer secretly plants FIVE land mines. Step on
// one, make an illegal move, and you lose. You may optionally wager against
// a private 500-dollar account (its own stake, NOT the BBS credit balance).
//
// The mines (lines 9470-9890) are five fixed-shape random triples. Each
// coordinate is INT(3*RND): 0, 1 or 2, where 0 is replaced by a per-
// coordinate default (3 for most, 2 for four of them, 1 for two of them).
// The defaults are deliberate: EVERY mine has at least one coordinate that
// can never be 3, so no mine can ever sit on the goal 3,3,3. Reproduced
// exactly.
//
// Deliberate differences from the original - the original's handling of
// moves and bets was badly broken:
//   * AN INFINITE LOOP. If you bet more than your bank, line 10620 says
//     "Tried to fool me; bet again" and jumps to line 9960, which re-reads
//     the SAME typed text without prompting - so it repeats forever. On a
//     shared server that would freeze everyone; here it just re-asks.
//     Wagers must also be at least 1 (the original accepted 0 and negative
//     amounts, and a negative bet reversed wins and losses).
//   * MOVE VALIDATION. The rules say you move one space in one direction
//     and may not change two numbers at once (from 1,1,2 you may go to 2,1,2
//     or 1,1,3). The code only checked SOME coordinates in SOME branches:
//     after moving +1 in the first coordinate it never checked the third at
//     all, and it never checked that a coordinate stayed >= 1, so you could
//     jump anywhere at or below your position, off the cube, or leap two
//     axes at once. Now a move must change exactly ONE coordinate by exactly
//     ONE and stay inside the cube. Backward steps are allowed (the original
//     let you go back by accident of the same bug, and it keeps the game
//     from dead-ending).
//   * MINE 4 DIED SILENTLY. Line 10410 jumped past the "bang" message (to
//     10530) unlike the other four mines, so the fourth mine ended the game
//     with no explanation. It says bang like the rest.
//   * Your position is shown after each move (the original made you keep
//     track of it yourself).
//   * A blank line quits; a non-number re-asks.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Play Cube";
export const DESCRIPTION = "Cross a 3x3x3 cube to 3,3,3 without stepping on a hidden mine.";

const rand = (n: number): number => Math.floor(Math.random() * n);

/** INT(3*RND): 0-2, where 0 becomes the given default (lines 9470-9890). */
const coord = (fallback: number): number => {
  const v = rand(3);
  return v === 0 ? fallback : v;
};

function plantMines(): number[][] {
  return [
    [coord(3), coord(2), coord(3)],
    [coord(1), coord(3), coord(3)],
    [coord(3), coord(3), coord(2)],
    [coord(3), coord(2), coord(3)],
    [coord(3), coord(1), coord(3)],
  ];
}

/** Blank quits (null); anything not a whole number of up to 3 characters
 *  re-asks. */
async function askCoord(io: GameIO, prompt: string): Promise<number | null> {
  for (;;) {
    const raw = (await io.readLine(prompt)).trim();
    if (raw === "") return null;
    if (/^-?\d{1,3}$/.test(raw) && raw.length <= 3) return parseInt(raw, 10);
    io.println("Please enter a whole number.");
  }
}

function instructions(io: GameIO): void {
  io.println();
  io.println("This is a game in which you will");
  io.println("be playing against the");
  io.println("random decision of the computer.");
  io.println("The field of play is a");
  io.println("cube of side 3.  Any of the 27");
  io.println("locations can be designated");
  io.println("by inputing three numbers");
  io.println("such as 2,3,1.  At the start,");
  io.println("you are automatically at");
  io.println("location 1,1,1.  The object of");
  io.println("the game is to get to location 3,3,3.");
  io.println("One minor detail,");
  io.println("the computer will pick, at random,");
  io.println("5 locations at which");
  io.println("it will plant land mines.  If you hit");
  io.println("one of these locations");
  io.println("you lose.");
  io.println();
  io.println("One other detail, you may move");
  io.println("only one space");
  io.println("in one direction each move.");
  io.println("For example: from 1,1,2 you");
  io.println("may  move to 2,1,2 or 1,1,3.");
  io.println("You may not change");
  io.println("two of the numbers on the same move.");
  io.println("If you make an illegal");
  io.println("move, you lose and the computer takes");
  io.println("the money you may");
  io.println("have bet on that round.");
  io.println();
  io.println("When stating the amount of a wager,");
  io.println("print only the number");
  io.println("of dollars (example: 250).  You are");
  io.println("automatically started with a");
  io.println("500 dollar account.");
  io.println();
  io.println("Good luck!");
}

export async function run(io: GameIO): Promise<void> {
  if (await io.readYesNo("\r\nDo you want to see the instructions? ")) instructions(io);

  let bank = 500;

  for (;;) {
    const mines = plantMines();

    let bet = 0;
    const wagering = await io.readYesNo("\r\nDo you want to make a wager? ");
    if (wagering) {
      for (;;) {
        io.println();
        const amount = await io.readNumber("How much> ");
        if (amount === null) return;
        if (amount > bank) {
          io.println("Tried to fool me; bet again");
        } else if (amount < 1) {
          io.println("The smallest bet is 1 dollar; bet again");
        } else {
          bet = amount;
          break;
        }
      }
    }

    let pos = [1, 1, 1];
    let won = false;
    io.println();
    io.println("It's your move");

    for (;;) {
      const x = await askCoord(io, "Enter first coordinate> ");
      if (x === null) return;
      const y = await askCoord(io, "Enter second coordinate> ");
      if (y === null) return;
      const z = await askCoord(io, "Enter third coordinate> ");
      if (z === null) return;
      const target = [x, y, z];

      const inside = target.every((v) => v >= 1 && v <= 3);
      const diffs = target.map((v, i) => v - pos[i]);
      const moved = diffs.filter((d) => d !== 0);
      const oneStep = moved.length === 1 && Math.abs(moved[0]) === 1;

      if (!inside || !oneStep) {
        io.println();
        io.println(paint(ROLE.bad, "Illegal move.  You lose!"));
        break;
      }

      pos = target;
      if (pos[0] === 3 && pos[1] === 3 && pos[2] === 3) {
        won = true;
        break;
      }
      if (mines.some((m) => m[0] === pos[0] && m[1] === pos[1] && m[2] === pos[2])) {
        io.println(paint(ROLE.bad, "******bang******"));
        io.println();
        io.println(paint(ROLE.bad, "You lose"));
        break;
      }
      io.println();
      io.println(`You are at ${pos[0]},${pos[1]},${pos[2]}`);
      io.println("Next move");
    }

    if (won) {
      io.println();
      io.println(paint(ROLE.good, "Congratulations"));
    }

    if (wagering) {
      const after = won ? bank + bet : bank - bet;
      if (after <= 0) {
        io.println();
        io.println(paint(ROLE.bad, "You bust"));
        io.println();
        io.println("Tough luck");
        io.println();
        io.println(`Goodbye ${io.playerName}`);
        return;
      }
      bank = after;
      io.println();
      io.println(`You now have ${bank} dollars.`);
    }

    if (!(await io.readYesNo("\r\nDo you want to try again (Y/N)? "))) {
      io.println();
      io.println("Tough luck");
      io.println();
      io.println(`Goodbye ${io.playerName}`);
      return;
    }
  }
}
