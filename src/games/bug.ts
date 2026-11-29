// Ported from GAMES_128_7.bas lines 24060-26550 ("Bug"). A dice race: you
// and the computer each build a bug from six kinds of part, one die roll
// per turn each:
//   1 body    2 neck   3 head   4 feelers (two)   5 tail   6 legs (six)
// A roll only adds a part if the parts it depends on are there: a neck
// needs a body, a head needs a neck, feelers need a head, a tail needs a
// body, legs need a body. First to finish wins; if both finish in the same
// round it is a draw of a kind ("Your bug is finished" / "My bug is
// finished"). After any round in which either bug changed, you may see
// pictures of both bugs (drawn in text: A/F feelers, H head, N neck,
// B body, T tail, L legs).
//
// Deliberate differences from the original:
//   * THE COMPUTER'S FINISH TEST WAS WRONG. Line 25690 finishes the
//     computer's bug when it has two feelers, a BODY and six legs - the
//     tail is never checked - whereas yours (line 25650) needs the tail.
//     The computer could therefore win without a tail. It needs a tail, like
//     you (a body is implied by having legs or feelers).
//   * Rounds in which nothing changes loop silently; a guard stops a run
//     from spinning forever (it cannot happen in practice, but a loop that
//     "cannot" run forever is not one to trust on a shared server).
//   * A blank line at the picture prompt quits the game, as everywhere
//     else in the original.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Bug";
export const DESCRIPTION = "A dice race - finish building your bug before the computer finishes its own.";

interface BugParts {
  body: boolean;
  neck: boolean;
  head: boolean;
  feelers: number;
  tail: boolean;
  legs: number;
}

const newBug = (): BugParts => ({ body: false, neck: false, head: false, feelers: 0, tail: false, legs: 0 });
const rand = (n: number): number => Math.floor(Math.random() * n);

const finished = (b: BugParts): boolean => b.feelers === 2 && b.tail && b.legs === 6;

/** Applies one die roll to a bug. `you` picks the wording. Returns true if
 *  the bug changed. Mirrors lines 24370-24980 (you) and 25020-25640 (me). */
function applyRoll(io: GameIO, bug: BugParts, roll: number, you: boolean): boolean {
  const say = (mine: string, yours: string): void => {
    io.println();
    io.println(you ? yours : mine);
  };
  const names = ["", "1=BODY", "2=NECK", "3=HEAD", "4=FEELERS", "5=TAIL", you ? "6=LEG" : "6=LEGS"];
  io.println(names[roll]);

  switch (roll) {
    case 1:
      if (bug.body) {
        say("I do not need a body.", "You do not need a body.");
        return false;
      }
      bug.body = true;
      say("I now have a body.", "You now have a body.");
      return true;
    case 2:
      if (bug.neck) {
        say("I do not need a neck.", "You do not need a neck.");
        return false;
      }
      if (!bug.body) {
        say("I do not have a body.", "You do not have a body.");
        return false;
      }
      bug.neck = true;
      say("I now have a neck.", "You now have a neck.");
      return true;
    case 3:
      if (!bug.neck) {
        say("I do not have a neck.", "You do not have a neck.");
        return false;
      }
      if (bug.head) {
        say("I do not need a head.", "You have a head.");
        return false;
      }
      bug.head = true;
      say("I needed a head.", "You needed a head.");
      return true;
    case 4:
      if (!bug.head) {
        say("I do not have a head.", "You do not have a head.");
        return false;
      }
      if (bug.feelers === 2) {
        say("I have 2 feelers already.", "You have two feelers already.");
        return false;
      }
      bug.feelers += 1;
      say("I get a feeler.", "I now give you a feeler");
      return true;
    case 5:
      if (!bug.body) {
        say("I do not have a body.", "You do not have a body.");
        return false;
      }
      if (bug.tail) {
        say("I do not need a tail.", "You already have a tail.");
        return false;
      }
      bug.tail = true;
      say("I now have a tail.", "I now give you a tail.");
      return true;
    default:
      if (bug.legs === 6) {
        say("I have 6 feet.", "You have 6 feet already.");
        return false;
      }
      if (!bug.body) {
        say("I do not have a body.", "You do not have a body.");
        return false;
      }
      bug.legs += 1;
      say(
        `I now have ${bug.legs} leg${bug.legs > 1 ? "s" : ""}.`,
        `You now have ${bug.legs} leg${bug.legs > 1 ? "s" : ""}.`
      );
      return true;
  }
}

function drawBug(io: GameIO, feelerLetter: string, bug: BugParts): void {
  if (bug.feelers > 0) {
    for (let k = 0; k < 4; k++) io.println("          " + `${feelerLetter} `.repeat(bug.feelers));
  }
  if (bug.head) {
    io.println("        HHHHHHH");
    io.println("        H     H");
    io.println("        H O O H");
    io.println("        H     H");
    io.println("        H  V  H");
    io.println("        HHHHHHH");
  }
  if (bug.neck) {
    io.println("          N N");
    io.println("          N N");
  }
  if (bug.body) {
    io.println("     BBBBBBBBBBBB");
    io.println("     B          B");
    io.println("     B          B");
    io.println(bug.tail ? "TTTTTB          B" : "     B          B");
    io.println("     BBBBBBBBBBBB");
  }
  if (bug.legs > 0) {
    for (let k = 0; k < 2; k++) io.println("     " + " L".repeat(bug.legs));
  }
  io.println();
  io.println();
}

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println(paint(ROLE.heading, "The game BUG"));

  if (await io.readYesNo("\r\nDo you want instructions (Y/N)? ")) {
    io.println();
    io.println("The object of BUG is to finish your");
    io.println("bug before I finish mine.  Each number");
    io.println("stands for a part of the bug body.");
    io.println("I will roll the die for you, tell you");
    io.println("what I rolled for you, what the number");
    io.println("stands for, and if you can get the part.");
    io.println("If you can get the part I will give it");
    io.println("to you.");
    io.println("The same will happen on my turn.");
    io.println("If there is a change in either bug I");
    io.println("will give you the option of seeing the");
    io.println("pictures of the bugs.");
    await io.readLine("\r\nPress Enter to continue... ");
    io.println();
    io.println("The numbers stand for parts as follows:");
    io.println();
    io.println("Number   Part     Number of part needed");
    io.println("  1      BODY        1");
    io.println("  2      NECK        1");
    io.println("  3      HEAD        1");
    io.println("  4      FEELERS     2");
    io.println("  5      TAIL        1");
    io.println("  6      LEGS        6");
    await io.readLine("\r\nPress Enter to continue... ");
  }

  const you = newBug();
  const me = newBug();
  let over = 0; // 1 = you finished, 2 = I finished
  let idleRounds = 0;

  for (;;) {
    if (over > 0) {
      io.println();
      io.println("I hope you enjoyed the game,");
      io.println("play it again soon!!");
      return;
    }

    let changed = false;

    io.println();
    const yours = 1 + rand(6);
    io.println(`You rolled a ${yours}`);
    changed = applyRoll(io, you, yours, true) || changed;

    io.println();
    const mine = 1 + rand(6);
    io.println(`I rolled a ${mine}`);
    changed = applyRoll(io, me, mine, false) || changed;

    if (finished(you)) {
      io.println();
      io.println(paint(ROLE.good, "Your bug is finished."));
      over += 1;
    }
    if (finished(me)) {
      io.println();
      io.println(paint(ROLE.bad, "My bug is finished."));
      over += 2;
    }

    if (!changed) {
      if (++idleRounds > 10000) return;
      continue;
    }
    idleRounds = 0;

    io.println();
    io.println("Do you want the pictures?");
    io.println("Enter [return] to end.");
    const answer = (await io.readLine("Else enter 'Y' or 'N'> ")).trim();
    if (answer === "") return;
    if (answer.toUpperCase().startsWith("N")) continue;

    io.println();
    io.println(paint(ROLE.heading, "***** Your bug *****"));
    io.println();
    drawBug(io, "A", you);
    io.println(paint(ROLE.heading, "****** My bug ******"));
    io.println();
    drawBug(io, "F", me);
  }
}
