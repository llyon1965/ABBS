// Ported from GAMES_128_7.bas lines 31030-33470 ("LEM"). A lunar-landing
// simulation - "similar to that of the Apollo program" and, as the original
// says, with absolutely no chance involved. You fly the module by giving,
// for each stretch of flight: a time interval in seconds (t), a percentage
// of engine thrust (p: 0, or 10-100) and an attitude angle in degrees (a:
// -180 to 180; 0 is straight down toward the Moon, +-180 straight away,
// -90 is along the direction of orbit). After each stretch you see the
// elapsed time, height, distance from the landing site, vertical and
// horizontal velocity and remaining fuel. Touch down gently and near the
// site to win.
//
// The model, traced from lines 32300-32680 (units: nautical miles and
// seconds inside; displayed in feet or metres):
//   * Moon radius 926 n.mi, start 60 n.mi up, 3.425 radians (196 degrees) of
//     orbit behind the site, angular speed 8.84361e-4 rad/s, mass 17.95,
//     fuel 7.45 units (= 750 "fuel units", one per second at full thrust).
//   * Each stretch is split into sub-steps (20 of QT/20 seconds each, or
//     steps of exactly 20 s when the interval is 400 s or more). Each
//     sub-step burns fuel, then advances height, vertical speed, orbital
//     angle and angular speed with a two-term extrapolated acceleration
//     (radial: gravity/centrifugal plus the vertical thrust component;
//     angular: Coriolis plus the horizontal thrust component).
//   * Touchdown is height below 3.287828e-4 n.mi (about 2 ft). It is a safe
//     landing if vertical speed is under 8.22e-4 n.mi/s (about 5 ft/s) and
//     horizontal speed under 4.93e-4 n.mi/s (about 3 ft/s); farther than 10
//     n.mi from the site you are "down safely" but missed. Beyond 164.5
//     n.mi past the site you are lost in space. Out of fuel, the module
//     coasts in 20-second stretches until it lands or is lost.
//
// Deliberate differences from the original:
//   * THE SUB-STEP COUNTER WAS CORRUPTED. The step counter is the variable
//     I, but the number parser used for every input (GOSUB 930) is a
//     "FOR I=1 TO LEN(...)" loop that leaves I at the input's length + 1.
//     So each command ran only (20 - that number) sub-steps instead of 20,
//     giving less time than requested; and when the fuel ran out the
//     automatic coast took one 1-second step per printed line. Each stretch
//     now runs exactly the requested time.
//   * NEGATIVE THRUST WAS ACCEPTED. The check on line 32270/32280 only
//     rejects a thrust fraction outside -0.95..1.05 or in (0, 0.1), so
//     thrust down to -95% passed, and negative thrust "burned" negative
//     fuel - creating fuel from nothing. Thrust must be 0 or 10-100%.
//   * RUNAWAY GUARDS. The out-of-fuel coast repeated until landing or until
//     the distance passed the site; a module orbiting BACKWARDS never
//     lands and never passes the site, so it coasted for ever, printing 2
//     lines every step - fatal on a shared server. The coast is capped, and
//     time intervals are capped at 100,000 s so one command cannot run for
//     millions of steps. Non-finite values end the flight as a crash.
//   * The status is printed with labels instead of two unlabelled rows.
//   * A blank line at a prompt quits (the original "press return to abort").

import { GameIO } from "./engine";
import { gauge, paint, ROLE } from "../screen";

export const NAME = "LEM";
export const DESCRIPTION = "Fly the lunar module down to a soft landing - pure skill, no luck.";

const MOON_RADIUS = 926; // n.mi
const MH = 1.29;
const FT = 5.25;
const FUEL_FACTOR = 750;
const INITIAL_FUEL = 7.45;
const LANDING_HEIGHT = 3.287828e-4;
const MAX_LANDING_VERTICAL = 8.21957e-4;
const MAX_LANDING_HORIZONTAL = 4.931742e-4;
const LOST_DISTANCE = 164.4736;
const MAX_INTERVAL = 100000;
const MAX_COAST_STRETCHES = 500;

interface Units {
  g: number;
  label: string;
  bs: number;
  perHour: string;
  ts: number;
}

const METRIC: Units = { g: 1852.8, label: "METERS", bs: 3.6, perHour: " KILOMETERS", ts: 1000 };
const ENGLISH: Units = { g: 6080, label: "FEET", bs: 0.592, perHour: "N.MILES", ts: 6080 };

interface Craft {
  time: number;
  height: number; // n.mi above the surface
  radius: number; // n.mi from the Moon's centre
  angle: number; // radians of orbit relative to the landing site
  angularSpeed: number; // rad/s
  vertical: number; // n.mi/s, positive = up
  fuel: number; // fuel units (INITIAL_FUEL = full)
  mass: number;
}

function newCraft(): Craft {
  return {
    time: 0,
    height: 60,
    radius: MOON_RADIUS + 60,
    angle: -3.425,
    angularSpeed: 8.84361e-4,
    vertical: 0,
    fuel: INITIAL_FUEL,
    mass: 17.95,
  };
}

/** Runs one stretch of `interval` seconds. Returns false if the numbers
 *  went non-finite. */
function fly(io: GameIO, c: Craft, interval: number, thrust: number, attitudeDegrees: number): boolean {
  const steps = interval < 400 ? 20 : Math.ceil(interval / 20);
  const dt = interval / steps;
  const p = (attitudeDegrees * 3.14159) / 180;
  const sine = Math.sin(p);
  const cosine = Math.cos(p);

  let f = thrust;
  let e = (INITIAL_FUEL * dt * f) / FUEL_FACTOR;
  let o3 = -0.5 * MOON_RADIUS * Math.pow(MH / c.radius, 2) + c.radius * c.angularSpeed * c.angularSpeed;
  let l = (-2 * c.vertical * c.angularSpeed) / c.radius;

  for (let i = 0; i < steps; i++) {
    if (c.fuel === 0) {
      f = 0;
      e = 0;
    } else {
      c.fuel -= e;
      if (c.fuel <= 0) {
        f = f * (1 + c.fuel / e);
        e = c.fuel + e;
        io.println();
        io.println(paint(ROLE.warn, "You are out of fuel."));
        c.fuel = 0;
      }
    }

    c.mass -= 0.5 * e;
    const o2 = o3;
    o3 = -0.5 * MOON_RADIUS * Math.pow(MH / c.radius, 2) + c.radius * c.angularSpeed * c.angularSpeed;
    const radialAcceleration = (3 * o3 - o2) / 2 + (0.00526 * FT * f * cosine) / c.mass;
    const previousL = l;
    l = (-2 * c.vertical * c.angularSpeed) / c.radius;
    const angularAcceleration = (3 * l - previousL) / 2 + (0.0056 * FT * f * sine) / (c.mass * c.radius);

    const x = c.vertical * dt + 0.5 * radialAcceleration * dt * dt;
    c.radius += x;
    c.height += x;
    c.vertical += radialAcceleration * dt;
    c.angle += c.angularSpeed * dt + 0.5 * angularAcceleration * dt * dt;
    c.angularSpeed += angularAcceleration * dt;
    c.mass -= 0.5 * e;
    c.time += dt;

    if (!Number.isFinite(c.height + c.vertical + c.angle + c.angularSpeed + c.mass)) return false;
    if (c.height < LANDING_HEIGHT) break;
  }
  return true;
}

const whole = (n: number): string => (Number.isFinite(n) ? String(Math.trunc(n)) : "?");
const seconds = (n: number): string => (Number.isFinite(n) ? String(Number(n.toFixed(1))) : "?");

function status(io: GameIO, c: Craft, u: Units): void {
  io.println();
  io.println(
    `TIME ${seconds(c.time)}  HEIGHT ${whole(c.height * u.g)}  DISTANCE ${whole(MOON_RADIUS * c.angle * u.g)}`
  );
  io.println(
    `VERT VEL ${whole(c.vertical * u.g)}  HORIZ VEL ${whole(c.radius * c.angularSpeed * u.g)}  ` +
      `FUEL ${whole((c.fuel * FUEL_FACTOR) / INITIAL_FUEL)} ${gauge(c.fuel, INITIAL_FUEL, 10)}`
  );
}

type Outcome = "landed" | "crash" | "missed" | "lost" | "abort" | "quit";

function judgeLanding(io: GameIO, c: Craft, u: Units): Outcome {
  const distance = MOON_RADIUS * c.angle * u.g;
  if (
    c.vertical < -MAX_LANDING_VERTICAL ||
    Math.abs(c.radius * c.angularSpeed) > MAX_LANDING_HORIZONTAL ||
    c.height < -LANDING_HEIGHT
  ) {
    const deep = c.height * u.g;
    const speed =
      Math.sqrt(Math.pow(c.radius * c.angularSpeed * u.g, 2) + Math.pow(c.vertical * u.g, 2)) * u.bs;
    io.println();
    io.println(paint(ROLE.bad, "crash!!!!!!!!!!!!!!!!!!!!"));
    io.println(paint(ROLE.bad, `Your impact created a crater ${whole(Math.abs(deep))} ${u.label} deep.`));
    io.println(
      paint(
        ROLE.bad,
        `At contact you were traveling ${Number.isFinite(speed) ? Number(speed.toFixed(1)) : "?"} ` +
          `${u.perHour.trim()}/HR`
      )
    );
    return "crash";
  }
  if (Math.abs(distance) > 10 * u.g) {
    io.println();
    io.println(paint(ROLE.warn, "You are down safely - "));
    io.println();
    io.println(paint(ROLE.warn, `But missed the landing site by ${Number(Math.abs(distance / u.ts).toFixed(2))} ${u.perHour.trim()}`));
    return "missed";
  }
  io.println();
  io.println(paint(ROLE.good, "Tranquility Base here --"));
  io.println(paint(ROLE.good, "The Eagle has landed."));
  io.println(paint(ROLE.good, "Congratulations -- there was no"));
  io.println(paint(ROLE.good, "spacecraft damage."));
  io.println("You may now proceed with");
  io.println("surface exploration.");
  return "landed";
}

interface Command {
  interval: number;
  thrust: number;
  attitude: number;
}

async function askCommand(io: GameIO): Promise<Command | "abort" | null> {
  for (;;) {
    io.println();
    io.println("t,p,a");
    const t = await io.readDecimal("Time interval> ");
    if (t === null) return null;
    const pct = await io.readDecimal("Percentage of thrust> ");
    if (pct === null) return null;
    const a = await io.readDecimal("Attitude angle> ");
    if (a === null) return null;

    if (t < 0) {
      io.println();
      io.println("This spacecraft is not able to violate");
      io.println("the space-time continuum.");
      continue;
    }
    if (t === 0) return "abort";
    if (t > MAX_INTERVAL) {
      io.println();
      io.println(`That is too long an interval (${MAX_INTERVAL} seconds maximum).`);
      continue;
    }
    if (pct < 0) {
      io.println();
      io.println("Impossible thrust value ");
      io.println("Negative");
      continue;
    }
    if (pct > 0 && pct < 10) {
      io.println();
      io.println("Impossible thrust value ");
      io.println("Too small");
      continue;
    }
    if (pct > 100) {
      io.println();
      io.println("Impossible thrust value ");
      io.println("Too large");
      continue;
    }
    if (Math.abs(a) > 180) {
      io.println();
      io.println("If you want to spin around, go outside");
      io.println("the module for an E.V.A.");
      continue;
    }
    return { interval: t, thrust: pct / 100, attitude: a };
  }
}

async function chooseUnits(io: GameIO, novice: boolean): Promise<Units | null> {
  io.println();
  if (novice) {
    io.println("Which system of measurement");
    io.println("do you prefer?");
    io.println(" 1=METRIC     0=ENGLISH");
  } else {
    io.println("Input measurement option number");
  }
  for (;;) {
    const k = await io.readNumber(novice ? "\r\nEnter the appropriate number> " : "> ");
    if (k === null) return null;
    if (k === 0) return ENGLISH;
    if (k === 1) return METRIC;
    io.println("Enter the appropriate number");
  }
}

async function fullInstructions(io: GameIO): Promise<void> {
  io.println();
  io.println("  You are on a lunar landing mission.");
  io.println("As the pilot of the lunar excursion module,");
  io.println("you will be expected to give certain commands");
  io.println("to the module navigation system.");
  io.println("The on-board computer will give a running account.");
  io.println();
  io.println("The attitude angle called for is described");
  io.println("as follows.");
  io.println("+ or -180 degrees is directly away from the moon.");
  io.println("-90 degrees is on a tangent in the direction of orbit.");
  io.println("+90 degrees is on a tangent from the direction of orbit.");
  io.println("0 (zero) degrees is directly toward the moon.");
  await io.readLine("\r\nPress Enter to continue... ");

  io.println();
  io.println("       -180, 180");
  io.println("           ^");
  io.println("    -90 < -+- > 90");
  io.println("           !");
  io.println("           0");
  io.println("<< DIRECTION OF ORBIT <<");
  io.println();
  io.println("    SURFACE OF MOON");
  io.println();
  io.println("All angles between -180 and 180 degrees are accepted.");
  io.println();
  io.println("1 fuel unit = 1 sec. at max thrust.");
  io.println("Any discrepancies are accounted for in the use of fuel");
  io.println("for an attitude change.");
  io.println("Available engine power: 0 (zero) and any value between");
  io.println("10 and 100 percent.");
  io.println();
  io.println("Negative thrust or time is prohibited.");
  await io.readLine("\r\nPress Enter to continue... ");
}

function inputOutputStatement(io: GameIO, u: Units, novice: boolean): void {
  io.println();
  io.println("Input: Time interval in seconds ---- (t)");
  io.println("       Percentage of thrust -------- (p)");
  io.println("       Attitude angle in degrees --- (a)");
  if (novice) {
    io.println();
    io.println("For example:");
    io.println("t,p,a? 10,65,-60");
    io.println("To abort the mission at any time,");
    io.println("press <return>");
  }
  io.println();
  io.println("Output: Total time in elapsed seconds");
  io.println(`   Height in ${u.label}`);
  io.println(`   Distance from landing site in ${u.label}`);
  io.println(`   Vertical velocity in ${u.label}/second`);
  io.println(`   Horizontal velocity in ${u.label}/second`);
  io.println("   Fuel units remaining");
}

/** One complete mission. Returns how it ended. */
async function mission(io: GameIO, u: Units): Promise<Outcome> {
  const c = newCraft();
  status(io, c, u);

  let coastStretches = 0;
  for (;;) {
    if (c.fuel > 0) {
      const cmd = await askCommand(io);
      if (cmd === null) return "quit";
      if (cmd === "abort") {
        io.println();
        io.println("Mission abended");
        return "abort";
      }
      if (!fly(io, c, cmd.interval, cmd.thrust, cmd.attitude)) {
        c.vertical = -1;
        c.height = -1;
      }
    } else {
      if (++coastStretches > MAX_COAST_STRETCHES) {
        io.println();
        io.println(paint(ROLE.bad, "You have been lost in space"));
        io.println(paint(ROLE.bad, "with no hope of recovery."));
        return "lost";
      }
      if (!fly(io, c, 20, 0, 0)) {
        c.vertical = -1;
        c.height = -1;
      }
    }

    status(io, c, u);
    if (c.height < LANDING_HEIGHT) return judgeLanding(io, c, u);
    if (MOON_RADIUS * c.angle > LOST_DISTANCE) {
      io.println();
      io.println(paint(ROLE.bad, "You have been lost in space"));
      io.println(paint(ROLE.bad, "with no hope of recovery."));
      return "lost";
    }
  }
}

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("LEM is an interactive game that simulates");
  io.println("a lunar landing and is similar");
  io.println("to that of the Apollo program.");
  io.println("There is absolutely no chance involved.");

  let repeat = false;
  for (;;) {
    let novice = true;
    let mode = 1; // 1 complete instructions, 2 input-output statements, 3 neither

    if (!repeat) {
      io.println();
      io.println("Lunar landing simulation");
      novice = !(await io.readYesNo("\r\nHave you flown an Apollo/LEM mission before (Y/N)? "));
    } else {
      for (;;) {
        io.println();
        io.println("Ok, do you want the complete instructions");
        io.println("or the input - output statements?");
        io.println("1=complete instructions");
        io.println("2=input-output statements");
        io.println("3=neither");
        const choice = await io.readNumber("> ");
        if (choice === null) return;
        if (choice >= 1 && choice <= 3) {
          mode = choice;
          break;
        }
      }
      novice = mode === 1;
    }

    const units = await chooseUnits(io, novice);
    if (units === null) return;

    if (mode !== 3) {
      if (novice) await fullInstructions(io);
      inputOutputStatement(io, units, novice);
    }

    const outcome = await mission(io, units);
    if (outcome === "quit") return;

    io.println();
    if (!(await io.readYesNo("Do you want to try it again (Y/N)? "))) {
      io.println();
      io.println("Too bad, the space program hates to lose experienced");
      io.println("astronauts.");
      return;
    }
    repeat = true;
  }
}
