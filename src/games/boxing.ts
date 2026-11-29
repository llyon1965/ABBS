// Ported from GAMES_128_3.bas lines 7015-7710 ("Boxing" - Olympic style).
// Three rounds, best of three; each round is seven exchanges, and every
// exchange is either one of YOUR punches (you choose 1 full swing, 2 hook,
// 3 uppercut, 4 jab) or one of the COMPUTER's (chosen at random) - a 50/50
// coin flip per exchange (line 7155: a roll of 6-10 out of 10 is his).
//
// Before the fight you name your boxer's BEST punch (a bonus) and his
// VULNERABILITY (the punch that always connects against him), and the
// computer secretly gets its own; they are always different (lines
// 7090-7100). Points are scored per round (X yours, GT his); a round is
// yours only if you score MORE (ties go to the computer, line 7625). A
// full swing that connects when you already have over 35 points in the
// round - or his equivalent - is a KNOCKOUT and ends the fight.
//
// Point values, from the source:
//   yours: using your best punch +2; jab +3 (63% to land, or always vs a
//   jab-vulnerable foe); full swing +15; hook +7; uppercut +4.
//   his:   using his best punch +2; jab +5; full swing +15; hook +7 then
//   +5; uppercut +8 - and your counter-hook (+5) when you block.
//
// Deliberate differences from the original:
//   * Line 7255 tests the computer's vulnerability against 4 (a JAB) for
//     YOUR FULL SWING - a copy of the jab line. A full swing is punch 1, so
//     it tests against 1 here.
//   * His hook (line 7535) has no GOTO after it, so it falls straight into
//     his uppercut code, giving a two-punch combination ("...and again!"
//     then "is attacked by an uppercut"). That is kept - it reads as
//     intended - but is worth knowing.
//   * A blank line at a prompt quits the fight; an out-of-range punch
//     number says "Try again...".

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Boxing";
export const DESCRIPTION = "Olympic boxing - 3 rounds, best of three, against the computer.";

const FOE = "Computer";

const rand = (n: number): number => Math.floor(Math.random() * n);

export async function run(io: GameIO): Promise<void> {
  const you = io.playerName;

  io.println();
  io.println(paint(ROLE.heading, "Boxing Olympic style"));
  io.println("(3 rounds -- 2 out of 3 wins)");
  io.println();
  io.println("Different punches are:");
  io.println(" 1 Full swing");
  io.println(" 2 Hook");
  io.println(" 3 Uppercut");
  io.println(" 4 Jab");

  const best = await io.readChoice("What is your man's best> ", 1, 4);
  if (best === null) return;
  const vuln = await io.readChoice("What is his vulnerability> ", 1, 4);
  if (vuln === null) return;

  let foeBest = 0;
  let foeVuln = 0;
  do {
    foeBest = 1 + rand(4);
    foeVuln = 1 + rand(4);
  } while (foeBest === foeVuln);

  io.println();
  io.println(`${FOE}'s advantage is ${foeBest} and`);
  io.println("vulnerability is secret.");

  let x = 0; // your points this round
  let gt = 0; // his points this round

  /** Your punch. Returns true if it was a knockout. */
  const yourPunch = (p: number): boolean => {
    if (p === best) x += 2;
    if (p === 1) {
      io.println(`${you} swings and`);
      if (foeVuln === 1 || rand(30) + 1 < 10) {
        io.println(paint(ROLE.good, "HE CONNECTS!"));
        if (x > 35) return true;
        x += 15;
      } else {
        io.println(" HE MISSES");
      }
    } else if (p === 2) {
      io.println(`${you} gives the hook...`);
      if (foeVuln === 2 || rand(2) + 1 !== 1) {
        if (foeVuln !== 2) io.println("CONNECTS...");
        x += 7;
      } else {
        io.println("BUT IT'S BLOCKED!!!!!!!!!!!");
      }
    } else if (p === 3) {
      io.println(`${you} tries an uppercut`);
      if (foeVuln === 3 || rand(100) + 1 < 51) {
        io.println("AND HE CONNECTS!");
        x += 4;
      } else {
        io.println(" AND IT'S BLOCKED (LUCKY BLOCK!)");
      }
    } else {
      io.println(`${you} jabs at ${FOE}'s head`);
      if (foeVuln === 4 || rand(8) + 1 >= 4) x += 3;
      else io.println("IT'S BLOCKED");
    }
    return false;
  };

  /** His punch. Returns true if YOU were knocked out. */
  const foePunch = (): boolean => {
    const mt = 1 + rand(4);
    if (mt === foeBest) gt += 2;

    if (mt === 1) {
      io.println(`${FOE} takes a full swing and`);
      if (vuln === 1 || rand(60) + 1 < 30) {
        io.println(paint(ROLE.bad, " POW!!!!! HE HITS HIM RIGHT IN THE FACE"));
        if (gt > 35) return true;
        gt += 15;
      } else {
        io.println(" BUT IT'S BLOCKED !");
      }
      return false;
    }

    if (mt === 2) {
      io.println(paint(ROLE.bad, `${FOE} gets ${you} in the jaw (OUCH!)`));
      gt += 7;
      io.println("....AND AGAIN!");
      gt += 5;
      if (gt > 35) return true;
      // falls through into the uppercut, as in the original
    }

    if (mt === 2 || mt === 3) {
      io.println(`${you} is attacked by an uppercut`);
      io.println("(OH,OH)....");
      if (vuln === 3 || rand(200) + 1 <= 75) {
        io.println(` AND ${FOE} CONNECTS...`);
        gt += 8;
      } else {
        io.println(` BLOCKS AND HITS ${FOE}`);
        io.println(" WITH A HOOK.");
        x += 5;
      }
      return false;
    }

    io.println(`${FOE} jabs and`);
    if (vuln === 4) {
      gt += 5;
    } else if (rand(7) + 1 > 4) {
      io.println(" BLOOD SPILLS !!!");
      gt += 5;
    } else {
      io.println(" IT'S BLOCKED !");
    }
    return false;
  };

  const goodbye = (): void => {
    io.println();
    io.println("And now goodbye from the Olympic arena.");
  };

  let foeRounds = 0;
  let yourRounds = 0;

  for (let round = 1; round <= 3; round++) {
    if (foeRounds >= 2) {
      io.println(`${FOE} wins (nice going) ${FOE}`);
      goodbye();
      return;
    }
    if (yourRounds >= 2) {
      io.println(paint(ROLE.good, `${you} amazingly wins`));
      goodbye();
      return;
    }

    x = 0;
    gt = 0;
    io.println();
    io.println(paint(ROLE.heading, `Round ${round} begins...`));

    for (let exchange = 1; exchange <= 7; exchange++) {
      io.println();
      if (rand(10) + 1 > 5) {
        if (foePunch()) {
          io.println(paint(ROLE.bad, `${you} is knocked cold--`));
          io.println(paint(ROLE.bad, `${FOE} is the champ`));
          goodbye();
          return;
        }
      } else {
        const punch = await io.readChoice(`${you}'s punch> `, 1, 4);
        if (punch === null) return;
        if (yourPunch(punch)) {
          io.println(paint(ROLE.good, `${FOE} is knocked cold--`));
          io.println(paint(ROLE.good, `${you} is the champ`));
          goodbye();
          return;
        }
      }
    }

    io.println();
    if (x > gt) {
      io.println(paint(ROLE.good, `${you} wins round ${round}`));
      yourRounds++;
    } else {
      io.println(paint(ROLE.bad, `${FOE} wins round ${round}`));
      foeRounds++;
    }
  }

  io.println();
  if (foeRounds >= 2) io.println(paint(ROLE.bad, `${FOE} wins (nice going) ${FOE}`));
  else io.println(paint(ROLE.good, `${you} amazingly wins`));
  goodbye();
}
