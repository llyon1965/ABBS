// Ported from GAMES_128_7.bas lines 22030-23290 ("Weatherman"). Not a game
// but a small weather calculator with four tools:
//   1. Temperature conversion between Celsius, Fahrenheit, Kelvin and
//      Rankine.
//   2. Temperature-Humidity Index from dry- and wet-bulb temperatures:
//      THI = 0.4*(dry + wet) + 15. Up to 60 is below the comfort region,
//      up to 70 in it, up to 80 marginal, above that uncomfortable.
//   3. Wind-chill equivalent temperature (the Siple formula, wind converted
//      from mph to metres per second).
//   4. Relative humidity and dew point from dry- and wet-bulb temperatures
//      and the air pressure, using the Goff-Gratch saturation-vapour-
//      pressure equations (over water above freezing, over ice below).
//
// Deliberate differences from the original - the humidity tool was wrong:
//   * The Goff-Gratch equation needs a BASE-10 logarithm, but lines 23170
//     and 23230 use BASIC's LOG, the NATURAL logarithm. That made every
//     saturation pressure roughly five times too large (about 113 mb for
//     20 degrees C instead of 23.4 mb). Base 10 is used.
//   * The psychrometer correction (line 22950) multiplies by a variable
//     "A" that is never assigned anywhere in the game - a leftover from
//     whatever ran before - instead of the air pressure (the variable R
//     that the surrounding code carefully sets). The pressure is used.
//   * Entering the pressure "in inches of mercury" divided by 0.750062,
//     which is the mm-of-mercury conversion, so 29.92 in became 39.9 mb.
//     Inches are converted with the correct factor (33.8639 mb per inch).
//   * Inputs of more than 3 characters (e.g. "-273.15", "1013") quit the
//     game in the original; up to 11 characters are accepted here.
//   * The dew-point search cannot run away: it stops at absolute zero, and
//     a wet bulb warmer than the dry bulb (impossible) is refused.
//   * A blank line quits, as everywhere else.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Weatherman";
export const DESCRIPTION = "Convert temperatures, comfort index, wind chill, humidity and dew point.";

const fmt = (n: number, places = 2): string =>
  Number.isFinite(n) ? String(Number(n.toFixed(places))) : "?";

const BOILING_K = 373.16;
const ICE_K = 273.16;

/** Saturation vapour pressure in millibars at a temperature in Fahrenheit
 *  (Goff-Gratch), lines 23140-23270. */
function vapourPressure(tempF: number): number {
  const kelvin = (5 / 9) * (tempF - 32) + 273.15;
  if (tempF <= 32) {
    const q =
      -9.09718 * (ICE_K / kelvin - 1) -
      3.56654 * Math.log10(ICE_K / kelvin) +
      0.876793 * (1 - kelvin / ICE_K) +
      0.785835;
    return Math.pow(10, q);
  }
  const a = -7.90298 * (BOILING_K / kelvin - 1);
  const b = 5.02808 * Math.log10(BOILING_K / kelvin);
  const c = -0.00000013816 * (Math.pow(10, 11.344 * (1 - kelvin / BOILING_K)) - 1);
  const d = 0.0081328 * (Math.pow(10, -3.49149 * (BOILING_K / kelvin - 1)) - 1);
  return Math.pow(10, a + b + c + d + 3.0057209);
}

async function conversion(io: GameIO): Promise<boolean> {
  for (;;) {
    io.println();
    io.println(paint(ROLE.heading, "      ** Temperature conversion **"));
    let scale = "";
    for (;;) {
      io.println();
      io.println("Input temperature scale");
      io.println("LET C=CELSIUS");
      io.println("    F=FAHRENHEIT");
      io.println("    K=KELVIN");
      io.println("    R=RANKINE");
      const raw = (await io.readLine("\r\nEnter scale> ")).trim().toUpperCase();
      if (raw === "") return false;
      if (["C", "F", "K", "R"].includes(raw)) {
        scale = raw;
        break;
      }
      io.println();
      io.println("Input error, try again--");
    }

    io.println();
    const t = await io.readDecimal("Enter temperature> ");
    if (t === null) return false;

    let c = 0;
    let f = 0;
    let k = 0;
    let r = 0;
    if (scale === "C") {
      c = t;
      f = (9 / 5) * t + 32;
      k = t + 273.15;
      r = (9 / 5) * k;
    } else if (scale === "F") {
      f = t;
      c = (5 / 9) * (t - 32);
      k = c + 273.15;
      r = (9 / 5) * k;
    } else if (scale === "K") {
      k = t;
      r = (9 / 5) * t;
      f = r - 459.67;
      c = (5 / 9) * (f - 32);
    } else {
      r = t;
      k = (5 / 9) * t;
      f = r - 459.67;
      c = (5 / 9) * (f - 32);
    }
    io.println();
    io.println(`    ${fmt(c)} DEGREES CELSIUS`);
    io.println(`    ${fmt(f)} DEGREES FAHRENHEIT`);
    io.println(`    ${fmt(k)} DEGREES KELVIN`);
    io.println(`    ${fmt(r)} DEGREES RANKINE`);

    if (!(await io.readYesNo("\r\nTry again (Y/N)? "))) return true;
  }
}

async function comfortIndex(io: GameIO): Promise<boolean> {
  for (;;) {
    io.println();
    io.println(paint(ROLE.heading, "    ** Temperature humidity index **"));
    io.println();
    io.println("Input dry bulb, wet bulb temps in");
    io.println("Fahrenheit degrees--");
    const dry = await io.readDecimal("\r\nEnter temp(dry)> ");
    if (dry === null) return false;
    const wet = await io.readDecimal("\r\nEnter temp(wet)> ");
    if (wet === null) return false;

    const thi = 0.4 * (dry + wet) + 15;
    io.println();
    io.println(`T.H.I. =${fmt(thi)}`);
    if (thi <= 60) {
      io.println(paint(ROLE.shield, "(BELOW COMFORT REGION)"));
    } else if (thi <= 70) {
      io.println(paint(ROLE.good, "(IN COMFORT REGION)"));
    } else if (thi < 80) {
      io.println(paint(ROLE.warn, "(MARGINAL COMFORT REGION)"));
    } else {
      io.println(paint(ROLE.bad, "(UNCOMFORTABLE REGION)"));
      io.println(paint(ROLE.bad, "(BEWARE OF HEAT EXHAUSTION)"));
    }

    if (!(await io.readYesNo("\r\nTry again (Y/N)? "))) return true;
  }
}

async function windChill(io: GameIO): Promise<boolean> {
  for (;;) {
    io.println();
    io.println(paint(ROLE.heading, "    ** Wind chill equivalent temp **"));
    const temp = await io.readDecimal("\r\nInput temp in Fahrenheit degrees> ");
    if (temp === null) return false;

    let mph = 0;
    for (;;) {
      const w = await io.readDecimal("\r\nInput wind velocity in mph> ");
      if (w === null) return false;
      if (w >= 0) {
        mph = w;
        break;
      }
      io.println("A wind speed can't be negative.");
    }

    const metresPerSecond = mph / 2.23694;
    const celsius = (5 / 9) * (temp - 32);
    let chill = 33 - ((10.45 + 10 * Math.sqrt(metresPerSecond) - metresPerSecond) * (33 - celsius)) / 22.034;
    chill = (9 / 5) * chill + 32;
    io.println();
    io.println(`Equivalent wind chill temp =${fmt(chill)} degrees.`);

    if (!(await io.readYesNo("\r\nTry again (Y/N)? "))) return true;
  }
}

/** A temperature within the original's -50..200 F sanity range. */
async function askTemperature(io: GameIO, prompt: string): Promise<number | null> {
  for (;;) {
    const t = await io.readDecimal(prompt);
    if (t === null) return null;
    if (t >= -50 && t <= 200) return t;
    io.println("That is outside -50 to 200 degrees F.");
  }
}

async function humidity(io: GameIO): Promise<boolean> {
  for (;;) {
    io.println();
    io.println(paint(ROLE.heading, "    ** Relative humidity & dew point **"));
    io.println();
    io.println("Input dry bulb, wet bulb temps in");
    io.println("Fahrenheit degrees");

    const dry = await askTemperature(io, "\r\nEnter temp(dry)> ");
    if (dry === null) return false;
    let wet = 0;
    for (;;) {
      const w = await askTemperature(io, "\r\nEnter temp(wet) in Fahrenheit> ");
      if (w === null) return false;
      if (w <= dry) {
        wet = w;
        break;
      }
      io.println("The wet bulb can't be warmer than the dry bulb.");
    }

    let pressure = 1013.26;
    if (!(await io.readYesNo("\r\nUse standard atm pressure (Y/N)? "))) {
      for (;;) {
        const p = await io.readDecimal("\r\nEnter atm pressure> ");
        if (p === null) return false;
        if (p <= 0) {
          io.println("The pressure must be more than zero.");
          continue;
        }
        io.println("Enter scale (M=millibars,");
        const scale = (await io.readLine("I=inches of mercury)> ")).trim().toUpperCase();
        if (scale === "") return false;
        pressure = scale === "M" ? p : p * 33.8639;
        break;
      }
    }

    const dryC = (5 / 9) * (dry - 32);
    const wetC = (5 / 9) * (wet - 32);
    const saturationDry = vapourPressure(dry);
    const saturationWet = vapourPressure(wet);
    const correction = pressure * (dryC - wetC) * (0.00066 * (1 + 0.00115 * wetC));
    const actual = saturationWet - correction;
    const relative = (100 * actual) / saturationDry;

    let dewPoint = dry;
    let found = true;
    if (!(actual > 0)) {
      found = false;
    } else {
      for (let i = 0; i < 20000 && vapourPressure(dewPoint) > actual; i++) {
        dewPoint -= 0.1;
        if (dewPoint < -459) {
          found = false;
          break;
        }
      }
    }

    io.println();
    io.println(`     Temp(dry)=${fmt(dry, 1)}`);
    io.println(`     Temp(wet)=${fmt(wet, 1)}`);
    if (found) {
      const whole = Math.floor(dewPoint);
      const rounded = dewPoint - whole >= 0.5 ? Math.floor(dewPoint + 0.5) : whole;
      io.println(`Temp dew point=${rounded}`);
    } else {
      io.println("Temp dew point=below the range of the tables");
    }
    io.println(`  Rel humidity=${fmt(Math.max(0, relative), 1)}`);

    if (!(await io.readYesNo("\r\nTry again (Y/N)? "))) return true;
  }
}

export async function run(io: GameIO): Promise<void> {
  for (;;) {
    io.println();
    io.println(paint(ROLE.heading, "         *** Weatherman ***"));
    io.println();
    io.println("Select the portion of the program you");
    io.println("want:");
    io.println("1. Temperature conversion");
    io.println("2. Temperature humidity index");
    io.println("3. Wind chill equivalent temperature");
    io.println("4. Relative humidity and dew point");
    const choice = await io.readChoice("\r\nEnter your selection> ", 1, 4);
    if (choice === null) return;

    const finished =
      choice === 1
        ? await conversion(io)
        : choice === 2
          ? await comfortIndex(io)
          : choice === 3
            ? await windChill(io)
            : await humidity(io);
    if (!finished) return;

    if (!(await io.readYesNo("\r\nNew selection (Y/N)? "))) return;
  }
}
