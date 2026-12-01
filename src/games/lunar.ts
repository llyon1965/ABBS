// Ported from GAMES_128_3.bas lines 10020-10275 ("Lunar") - the classic
// "Lunar Lander" simulation. The caller sets the retro-rocket burn rate
// (pounds of fuel per second) every 10 seconds and tries to touch down
// gently from 120 miles up.
//
// The physics is the standard one-dimensional rocket model, with the
// exhaust integral truncated to five terms (lines 10260-10265):
//     Q = S*K/M   (fraction of the mass burned in a step of S seconds)
//     V' = V + G*S + Z*(-Q - Q^2/2 - Q^3/3 - Q^4/4 - Q^5/5)
//     A' = A - G*S^2/2 - V*S + Z*S*(Q/2 + Q^2/6 + Q^3/12 + Q^4/20 + Q^5/30)
// with G = 0.001 miles/sec^2 (moon gravity), Z = 1.8 miles/sec (exhaust
// speed), 16,500 lb of empty capsule and 16,500 lb of fuel. Velocity is
// positive DOWNWARD, in miles per second (x 3600 = mph).
//
// Control flow, traced from the GOTO web:
//   * Each burn-rate entry runs for up to 10 seconds, in one step unless
//     the fuel runs out first (line 10130) or the capsule would reverse
//     direction mid-step, in which case a shorter step to the moment of
//     reversal is taken (lines 10235-10255).
//   * If a step would go through the surface (altitude <= 0), an
//     iteration (lines 10220-10230) homes in on the exact touchdown time.
//   * If the fuel runs out, the capsule free-falls the rest of the way
//     (lines 10155-10160).
//   * Impact speed: <= 1.2 mph perfect, <= 10 good, <= 60 crash with
//     survivors stranded, above that a new crater.
//
// Deliberate differences from the original:
//   * SAFETY GUARDS. The touchdown iteration and the main loop are
//     numerical; on the C128 a bad value (square root of a negative,
//     division by zero) raises a BASIC error, but in JavaScript it
//     silently becomes NaN - and a loop whose exit test is a comparison
//     with NaN never exits. Here that would block Node's single thread and
//     freeze the server for EVERY caller. The loops are therefore capped
//     and a non-finite value ends the flight as a crash.
//   * A burn rate over 200 is refused ("Not possible") instead of
//     accepted - the instructions say 0 to 200, and huge burns push the
//     truncated series far outside the range where it is accurate.
//   * The original's "Good luck" line (line 10075) sets its text but never
//     prints it (no GOSUB 66 before the next statement overwrites it); it
//     is printed.
//   * As elsewhere, a blank or non-numeric burn rate quits the game.

import { GameIO } from "./engine";
import { gauge, paint, ROLE } from "../screen";

export const NAME = "Lunar";
export const DESCRIPTION = "Land an Apollo capsule - set the retro-rocket burn rate every 10 seconds.";

const GRAVITY = 1e-3;
const EXHAUST = 1.8;
const DRY_WEIGHT = 16500;
const MAX_BURN = 200;
const MAX_FLIGHT_STEPS = 100000;
const MAX_TOUCHDOWN_STEPS = 500;

interface Craft {
  time: number;
  alt: number; // miles
  vel: number; // miles/second, positive = down
  mass: number; // pounds, including fuel
}

function fmt(n: number): string {
  return Number.isFinite(n) ? String(Number(n.toFixed(2))) : "?";
}

/** Where the craft would be after burning at rate k for s seconds. */
function project(c: Craft, s: number, k: number): { alt: number; vel: number } {
  const q = (s * k) / c.mass;
  const vel =
    c.vel +
    GRAVITY * s +
    EXHAUST * (-q - Math.pow(q, 2) / 2 - Math.pow(q, 3) / 3 - Math.pow(q, 4) / 4 - Math.pow(q, 5) / 5);
  const alt =
    c.alt -
    (GRAVITY * s * s) / 2 -
    c.vel * s +
    EXHAUST *
      s *
      (q / 2 + Math.pow(q, 2) / 6 + Math.pow(q, 3) / 12 + Math.pow(q, 4) / 20 + Math.pow(q, 5) / 30);
  return { alt, vel };
}

function advance(c: Craft, s: number, k: number, next: { alt: number; vel: number }): void {
  c.time += s;
  c.mass -= s * k;
  c.alt = next.alt;
  c.vel = next.vel;
}

/** Lines 10220-10230: converge on the exact moment of touchdown. */
function touchdown(c: Craft, firstStep: number, k: number): void {
  let s = firstStep;
  for (let i = 0; i < MAX_TOUCHDOWN_STEPS; i++) {
    if (s < 5e-3) return;
    const d = c.vel + Math.sqrt(c.vel * c.vel + 2 * c.alt * (GRAVITY - (EXHAUST * k) / c.mass));
    s = (2 * c.alt) / d;
    advance(c, s, k, project(c, s, k));
    if (!Number.isFinite(s) || !Number.isFinite(c.vel) || !Number.isFinite(c.alt)) return;
  }
}

/** Lines 10155-10160: out of fuel - free fall the remaining distance. */
function freeFall(c: Craft): void {
  const s = (-c.vel + Math.sqrt(c.vel * c.vel + 2 * c.alt * GRAVITY)) / GRAVITY;
  c.vel += GRAVITY * s;
  c.time += s;
}

function report(io: GameIO, c: Craft): void {
  const mph = Number.isFinite(c.vel) ? 3600 * c.vel : 9999; // a broken run is a crash
  io.println();
  io.println(paint(ROLE.heading, `On moon at ${fmt(c.time)} seconds - impact velocity ${fmt(mph)} mph`));
  if (mph <= 1.2) {
    io.println(paint(ROLE.good, "Perfect landing!"));
  } else if (mph <= 10) {
    io.println(paint(ROLE.good, "Good landing (could be better)"));
  } else if (mph > 60) {
    io.println(paint(ROLE.bad, "Sorry there were no survivors."));
    io.println(paint(ROLE.bad, "You blew it!"));
    io.println(paint(ROLE.bad, `In fact, you blasted a new lunar crater ${fmt(mph * 0.277)} feet deep!`));
  } else {
    io.println(paint(ROLE.warn, "Craft damage... You're stranded here"));
    io.println(paint(ROLE.warn, "until a rescue party arrives."));
    io.println(paint(ROLE.warn, "Hope you have enough oxygen!"));
  }
  // A real landing (10 MPH or less) goes on the high scores: the softer the better.
  if (mph <= 10) io.reportScore("lunar", mph);
}

/** One descent. Returns false if the caller quit. */
async function fly(io: GameIO): Promise<boolean> {
  const c: Craft = { time: 0, alt: 120, vel: 1, mass: 33000 };
  io.println();
  io.println("SEC   MI + FT    MPH   LB FUEL   RATE");

  let burn = 0;
  let remaining = 0; // seconds left in the current 10-second burn
  let needInput = true;

  for (let steps = 0; steps < MAX_FLIGHT_STEPS; steps++) {
    if (needInput) {
      const miles = Math.floor(c.alt);
      const feet = Math.floor(5280 * (c.alt - miles));
      const line =
        `${fmt(c.time)}   ${miles}    ${feet}   ${Math.floor(3600 * c.vel)}   ` +
        `${fmt(c.mass - DRY_WEIGHT)} ${gauge(c.mass - DRY_WEIGHT, 16500, 8)}  > `;
      const k = await io.readNumber(line);
      if (k === null || k > 99999) return false;
      if (k > MAX_BURN) {
        io.println(`Not possible - the burn rate is 0 to ${MAX_BURN}.`);
        continue;
      }
      burn = k;
      remaining = 10;
      needInput = false;
    }

    if (!Number.isFinite(c.alt + c.vel + c.mass + remaining)) break; // numerical failure

    if (c.mass - DRY_WEIGHT < 1e-3) {
      io.println();
      io.println(paint(ROLE.warn, `Fuel out at ${fmt(c.time)} seconds`));
      freeFall(c);
      report(io, c);
      return true;
    }
    if (remaining < 1e-3) {
      needInput = true;
      continue;
    }

    let s = remaining;
    if (!(c.mass >= DRY_WEIGHT + s * burn)) s = (c.mass - DRY_WEIGHT) / burn;
    let next = project(c, s, burn);
    if (next.alt <= 0) {
      touchdown(c, s, burn);
      report(io, c);
      return true;
    }

    if (c.vel > 0 && next.vel < 0) {
      // The burn would reverse the capsule's direction inside this step:
      // step only as far as the reversal.
      const w = (1 - (c.mass * GRAVITY) / (EXHAUST * burn)) / 2;
      s = (c.mass * c.vel) / (EXHAUST * burn * (w + Math.sqrt(w * w + c.vel / EXHAUST))) + 0.05;
      next = project(c, s, burn);
      if (next.alt <= 0) {
        touchdown(c, s, burn);
        report(io, c);
        return true;
      }
    }

    advance(c, s, burn, next);
    remaining -= s;
  }

  // Only reachable if the numbers went non-finite or the step cap was hit.
  c.vel = 1;
  report(io, c);
  return true;
}

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("This is a computer simulation of an");
  io.println("Apollo lunar landing capsule.");
  io.println();
  io.println("The on-board computer has failed (it");
  io.println("was made by Xerox) so you have");
  io.println("to land the capsule manually.");

  for (;;) {
    io.println();
    io.println("Set burn rate of retro rockets to any");
    io.println("value between 0 (free fall)");
    io.println("and 200 (maximum burn) pounds per second.");
    io.println("Set new burn rate every 10 seconds.");
    io.println();
    io.println("Capsule weight 32,500 lbs; fuel weight");
    io.println("16,500 lbs.");
    io.println();
    io.println(`Good luck, ${io.playerName}`);

    if (!(await fly(io))) return;

    if (!(await io.readYesNo("\r\nTry again (Y/N)? "))) {
      io.println();
      io.println("OK, then have a happy day.");
      return;
    }
  }
}
