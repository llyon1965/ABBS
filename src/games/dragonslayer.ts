// Ported from GAMES_128_10.bas lines 29999-31220 ("Dragonslayer"). You are
// sent to slay a dragon. Choose an armament, then each turn choose:
//   1 shoot an arrow   2 stab with your sword   3 advance one pace
//   4 retreat          5 run away
// The dragon breathes fire after almost every move of yours; your shield can
// take only so many blasts. Arrows hit with probability 1/(paces+1) - so they
// get better as you close in - and the sword only works from ONE pace away
// (then a 50% chance). Each hit takes your weapon's damage off the dragon's
// 6 life points. Advance to zero paces and you walk straight into it.
//
// Armaments (lines 30485-30520): every one gives a random distance of 2-20
// paces; 1 = short sword (damage 3), large shield, 10 arrows; 2 = long
// sword (damage 1), medium shield, 5 arrows; 3 = enchanted sword (damage 2),
// small shield, 8 arrows. The original's numbers make choice 1 the strongest
// by a wide margin (most arrows, best shield, hardest-hitting); they are kept.
// (The original menu advertised only 3 arrows for choice 3, but line 30510
// actually gives 8; the menu here says 8.)
//
// The original keeps a hall of fame: whoever last slew the dragon is "the
// current Dragonslayer" and may not challenge again until someone else takes
// the title. That record is a row in the `game_champions` table (see db.ts);
// an empty one starts with "THE SHODAN", the original's default.
//
// Deliberate differences from the original:
//   * THE 10-CREDIT REWARD IS OMITTED. Line 30387 adds 10 credits to the
//     caller's real BBS balance on a win. Credits were dropped from the port
//     ("all files free"); the win itself is unchanged.
//   * The menu said "Retreat 1" but the code moves you back TWO paces (line
//     30190, "Chicken!"); the menu now just says "Retreat" and the two-pace
//     retreat is kept.
//   * The full-screen PETSCII dragon picture and the "welcome back / times
//     played this call" screen are replaced by a small ASCII title.
//   * The original let user #1 (the sysop) challenge even as champion; this
//     port has no such exemption (a sysop who wants another go can edit the
//     game_champions row).
//   * Non-numeric or blank input at the choice prompts quits.

import { GameIO } from "./engine";
import { gauge, paint, ROLE } from "../screen";
import { getGameChampion, setGameChampion } from "../db";

export const NAME = "Dragonslayer";
export const DESCRIPTION = "Slay the dragon with sword, bow and shield - and take the champion's title.";

const rand = (n: number): number => Math.floor(Math.random() * n);
const GAME = "dragonslayer";

/** Picks 1..count, never the same as `previous` (the original re-rolled so
 *  a message could not repeat back-to-back). */
function pickDifferent(count: number, previous: number): number {
  for (;;) {
    const n = 1 + rand(count);
    if (n !== previous) return n;
  }
}

const HIT_LINES: string[][] = [
  ["The DRAGON lets out a roar!", "It connected with his leg."],
  ["The DRAGON screams with pain!", "You just hit him in the foot."],
  ["The DRAGON rears back and roars in pain!", "Boy is he pissed!"],
  ["The DRAGON doubles over in pain!", "You hit him dead center."],
];

const ARROW_MISS: string[][] = [
  ["Plink!", "Too weak it bounced off his head!"],
  ["Missed!", "Come on you can do better than that!"],
  ["Missed!", "And you call yourself a DRAGONSLAYER!"],
  ["Where'd it go?", "Wow! Talk about missing by a mile!"],
  ["Ho hum...missed....", "Doesn't anyone know the bow?"],
  ["Plop....", "Try pulling the ARROW back next time!"],
];

const SWORD_MISS: string[][] = [
  ["Weak thrust", "Try lifting weights at Shodan's Gym"],
  ["Missed!", "Come'on he's right in front of you!"],
  ["Thud!", "Ever thought of sharpening that thing!"],
  ["Wow!", "You knocked off 1 whole scale.."],
  ["Come'on!", "Have you ever thought of taking lessons"],
  ["Twang!!!", "Next time try holding on to the sword!"],
];

const FIRE_LINES: string[][] = [
  ["The DRAGONS blows flames all over", "your body!"],
  ["You blew it! You let your shield", "down just as the DRAGON", "let loose his FIRE."],
  ["The DRAGON lets loose a nasty", "blow. Another one bites the dust!"],
  ["Quick duck! Too late. Your shield", "melts away!"],
  ["The DRAGONS flames fly. Your shield", "fails you!"],
  ["The DRAGON belches. A bright blue", "flame flashes all around you!"],
  ["The DRAGON stomps on you and then", "blasts you with his BREATH!"],
  ["You should have tried Shogun!", "The DRAGON flames ya!"],
];

const DEATH_LINES = [
  "You're ROASTED ALIVE!",
  "You're vaporized!!!",
  "You're Southern Fried Chicken!",
  "You're A PILE OF BURNT FLESH!",
];

function title(io: GameIO, champion: string, since: string): void {
  io.println();
  io.println("         /\\    /\\");
  io.println("        /  \\__/  \\        ~~~~~");
  io.println("       /   (o  o)  \\______/  ~~~~~");
  io.println("      /     \\==/    ~~~~~~~  ~~~~");
  io.println("     /   ____\\/____  ~~~~~   ~~~");
  io.println("     \\__/  /\\  /\\  \\_/ ~~~~");
  io.println();
  io.println(`  CURRENT CHAMP: ${champion}${since ? `  (since ${since.slice(0, 10)})` : ""}`);
  io.println();
}

type Result = "won" | "died" | "ran" | "quit";

async function fight(io: GameIO, arrows: number, paces: number, shield: number, damage: number): Promise<Result> {
  let dragon = 6;
  const startShield = shield; // for the gauge only
  const startArrows = arrows;
  let lastHit = 0;
  let lastArrowMiss = 0;
  let lastSwordMiss = 0;
  let lastFire = 0;
  let lastDeath = 0;

  io.println();
  io.println(`Welcome ${io.playerName}`);
  io.println("Master DRAGONSLAYER, the DRAGON awaits");
  io.println("You must be 1 pace away");
  io.println("from the DRAGON to be able");
  io.println("to use your sword.");
  io.println(`You have a BOW, but only ${arrows} ARROWS.`);
  io.println("You have a SHIELD, but it can only take");
  io.println(`${shield} HITS of FIRE`);
  io.println("The SWORD or the ARROW will kill the");
  io.println("DRAGON if your aim is true.");

  const die = (): void => {
    lastFire = pickDifferent(FIRE_LINES.length, lastFire);
    io.println();
    for (const line of FIRE_LINES[lastFire - 1]) io.println(paint(ROLE.bad, line));
    lastDeath = pickDifferent(DEATH_LINES.length, lastDeath);
    io.println();
    io.println(paint(ROLE.bad, DEATH_LINES[lastDeath - 1]));
  };

  /** The dragon's breath after your move. Returns true if it killed you. */
  const fire = (): boolean => {
    io.println();
    io.println(paint(ROLE.warn, "A blast of FIRE curls from the"));
    io.println(paint(ROLE.warn, "DRAGON'S nostrils!"));
    if (rand(25) < paces) {
      io.println();
      io.println(paint(ROLE.good, "Lucky you!  It missed!"));
      return false;
    }
    shield -= 1;
    if (shield < 0) {
      die();
      return true;
    }
    io.println();
    io.println("Your shield protects you from the blast.");
    return false;
  };

  /** A hit on the dragon. Returns true if that killed it. */
  const hit = (): boolean => {
    dragon -= damage;
    if (dragon <= 0) return true;
    lastHit = pickDifferent(HIT_LINES.length, lastHit);
    io.println();
    for (const line of HIT_LINES[lastHit - 1]) io.println(paint(ROLE.good, line));
    return false;
  };

  for (;;) {
    io.println();
    io.println(`You are ${paces} paces from the DRAGON.`);
    io.println(`SHIELD STRENGTH [${shield}]  ${gauge(shield, startShield, 10)}`);
    io.println(`         ARROWS [${arrows}]  ${gauge(arrows, startArrows, 10)}`);
    io.println();
    io.println("1: Shoot arrow");
    io.println("2: Stab dragon");
    io.println("3: Advance 1");
    io.println("4: Retreat");
    io.println("5: Run like hell!");
    const choice = await io.readChoice("\r\nChoose [1-5] ", 1, 5);
    if (choice === null) return "quit";

    if (choice === 5) {
      io.println();
      io.println("You turn and run back to your castle!");
      io.println("Wait till THE SHODAN hears about this!");
      return "ran";
    }

    let killedDragon = false;
    let mustFire = true;

    if (choice === 1) {
      if (arrows === 0) {
        io.println();
        io.println("You're out of arrows!");
      } else if (rand(paces + 1) === paces) {
        killedDragon = hit();
        mustFire = false;
      } else {
        arrows -= 1;
        lastArrowMiss = pickDifferent(ARROW_MISS.length, lastArrowMiss);
        io.println();
        for (const line of ARROW_MISS[lastArrowMiss - 1]) io.println(line);
      }
    } else if (choice === 2) {
      if (paces > 1) {
        io.println();
        io.println("You have stabbed the air!");
        io.println("You must be 1 pace away to");
        io.println("use your sword!");
      } else if (rand(2) === 1) {
        killedDragon = hit();
        mustFire = false;
      } else {
        lastSwordMiss = pickDifferent(SWORD_MISS.length, lastSwordMiss);
        io.println();
        for (const line of SWORD_MISS[lastSwordMiss - 1]) io.println(line);
      }
    } else if (choice === 3) {
      paces -= 1;
      if (paces === 0) {
        io.println();
        io.println(paint(ROLE.bad, "You moron!"));
        io.println(paint(ROLE.bad, "You've walked right into the DRAGON!"));
        io.println(paint(ROLE.bad, "<< you're dead! >>"));
        return "died";
      }
      if (arrows === 0) {
        io.println();
        io.println("You're out of arrows!");
      }
    } else {
      paces += 2;
      io.println();
      io.println("CHICKEN!");
      io.println("Come back & fight like a SAMURAI!");
    }

    if (killedDragon) return "won";
    if (mustFire && fire()) return "died";
  }
}

export async function run(io: GameIO): Promise<void> {
  const me = io.playerName.toUpperCase();
  const record = getGameChampion(GAME);
  const champion = record ? record.champion : "THE SHODAN";

  io.println();
  io.println(paint(ROLE.heading, "---[= ENTERING DRAGONSLAYER =]---"));
  if (champion.toUpperCase() === me) {
    io.println();
    io.println("You are the current dragonslayer!");
    return;
  }

  title(io, champion, record ? record.achieved_at : "");
  await io.readLine("Press Enter to continue... ");

  for (;;) {
    io.println();
    io.println("You must buy a SWORD, a SHIELD");
    io.println("AND a BOW & ARROWS.");
    io.println("Choose your armament:");
    io.println("1: Short Sword");
    io.println("   Large Shield");
    io.println("   Bow (10 ARROWS)");
    io.println("2: Long Sword");
    io.println("   Medium Shield");
    io.println("   Bow (5 ARROWS)");
    io.println("3: Enchanted Sword");
    io.println("   Small Shield");
    io.println("   Bow (8 ARROWS)");
    const armament = await io.readChoice("\r\n     CHOICE [1-3]  ", 1, 3);
    if (armament === null) return;

    const paces = 2 + rand(19);
    let arrows = 0;
    let shield = 0;
    let damage = 0;
    if (armament === 1) {
      arrows = 10;
      shield = 1 + (paces - rand(paces));
      damage = 3;
    } else if (armament === 2) {
      arrows = 5;
      shield = 1 + (paces - rand(paces + 1));
      damage = 1;
      if (shield < 1) shield = 4;
    } else {
      arrows = 8;
      shield = 1 + (paces - rand(paces + 3));
      damage = 2;
      if (shield < 1) shield = 5;
    }

    const result = await fight(io, arrows, paces, shield, damage);
    if (result === "quit") return;

    if (result === "won") {
      io.println();
      io.println(paint(ROLE.good, "You've done it!"));
      io.println();
      io.println(paint(ROLE.good, "Hail the great DRAGONSLAYER!"));
      setGameChampion(GAME, io.playerName);
      io.println();
      io.println(`${io.playerName} is now the champion.`);
      return;
    }

    io.println();
    io.println("Do you wish to play DRAGONSLAYER again");
    if (!(await io.readYesNo("(Y/N)? "))) return;
  }
}
