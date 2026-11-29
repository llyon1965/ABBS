// Ported from GAMES_128_2.bas lines 6080-6460 ("Man-Eating Rabbit"). You are
// dropped into a circular pit (radius 10, centre 0,0) with a man-eating
// rabbit. Survive ten moves and you are released. You and the rabbit each
// move one grid step at a time: you choose an angle (a multiple of 45
// degrees) and step one square in that direction (a diagonal counts as one
// square across and one up); the rabbit then pounces toward you at the
// nearest of the eight directions and may keep pouncing - after its k-th
// pounce it goes again with probability 1/(k+1). Land on the same square as
// the rabbit and you are eaten ("CRUNCH"); be dropped ON it and you squash it.
//
// Deliberate differences from the original:
//   * When you were directly above the rabbit (same column, higher row) it
//     did not move at all: line 6410 sets the angle to 90 and jumps to 6435,
//     skipping the move that the other three axis cases perform (line 6415
//     goes to 6360). It pounces upward like the others.
//   * If a pounce landed on you, the original only checked for it at the
//     start of your NEXT turn - so being caught on the tenth pounce counted
//     as "released". Being caught is being caught.
//   * The first rabbit position was chosen by distance from wherever the
//     variables O,K happened to be; here it is always inside the pit's
//     radius from the centre, as intended.
//   * Angles must be multiples of 45 (as before; anything else re-asks). A
//     blank line quits, and coordinates re-ask if you aim outside the pit.

import { GameIO } from "./engine";
import { gauge, paint, ROLE } from "../screen";

export const NAME = "Man-Eating Rabbit";
export const DESCRIPTION = "Dodge a pouncing rabbit in a circular pit for ten moves.";

const RADIUS = 10;
const MOVES = 10;
const DEG = Math.PI / 180;
const rand = (): number => Math.random();

/** A signed whole number of up to 3 characters; blank quits (null). */
async function askInt(io: GameIO, prompt: string): Promise<number | null> {
  for (;;) {
    const raw = (await io.readLine(prompt)).trim();
    if (raw === "") return null;
    if (/^-?\d{1,3}$/.test(raw) && raw.length <= 3) return parseInt(raw, 10);
    io.println("Please enter a whole number.");
  }
}

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("You are in a pit with");
  io.println("a man-eating rabbit.");
  io.println("The center is (0,0) and it");
  io.println("has a radius of 10.");
  io.println("If you can avoid the rabbit");
  io.println("for 10 moves you will be");
  io.println("released.  You and the rabbit");
  io.println("can move only 1 space each");
  io.println("however the rabbit can do multiple jumps.");
  io.println("You can travel at these angles");
  io.println("0,45,90,135,180,225,270,315,360");

  let rx = 0;
  let ry = 0;
  do {
    rx = Math.floor(21 * rand() - 10);
    ry = Math.floor(21 * rand() - 10);
  } while (Math.hypot(rx, ry) > RADIUS);

  let hx = 0;
  let hy = 0;
  for (;;) {
    io.println();
    io.println("1st coordinate to be dropped");
    const a = await askInt(io, "> ");
    if (a === null) return;
    io.println("2nd coordinate to be dropped");
    const b = await askInt(io, "> ");
    if (b === null) return;
    if (Math.hypot(a, b) <= RADIUS) {
      hx = a;
      hy = b;
      break;
    }
    io.println("That is outside the pit.");
  }

  if (rx === hx && ry === hy) {
    io.println();
    io.println(paint(ROLE.good, "******SQUISH******"));
    io.println(paint(ROLE.good, "The rabbit is dead!"));
    io.println(paint(ROLE.good, "You are set free!"));
    return;
  }

  for (let turn = 1; turn <= MOVES; turn++) {
    const distance = Math.hypot(rx - hx, ry - hy);
    io.println();
    io.println(`Rabbit at (${rx},${ry}) and distance ${Number(distance.toFixed(3))}`);
    io.println();
    io.println(`Turn #${turn}  Human at (${hx},${hy})  ${gauge(turn, MOVES)} ${turn}/${MOVES}`);

    // ---- your move ----
    for (;;) {
      const angle = await askInt(io, "At what angle will you run> ");
      if (angle === null) return;
      if (angle % 45 !== 0) {
        io.println("Angles are multiples of 45 degrees.");
        continue;
      }
      const diagonal = Math.abs(Math.floor(angle / 10) * 10 - angle) === 5;
      const step = diagonal ? Math.SQRT2 : 1;
      const dx = step * Math.cos(angle * DEG);
      const dy = step * Math.sin(angle * DEG);
      if (Math.hypot(hx + dx, hy + dy) > RADIUS) {
        io.println();
        io.println(paint(ROLE.error, "You can't go into a wall!!"));
        continue;
      }
      hx = Math.floor(hx + dx + 0.5);
      hy = Math.floor(hy + dy + 0.5);
      break;
    }
    io.println();
    io.println(`Human you are now at (${hx},${hy})`);

    if (rx === hx && ry === hy) {
      io.println();
      io.println(paint(ROLE.bad, "You ran right into the rabbit!"));
      io.println(paint(ROLE.bad, "**CRUNCH** Well R.I.P."));
      return;
    }

    // ---- the rabbit pounces (one or more times) ----
    let pounces = 1;
    for (;;) {
      io.println();
      io.println("The rabbit is pouncing at angle.....");
      pounces += 1;

      const dx = hx - rx;
      const dy = hy - ry;
      let b: number;
      if (dx === 0) {
        b = dy < 0 ? 270 : 90;
      } else if (dy === 0) {
        b = dx < 0 ? 180 : 0;
      } else {
        b = Math.floor(Math.atan(Math.abs(dy / dx)) / DEG);
        if (dx > 0) {
          if (dy < 0) b = 360 - b;
        } else {
          b = dy < 0 ? b + 180 : 180 - b;
        }
      }
      b = Math.floor(b / 45 + 0.5) * 45;
      io.println(String(b));

      const diagonal = Math.abs(Math.floor(b / 10) * 10 - b) === 5;
      const jump = diagonal ? 1.5 : 1;
      rx = Math.floor(rx + jump * Math.cos(b * DEG) + 0.5);
      ry = Math.floor(ry + jump * Math.sin(b * DEG) + 0.5);

      if (rx === hx && ry === hy) {
        io.println();
        io.println(paint(ROLE.bad, "**CRUNCH** Well R.I.P."));
        return;
      }
      if (Math.floor(pounces * rand() + 1) !== 1) break;
    }
  }

  io.println();
  io.println(paint(ROLE.good, "You are released!"));
}
