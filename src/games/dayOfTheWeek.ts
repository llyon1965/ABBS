// Ported from GAMES_128_7.bas lines 6030-8094 ("Day of the Week"). Enter any
// date since 1582 and it tells you the weekday and whether that date was in
// the past, is today, or is still to come. For a past date it also works
// out your age in years, months and days and a light-hearted breakdown of
// how you have spent it (35% asleep, 17% eating, 23% playing/working, the
// rest relaxing) plus a retirement year (birth year + 65). A Friday the 13th
// gets a warning, and a full-year calendar can be printed.
//
// The weekday arithmetic is the original's century/month-table method
// (lines 6220-6420), rewritten in whole numbers; it reproduces the
// original's results (checked against, e.g., 1 Jan 2000 = Saturday and 15
// Mar 2024 = Friday). "Today" is the server's UTC date (as the T command's
// time), where the original read the BBS clock.
//
// Deliberate differences from the original:
//   * The calendar decided leap years with "year divisible by 4" only, so
//     1900 and 2100 came out with a 29 February. Proper Gregorian leap-year
//     rules are used (the weekday code already had them right).
//   * A day the month doesn't have (30 February) was accepted and produced
//     a meaningless weekday; it is rejected.
//   * The year prompt suggests the current year instead of a hard-coded
//     "19YY".
//   * The original's printed layout of the calendar was column-misaligned;
//     it is aligned. It also waits after every second month, as before.
//   * A blank line quits; a non-number at a prompt quits too (the original's
//     number parser rejected it the same way).

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Day of the Week";
export const DESCRIPTION = "Weekday of any date since 1582, your age in detail, and a year calendar.";

const MONTH_TABLE = [0, 3, 3, 6, 1, 4, 6, 2, 5, 0, 3, 5];
const DAYS = ["", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const isLeap = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const monthLength = (y: number, m: number): number =>
  [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

/** 1 = Sunday ... 7 = Saturday. */
function weekday(year: number, month: number, day: number): number {
  const century = Math.floor((year - 1500) / 100);
  const centuryShift = (5 * century + Math.floor((century + 3) / 4)) % 7;
  const yy = year % 100;
  let b = ((Math.floor(yy / 4) + yy + day + MONTH_TABLE[month - 1] + centuryShift) % 7) + 1;
  if (month <= 2 && isLeap(year)) {
    b -= 1;
    if (b === 0) b = 7;
  }
  return b;
}

async function calendar(io: GameIO, year: number): Promise<void> {
  io.println();
  io.println(paint(ROLE.heading, "Calendar"));
  io.println();
  io.println(`The year ${year}`);
  if (isLeap(year)) io.println("Leap year");

  const jan1 = weekday(year, 1, 1) - 1; // 0 = Sunday
  const yearLength = isLeap(year) ? 366 : 365;
  const header = ["S", "M", "T", "W", "T", "F", "S"].map((d) => d.padStart(4).padEnd(5)).join("");

  let before = 0;
  for (let m = 1; m <= 12; m++) {
    const len = monthLength(year, m);
    const name = MONTHS[m - 1].toUpperCase();
    const centred = name.padStart(Math.floor((9 + name.length) / 2)).padEnd(9);
    io.println();
    io.println(
      `**${String(before).padStart(4)}********${centred}********${String(yearLength - before).padStart(4)} **`
    );
    io.println(paint(ROLE.key, header.trimEnd()));
    io.println("*".repeat(40));

    let day = 1 - ((jan1 + before) % 7);
    while (day <= len) {
      let row = "";
      for (let c = 0; c < 7; c++, day++) {
        row += day >= 1 && day <= len ? String(day).padStart(4).padEnd(5) : "     ";
      }
      io.println(row.trimEnd());
    }
    before += len;

    if (m % 2 === 0 && m !== 12) {
      const answer = await io.readLine("\r\n'A' to abort, other key continues. ");
      if (answer.trim().toUpperCase().startsWith("A")) break;
    }
  }
  io.println();
  io.println("*".repeat(40));
}

export async function run(io: GameIO): Promise<void> {
  const now = new Date();
  const todayYear = now.getUTCFullYear();
  const todayMonth = now.getUTCMonth() + 1;
  const todayDay = now.getUTCDate();
  const todayKey = (todayYear * 12 + todayMonth) * 31 + todayDay;

  io.println();
  io.println(paint(ROLE.heading, "Weekday is a computer demonstration"));
  io.println("that gives facts about a date of");
  io.println("interest to you.");

  for (;;) {
    io.println();
    io.println(
      `Today is ${todayYear}/${String(todayMonth).padStart(2, "0")}/${String(todayDay).padStart(2, "0")}`
    );
    io.println();
    io.println("Enter year of birth (or other year).");
    io.println(`Use four digits.  Like ${todayYear}`);
    const year = await io.readNumber("> ");
    if (year === null || year > 9999) return;

    io.println("Enter number of month from 1 to 12");
    io.println(`For instance this month is :${String(todayMonth).padStart(2, "0")}`);
    const month = await io.readNumber("> ");
    if (month === null || month > 99) return;

    const day = await io.readNumber("Enter the date> ");
    if (day === null || day > 99) return;

    if (year === 0 && month === 0 && day === 0) {
      io.println();
      io.println("Hope I helped in what you wanted to find");
      return;
    }

    let problem = "";
    if (month < 1 || day < 1) problem = "Do not enter less than '1' unless done";
    else if (month > 12 || day > 31) problem = "You know I'm not stupid!";
    else if (year < 1582) problem = "Not prepared to give day of week prior to 1582, so";
    else if (day > monthLength(year, month)) problem = "There aren't that many days in that month, so";

    if (problem) {
      io.println();
      io.println(problem);
    } else {
      const b = weekday(year, month, day);
      const key = (year * 12 + month) * 31 + day;
      const label = `${month}/${day}/${year}`;
      io.println();
      const tense = key < todayKey ? "was a" : key === todayKey ? "today is" : "will be a";
      if (b === 6 && day === 13) {
        io.println(`${label} ${tense}`);
        io.println(paint(ROLE.bad, "Uh-oh"));
        io.println(paint(ROLE.bad, "Friday the thirteenth---beware!"));
      } else {
        io.println(`${label} ${tense} ${DAYS[b]}`);
      }

      if (key !== todayKey) {
        let years = todayYear - year;
        let months = todayMonth - month;
        let days = todayDay - day;
        if (days < 0) {
          months -= 1;
          days += 30;
        }
        if (months < 0) {
          years -= 1;
          months += 12;
        }
        if (years >= 0) {
          if (days === 0 && months === 0) {
            io.println();
            io.println(paint(ROLE.good, "*** Happy Birthday ***"));
          }
          io.println();
          io.println("                Years Months Days");
          io.println("Age if birthdate");
          io.println(`  ${years}   ${months}   ${days}`);

          const totalDays = years * 365 + months * 30 + days + Math.floor(months / 2);
          let t = years;
          let ts = months;
          let vd = days;

          const spend = (fraction: number, label2: string): void => {
            io.println();
            io.println(label2);
            const used = Math.floor(fraction * totalDays);
            const y = Math.floor(used / 365);
            const rest = used - y * 365;
            const mo = Math.floor(rest / 30);
            const d = rest - mo * 30;
            t -= y;
            ts -= mo;
            vd -= d;
            if (vd < 0) {
              vd += 30;
              ts -= 1;
            }
            if (ts <= 0) {
              ts += 12;
              t -= 1;
            }
            io.println(`   ${y}   ${mo}   ${d}`);
          };

          spend(0.35, "You have slept");
          spend(0.17, "You have eaten");
          spend(0.23, t > 8 ? "Worked/played" : t > 3 ? "Played/studied" : "You have played");
          if (ts === 12) {
            t += 1;
            ts = 0;
          }
          io.println();
          io.println("You have relaxed");
          io.println(`  ${t}   ${ts}   ${vd}`);
          io.println();
          io.println(paint(ROLE.good, ` *** You may retire in ${year + 65} ***`));
        }
      }

      io.println();
      io.println("Would you like to see a calendar");
      if (await io.readYesNo(`for ${year} (Y/N)? `)) await calendar(io, year);
    }

    io.println();
    io.println("Enter another date of interest or");
    io.println("press <return> to end.");
  }
}
