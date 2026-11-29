// Ported from GAMES_128_1.bas lines 6700-6770 ("How Long" - a time/speed/
// distance exercise). A car and a train cover the same trip; the car is
// faster and takes a given number of hours LESS. The caller works out how
// long the car takes.
//
// The maths, traced from line 6730: both cover the same distance, so
//     carMph * t = trainMph * (t + hoursLess)
//     t = hoursLess * trainMph / (carMph - trainMph)
// Random ranges (line 6705): car 40-64 mph, hours-less 5-19, train 20-38
// mph - so the car is always at least 2 mph faster and the divisor is
// never zero. An answer within 5% counts as good.
//
// Deliberate difference: the original's percent-error is
// |correct - guess| * 100 / guess, so a guess of 0 is a division by zero
// (a BASIC error that would halt the program). A 0 answer just re-asks.
// As in the original, answers must be whole numbers (the digits-only
// parser at GOSUB 930), and a blank/non-numeric answer quits.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "How Long";
export const DESCRIPTION = "A time/speed/distance puzzle - how long does the car's trip take?";

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("Time - Speed Distance Exercise");

  for (;;) {
    const carMph = 40 + Math.floor(Math.random() * 25); // INT(25*RND)+40
    const hoursLess = 5 + Math.floor(Math.random() * 15); // INT(15*RND)+5
    const trainMph = 20 + Math.floor(Math.random() * 19); // INT(19*RND)+20

    io.println();
    io.println(`A car traveling ${carMph} MPH can make`);
    io.println(`a certain trip in ${hoursLess} hours less`);
    io.println(`than a train traveling at ${trainMph} MPH.`);
    io.println();
    io.println("How long does the trip take by car (whole hours)?");

    let guess: number | null = null;
    for (;;) {
      guess = await io.readNumber("> ");
      if (guess === null) return; // blank/non-numeric: quit
      if (guess > 0) break;
      io.println("Please enter a whole number of hours greater than zero.");
    }

    const correct = (hoursLess * trainMph) / (carMph - trainMph);
    const percentOff = Math.floor(Math.abs(((correct - guess) * 100) / guess) + 0.5);

    io.println();
    if (percentOff <= 5) {
      io.println(paint(ROLE.good, `Good!  Answer was within ${percentOff} percent.`));
    } else {
      io.println(paint(ROLE.bad, `Sorry.  You were off by ${percentOff} percent.`));
    }
    io.println();
    io.println(`Correct answer is ${correct.toFixed(2)} hours.`);

    if (!(await io.readYesNo("\r\nAgain (Y/N)? "))) return;
  }
}
