// Ported from GAMES_128_3.bas lines 6015-6610 ("War"). A two-move war game
// against the computer: split 72,000 soldiers among Army, Navy and Air
// Force, make one opening attack, then one follow-up attack, and the
// surviving strengths decide the war. There is no replay; a blank or
// non-numeric answer quits.
//
// The computer's forces are fixed at 30,000 army / 20,000 navy / 22,000
// air (lines 6065-6075; the prompts show them). Traced rules:
//   OPENING ATTACK (you choose a service and a number of men, at most what
//   that service has). Outcome bands (lines 6115-6335):
//     Army : compares your men with a fraction of YOUR army - under 1/3
//            wasted, 1/3-2/3 partial success, over 2/3 a costly big result.
//     Navy : the same bands but measured against the COMPUTER's navy.
//     Air  : bands measured against YOUR air force.
//   (That asymmetry is in the original - it is kept.)
//   FOLLOW-UP ATTACK (lines 6360-6545): measured against the computer's
//   half-strength (or half the air force, where a SMALL raid actually
//   wins outright - "one of your planes crashed into my house").
//   VERDICT (lines 6560-6605): your total vs the computer's - more than
//   1.5x its total wins, under 2/3 loses, otherwise a peace treaty.
//
// Deliberate differences from the original:
//   * Line 6150 (army partial-success) builds its "You lost X men but I
//     lost ..." text but never prints it (no GOSUB 66 before the jump),
//     and sets the computer's army to 0 even though the text says it lost
//     TWO THIRDS. The line is printed and the army is left at one third.
//   * Line 6205's text says "my ARMY" for a NAVY attack; "navy" here.
//   * An out-of-range service or move choice re-asks (the original fell
//     through to the army branch by accident of ON...GOTO).
//   * Distributing more than 72,000 soldiers says so instead of silently
//     re-asking.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "War";
export const DESCRIPTION = "Split your forces between army, navy and air force and fight.";

const TOTAL_FORCES = 72000;

const show = (n: number): string => String(Math.round(n));

/** Blank, non-numeric, or over 5 digits quits (null), as in the original. */
async function ask(io: GameIO, prompt: string): Promise<number | null> {
  const n = await io.readNumber(prompt);
  if (n === null || n > 99999) return null;
  return n;
}

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println(paint(ROLE.heading, "I am at war with you."));
  io.println("We have 72000 soldiers apiece.");

  let army = 0;
  let navy = 0;
  let air = 0;
  for (;;) {
    io.println();
    io.println("Distribute your forces.");
    io.println("       Me       You");
    const a = await ask(io, "Army  30000   > ");
    if (a === null) return;
    const n = await ask(io, "Navy  20000   > ");
    if (n === null) return;
    const f = await ask(io, "A.F.  22000   > ");
    if (f === null) return;
    if (a + n + f > TOTAL_FORCES) {
      io.println(`That is more than ${TOTAL_FORCES} soldiers!`);
      continue;
    }
    army = a;
    navy = n;
    air = f;
    break;
  }

  let d = 30000; // computer army
  let e = 20000; // computer navy
  let f = 22000; // computer air force

  const bigResult = (): void => {
    io.println();
    io.println("You sunk 1 of my patrol boats but");
    io.println("I wiped out 2");
    io.println("of your a.f. bases and 3 army bases.");
    army = Math.floor(army / 3);
    air = Math.floor(air / 3);
    e = Math.floor((2 * e) / 3);
  };

  // ---- opening attack ----
  io.println();
  io.println("You attack first:");
  io.println("1 for Army");
  io.println("2 for Navy");
  const first = await io.readChoice("3 for Air Force> ", 1, 3);
  if (first === null) return;

  let men = 0;
  for (;;) {
    io.println();
    const m = await ask(io, "How many men> ");
    if (m === null) return;
    const have = first === 1 ? army : first === 2 ? navy : air;
    if (m > have) continue;
    men = m;
    break;
  }

  if (first === 1) {
    if (men < army / 3) {
      io.println();
      io.println(`You lost ${men} men from your army.`);
      army = Math.floor(army - men);
    } else if (men < (2 * army) / 3) {
      const enemyLoss = Math.floor((2 * d) / 3);
      io.println();
      io.println(`You lost ${Math.floor(men / 3)} men but I lost ${enemyLoss}`);
      army = Math.floor(army - men / 3);
      d -= enemyLoss;
    } else {
      bigResult();
    }
  } else if (first === 2) {
    if (men < e / 3) {
      io.println();
      io.println("Your attack was stopped!");
      navy = Math.floor(navy - men);
    } else if (men < (2 * e) / 3) {
      io.println();
      io.println(`You destroyed ${Math.floor((2 * e) / 3)} of my navy`);
      e = Math.floor(e / 3);
    } else {
      bigResult();
    }
  } else if (men < air / 3) {
    io.println();
    io.println("Your attack was wiped out.");
    air = Math.floor(air - men);
  } else if (men < (2 * air) / 3) {
    io.println("We had a dogfight.  You won and");
    io.println("finished your mission.");
    d = Math.floor((2 * d) / 3);
    e = Math.floor(e / 3);
    f = Math.floor(f / 3);
  } else {
    io.println();
    io.println("You wiped out one of my army patrols,");
    io.println("but I destroyed");
    io.println("2 navy bases and bombed 3 army bases.");
    army = Math.floor(army / 4);
    navy = Math.floor(navy / 3);
    d = Math.floor((2 * d) / 3);
  }

  io.println();
  io.println(paint(ROLE.key, "        You       Me"));
  io.println(`Army  ${show(army)}  ${show(d)}`);
  io.println(`Navy  ${show(navy)}  ${show(e)}`);
  io.println(`A.F.  ${show(air)}  ${show(f)}`);

  // ---- follow-up attack ----
  io.println();
  io.println("What is your next move?");
  io.println("Army=1  Navy=2  Air Force=3");
  const second = await io.readChoice("> ", 1, 3);
  if (second === null) return;

  let sent = 0;
  for (;;) {
    io.println();
    const m = await ask(io, "How many men> ");
    if (m === null) return;
    const have = second === 1 ? army : second === 2 ? navy : air;
    if (m > have) continue;
    sent = m;
    break;
  }

  let won = false;
  if (second === 1) {
    io.println();
    if (sent < d / 2) {
      io.println(paint(ROLE.bad, "I wiped out your attack!"));
      army -= sent;
    } else {
      io.println(paint(ROLE.good, "You destroyed my army!"));
      d = 0;
    }
  } else if (second === 2) {
    io.println();
    if (sent < e / 2) {
      io.println("I sunk 2 of your battleships,");
      io.println("and my air force");
      io.println("wiped out your unguarded capitol.");
      army /= 4;
      navy /= 2;
    } else {
      io.println("Your navy shot down three of");
      io.println("my XIII planes,");
      io.println("and sunk 3 battleships.");
      f = (2 * f) / 3;
      e /= 2;
    }
  } else if (sent > f / 2) {
    io.println();
    io.println("My navy and air force in a combined");
    io.println("attack left your country in shambles.");
    army /= 3;
    navy /= 3;
    air /= 3;
  } else {
    io.println("One of your planes crashed");
    io.println("into my house.  I am dead.");
    io.println("My country fell apart.");
    won = true;
  }

  // ---- the verdict ----
  if (!won) {
    io.println();
    io.println("From the results of both of your attacks");
    const yours = army + navy + air;
    const theirs = d + e + f;
    if (yours > 1.5 * theirs) won = true;
    else if (yours < (2 / 3) * theirs) {
      io.println();
      io.println(paint(ROLE.bad, "You lost.  I conquered your country."));
      io.println("It serves you");
      io.println("right for playing this stupid game!!");
      return;
    } else {
      io.println();
      io.println(paint(ROLE.warn, "The Treaty of Paris concluded"));
      io.println("that we take our");
      io.println("respective countries and live in peace.");
      return;
    }
  }
  io.println();
  io.println(paint(ROLE.good, "You won, oh! shucks!!!!"));
}
