// Ported from GAMES_128_3.bas lines 8200-8462 ("Speedway"). A racing game:
// name your car, choose 1-30 laps and an easy or hard version, then take
// each lap as seven track sections (straightway, sharp left curve, snaky
// S-curves, hairpin right, gentle right, medium left, easy right). For
// each section you are told a "top safe speed" and choose how fast to go;
// speeding risks hazards and crashes, and every crash costs time. Each lap
// is one mile, so a lap's speed in mph is 1 / (lap time in hours).
//
// Traced rules (lines 8306-8462):
//   * The top safe speed for a section is (0-6 + F)*10, where F is the
//     section's own number (13, 4, 3, 2, 9, 8, 10).
//   * Only if your speed exceeds (safe - a random 0-9) does anything
//     happen. Then a hazard roll of 1-11: 1 a gouge, 2 a car cuts in, 3
//     brake failure, 4 a car spins out; 5-11 no hazard. Each hazard is
//     avoided unless your speed/safe ratio exceeds a threshold (1.5, 1.4,
//     1.2, 1.1), in which case you are "going too fast to stop" and crash.
//     Brake failure that is survived costs 2-16 seconds.
//   * Roll 4-11 ALSO triggers the ordinary crash check: ratio over 1.95 is
//     a crash for sure; on the HARD version any check is a crash; on the
//     EASY version over 1.6 is a minor crash, under 1.3 a 1-in-6 minor
//     crash, and in between nothing.
//   * A serious crash ends the race (three of four outcomes); the fourth
//     ("totalled but you walk away") continues, and falls into the easy
//     version's minor-crash test. A minor crash costs 2-16 seconds.
//   * At the end (or after a serious crash) your completed laps are
//     summarised.
//
// Deliberate differences from the original:
//   * Line 8242 adds the lap's time penalty (QT/3600) INSIDE the loop over
//     the seven sections, so every penalty second was counted seven times.
//     It is counted once.
//   * The "coats of paint" crash message uses a variable that is only set
//     on the first such crash (a leftover of the original's variable-
//     sharing); kept, since it is harmless.
//   * A blank line at a prompt quits, as elsewhere. Speeds must be whole
//     numbers from 1 to 999 (the original took VAL() of the text, so
//     letters gave 0 and re-asked, and a minus sign gave negative time).
//   * The car name is not run through the BBS bad-word filter (it is only
//     ever shown back to the player who typed it).
//   * Two grammar fixes ("your alive" -> "you're alive").

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";
import { sanitizeSingleLine } from "../textSafety";

export const NAME = "Speedway";
export const DESCRIPTION = "Race your car around the track - go fast, but not too fast.";

const SECTIONS: Array<[string, number]> = [
  ["STRAIGHTWAY", 13],
  ["SHARP LEFT CURVE", 4],
  ["SNAKY S-CURVES", 3],
  ["HAIRPIN RIGHT TURN", 2],
  ["GENTLE RIGHT TURN", 9],
  ["MEDIUM LEFT TURN", 8],
  ["EASY RIGHT TURN", 10],
];

const rand = (n: number): number => Math.floor(Math.random() * n);
const dashes = "-".repeat(38);

function fmt(n: number): string {
  return Number.isFinite(n) ? String(Number(n.toFixed(2))) : "?";
}

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("We're here at the tracks.  This is the");
  io.println("fastest, strangest race in the world.");
  io.println();
  io.println("What kind of car are you driving?");
  const rawCar = (await io.readLine("-=> ")).trim();
  if (rawCar === "") return;
  const car = sanitizeSingleLine(rawCar).slice(0, 30);

  let laps = 0;
  for (;;) {
    io.println();
    io.println("How many laps (1-30) will you do?");
    const raw = (await io.readLine("-=> ")).trim();
    if (raw === "") return;
    if (/^\d{1,3}$/.test(raw) && parseInt(raw, 10) >= 1 && parseInt(raw, 10) <= 30) {
      laps = parseInt(raw, 10);
      break;
    }
  }

  io.println();
  const hard = await io.readYesNo("Do you want the hard version (Y/N)? ");
  io.println();
  io.println(`Ok, ${io.playerName}`);
  io.println(`Start your ${car} and`);
  await io.readLine("Hit return when ready for a challenge> ");

  let penalty = 0; // seconds lost this lap
  let crashes = 0;
  let coats = 0;
  const lapHours: number[] = [];
  let lapSpeeds: number[] = [];

  const minorCrash = (): void => {
    io.println();
    io.println(paint(ROLE.bad, "...SCREEECHHH.....CRASH!!!!"));
    const r = 1 + rand(3);
    if (r === 1) {
      io.println();
      io.println("Leaving lots of metal on asphalt");
    } else {
      if (r === 2) {
        if (crashes < 1) coats = 2;
        crashes++;
        io.println();
        io.println(`${coats} coats of paint won't hurt.`);
      }
      io.println("Another of those and you're in trouble.");
    }
    crashes++;
    const seconds = rand(15) + 2;
    io.println();
    io.println(paint(ROLE.warn, `It costs you ${seconds} seconds.`));
    penalty += seconds;
  };

  /** The easy version's crash test (lines 8358-8366). */
  const easyCrashTest = (ratio: number): void => {
    if (ratio > 1.6) minorCrash();
    else if (ratio < 1.3 && rand(6) === 2) minorCrash();
  };

  /** A serious crash (lines 8338-8354). Returns true if the race is over. */
  const seriousCrash = (ratio: number): boolean => {
    io.println();
    io.println(paint(ROLE.bad, "Nooo....SCREEECHHH.....CRASH!!!!"));
    const r = 1 + rand(4);
    if (r === 1) {
      io.println();
      io.println(paint(ROLE.bad, "You disintegrate into a wall of fire!"));
      return true;
    }
    if (r === 2) {
      io.println();
      io.println(paint(ROLE.bad, "You are a burned smear on the track"));
      return true;
    }
    if (r === 3) {
      io.println();
      io.println(paint(ROLE.bad, "You break every bone but you're alive"));
      return true;
    }
    io.println();
    io.println("Your car is totalled but you walk away!");
    easyCrashTest(ratio);
    return false;
  };

  /** Returns { roll, over }. */
  const hazard = (ratio: number): { roll: number; over: boolean } => {
    const roll = 1 + rand(11);
    let tooFast = false;
    if (roll === 1) {
      io.println();
      io.println(paint(ROLE.warn, "You see a deep gouge in the track..."));
      if (ratio > 1.5) tooFast = true;
      else io.println("But you drive around it");
    } else if (roll === 2) {
      io.println();
      io.println(paint(ROLE.warn, "Another driver cuts right in front of you...."));
      if (ratio > 1.4) tooFast = true;
      else io.println("But you drive around him");
    } else if (roll === 3) {
      io.println();
      io.println(paint(ROLE.warn, "You notice your brakes have failed.."));
      if (ratio > 1.2) tooFast = true;
      else {
        io.println("But you glide into the pits.");
        const seconds = rand(15) + 2;
        io.println();
        io.println(`It costs you ${seconds} seconds.`);
        penalty += seconds;
      }
    } else if (roll === 4) {
      io.println();
      io.println(paint(ROLE.warn, "A nearby car spins out of control..."));
      if (ratio > 1.1) tooFast = true;
      else io.println("But you drive around it.");
    }
    if (tooFast) {
      io.println();
      io.println(paint(ROLE.bad, "And you are going too fast to stop!"));
      return { roll, over: seriousCrash(ratio) };
    }
    return { roll, over: false };
  };

  /** One track section. */
  const section = async (name: string, f: number): Promise<"ok" | "over" | "quit"> => {
    const safe = (rand(7) + f) * 10;
    io.println();
    io.println(paint(ROLE.heading, `You're in the ${name}`));
    io.println();
    io.println(`The top safe speed here is ${paint(ROLE.key, String(safe))}`);

    let speed = 0;
    for (;;) {
      const raw = (await io.readLine("How fast do you want to go> ")).trim();
      if (raw === "") return "quit";
      if (/^\d{1,3}$/.test(raw) && parseInt(raw, 10) > 0) {
        speed = parseInt(raw, 10);
        break;
      }
      io.println("Please enter a speed from 1 to 999.");
    }
    lapSpeeds.push(speed);

    const wobble = rand(10);
    if (speed > safe - wobble) {
      const ratio = speed / safe;
      const h = hazard(ratio);
      if (h.over) return "over";
      if (h.roll >= 4) {
        if (ratio > 1.95 || hard) {
          if (seriousCrash(ratio)) return "over";
        } else {
          easyCrashTest(ratio);
        }
      }
    }
    return "ok";
  };

  const stats = (g: number): void => {
    if (g === 1) return; // crashed in the first lap: nothing completed
    io.println();
    io.println(paint(ROLE.heading, `Stats for ${car}`));
    io.println(`Driven by ${io.playerName}`);
    io.println();
    io.println("Lap            mph");
    io.println();
    let totalHours = 0;
    for (let j = 1; j <= g - 1; j++) {
      io.println(`${j}            ${fmt(1 / lapHours[j - 1])}`);
      totalHours += lapHours[j - 1];
    }
    io.println();
    io.println(`Total laps: ${g - 1}`);
    io.println(`Average overall speed ${fmt((g - 1) / totalHours)} MPH`);
    if (crashes > 0) {
      io.println();
      io.println(`But you crashed ${crashes} times.`);
    }
    io.println(dashes);
  };

  for (let g = 1; g <= laps + 1; g++) {
    io.println();
    io.println(dashes);
    if (g <= laps) {
      io.println();
      io.println(paint(ROLE.heading, `** You're now starting lap number ${g} **`));
      if (g === laps) io.println("      This is your final lap!!");
    }
    if (g >= 2) {
      let rc = penalty / 3600;
      for (const s of lapSpeeds) rc += 1 / s / 7;
      io.println();
      io.println(`Average speed last lap was ${fmt(1 / rc)} MPH`);
      lapHours.push(rc);
      penalty = 0;
    }
    if (g === laps + 1) {
      stats(g);
      // A full race finished: its overall average speed goes on the high scores.
      const hours = lapHours.reduce((a, b) => a + b, 0);
      if (hours > 0) io.reportScore("speedway", laps / hours);
      return;
    }

    io.println();
    io.println(dashes);
    lapSpeeds = [];
    for (const [name, f] of SECTIONS) {
      const result = await section(name, f);
      if (result === "quit") return;
      if (result === "over") {
        stats(g);
        return;
      }
    }
  }
}
