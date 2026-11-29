// Ported from GAMES_128_1.bas lines 12000-12112 ("Flight Pilot"). A short
// World War II bomber story: pick a side and a target/aircraft for some
// colour text, say how many missions you have flown, and see whether you
// hit the target and survive the flak.
//
// The mechanics, traced from lines 12058-12102:
//   * Chance of a DIRECT HIT is missions / 160 (line 12074: you MISS when
//     missions < 160 * RND). 160 or more missions is refused as a joke.
//   * On a miss you say what defends the target: guns (1), missiles (2) or
//     both (3). Guns need a gunner hit-rate of 10-50%; anything else is a
//     lie and gets you shot down. Missiles add 35 points; you are shot
//     down when (hit-rate + missile-bonus) > 100 * RND.
//   * Japan, first Kamikaze mission (Y): a straight 35% success / 65%
//     shot-down coin flip with no further questions (lines 12036-12042).
//   * After any outcome you are offered another mission.
//
// Deliberate differences from the original:
//   * With missiles only (choice 2) the gunner question is skipped and the
//     original then added 35 to whatever value the variable S happened to
//     hold from earlier (an uncleared leftover). Here S is 0, so missiles
//     alone mean a 35% chance of being shot down.
//   * The Allies' "heavy water plant in the Ruhr" story line computed its
//     second half ("PLANT IN THE RUHR.") but the original never printed it
//     (a missing GOSUB 66); it is printed here.
//   * Blank input quits, and an invalid menu number says "Try again..."
//     (as the original did for most menus; a few quit instead).

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Flight Pilot";
export const DESCRIPTION = "A World War II bomber mission - hit the target and survive.";

function hit(io: GameIO): void {
  io.println();
  io.println(paint(ROLE.good, `Direct hit!!!! ${Math.floor(100 * Math.random())} killed.`));
  io.println(paint(ROLE.good, "The mission was successful."));
}

function shotDown(io: GameIO): void {
  io.println();
  io.println(paint(ROLE.bad, "* * * * BOOM * * * *"));
  io.println(paint(ROLE.bad, "You have been shot down....."));
  io.println("Dearly beloved, we are gathered here");
  io.println("today to pay");
  io.println("our last tribute...");
}

/** Plays one mission. Returns false if the caller quit. */
async function mission(io: GameIO): Promise<boolean> {
  io.println();
  io.println("You are a pilot in a World War II");
  io.println("bomber.");
  io.println();
  io.println("What side -- Italy(1), Allies(2),");
  const side = await io.readChoice("Japan(3), Germany(4) > ", 1, 4);
  if (side === null) return false;

  if (side === 1) {
    io.println();
    io.println("Your target -- Albania(1), Greece(2),");
    const target = await io.readChoice("North Africa(3) > ", 1, 3);
    if (target === null) return false;
    io.println();
    if (target === 1) {
      io.println("Should be easy --");
      io.println("You're flying a Nazi-made plane.");
    } else if (target === 2) {
      io.println("Be careful!!!");
    } else {
      io.println("You're going for the oil, eh?");
    }
  } else if (side === 2) {
    io.println();
    io.println("Aircraft -- Liberator(1), B-29(2),");
    const aircraft = await io.readChoice("B-17(3), Lancaster(4) > ", 1, 4);
    if (aircraft === null) return false;
    io.println();
    if (aircraft === 1) {
      io.println("You've got 2 tons of bombs flying");
      io.println("for Ploesti.");
    } else if (aircraft === 2) {
      io.println("You're dumping the A-BOMB on Hiroshima.");
    } else if (aircraft === 3) {
      io.println("You're chasing the Bismark in the North Sea.");
    } else {
      io.println("You're busting a German heavy water");
      io.println("plant in the Ruhr.");
    }
  } else if (side === 3) {
    io.println();
    io.println("You're flying a Kamikaze mission over");
    io.println("the USS Lexington.");
    if (await io.readYesNo("\r\nYour first Kamikaze mission (Y/N)? ")) {
      if (Math.random() > 0.65) hit(io);
      else shotDown(io);
      return true; // straight to "another mission?"
    }
  } else {
    io.println();
    io.println("A Nazi, eh?  Oh well.  Are you going for");
    const target = await io.readChoice("Russia(1), England(2), or France(3) > ", 1, 3);
    if (target === null) return false;
    io.println();
    if (target === 1) {
      io.println("You're nearing Stalingrad.");
    } else if (target === 2) {
      io.println("Nearing London.  Be careful, they've got radar.");
    } else {
      io.println("Nearing Versailles.");
      io.println("Duck soup, they're nearly defenseless.");
    }
  }

  // How experienced are you?
  let missions = 0;
  for (;;) {
    io.println();
    const answer = await io.readNumber("How many missions have you flown> ");
    if (answer === null) return false;
    if (answer < 160) {
      missions = answer;
      break;
    }
    io.println();
    io.println("Missions, not miles...");
    io.println("150 missions is high even for old-timers.");
    io.println("Now then,");
  }

  if (missions >= 100) {
    io.println();
    io.println("That's pushing the odds!");
  } else if (missions < 25) {
    io.println("Fresh out of training, eh?");
  }

  if (missions >= 160 * Math.random()) {
    hit(io);
    return true;
  }

  io.println();
  io.println(`Missed target by ${Math.floor(2 + 30 * Math.random())} miles!`);
  io.println("Now you're really in for it !!");
  io.println();
  io.println("Does the enemy have Guns(1),");
  const defense = await io.readChoice("Missiles(2) or Both(3)> ", 1, 3);
  if (defense === null) return false;

  let gunnerRate = 0;
  if (defense !== 2) {
    io.println();
    io.println("What's the percent hit rate of enemy");
    const rate = await io.readNumber("gunners (10 to 50)> ");
    if (rate === null) return false;
    if (rate < 10 || rate > 50) {
      io.println("You lie, but you'll pay...");
      shotDown(io);
      return true;
    }
    gunnerRate = rate;
  }

  const missileBonus = defense > 1 ? 35 : 0;
  if (gunnerRate + missileBonus > 100 * Math.random()) {
    shotDown(io);
  } else {
    io.println();
    io.println(paint(ROLE.good, "You made it through tremendous flak!!"));
  }
  return true;
}

export async function run(io: GameIO): Promise<void> {
  for (;;) {
    if (!(await mission(io))) return;
    if (!(await io.readYesNo("\r\nAnother mission (Y/N)? "))) {
      io.println();
      io.println("Chicken !!!");
      return;
    }
  }
}
