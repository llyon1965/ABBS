// Ported from GAMES_128_1.bas lines 6400-6560 ("Estimate"). A ball is
// thrown straight up at a random speed; the caller estimates three things.
// Using g = 10 m/s^2 (lines 6410-6430):
//   1. how high it goes           = 0.05 * K^2 metres
//   2. how long until it returns  = K / 5 seconds
//   3. its velocity after O sec   = K - 10 * O   (negative once it is falling)
// An answer within 15% of the truth is "close enough" and scores a point
// (line 6535). The game is one pass of three questions and reports "N right
// out of 3".
//
// As in the original (line 6510, "IF FL THEN RETURN" returning to the
// caller of the question), a blank or non-numeric answer does NOT quit -
// it just skips that question and the game moves on.
//
// Deliberate differences: the original's answer parser (GOSUB 930)
// accepts only whole, positive numbers, but the true answers are usually
// fractional (a throw at 7 m/s peaks at 2.45 m) and question 3 is often
// negative - so most problems had no possible correct answer. This port
// accepts decimals and a leading minus. It also re-picks the time in
// question 3 if the true velocity would be exactly 0 (the original
// special-cased that by jumping out to print the tally early, which then
// printed it a second time).

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Estimate";
export const DESCRIPTION = "Estimate a thrown ball's height, flight time and speed.";

const TOLERANCE = 0.15;

function fmt(n: number): string {
  return String(Number(n.toFixed(2)));
}

/** Returns true if the estimate was close enough. */
async function ask(io: GameIO, prompt: string, correct: number): Promise<boolean> {
  const raw = (await io.readLine(prompt)).trim();
  const valid = raw.length <= 12 && /^-?\d+(\.\d+)?$/.test(raw);

  let close = false;
  io.println();
  if (!valid) {
    io.println("(Skipping that one.)");
  } else if (Math.abs((Number(raw) - correct) / correct) < TOLERANCE) {
    io.println(paint(ROLE.good, "Close enough."));
    close = true;
  } else {
    io.println(paint(ROLE.bad, "Not even close...."));
  }
  io.println(`Correct answer is ${fmt(correct)}`);
  return close;
}

export async function run(io: GameIO): Promise<void> {
  let right = 0;

  const k = 5 + Math.floor(Math.random() * 35); // 5..39 m/s
  io.println();
  io.println(`A ball is thrown upwards at ${k}`);
  io.println("meters per second.");

  io.println();
  if (await ask(io, "How high will it go (meters)> ", 0.05 * k * k)) right++;

  io.println();
  if (await ask(io, "How long until it returns (seconds)> ", k / 5)) right++;

  let seconds = 0;
  let velocity = 0;
  do {
    seconds = 1 + Math.floor(2 * k * Math.random()) / 10;
    velocity = k - 10 * seconds;
  } while (Math.abs(velocity) < 1e-9);

  io.println();
  io.println("What will its velocity be after");
  io.println(`${seconds.toFixed(1)} seconds (negative if falling)`);
  if (await ask(io, "> ", velocity)) right++;

  io.println();
  io.println(paint(right >= 2 ? ROLE.good : ROLE.warn, `${right} right out of 3.`));
}
