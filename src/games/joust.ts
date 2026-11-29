// Ported from GAMES_128_1.bas lines 14025-14520 ("Joust"). A medieval
// jousting tournament: beat four knights in a row to win the princess.
//
// Each joust round:
//   1. The caller picks an AIMING POINT (1-8) for their lance and a DEFENSE
//      (1-6). The menu at lines 14185-14240 lists a defense subset that
//      depends on the aiming point, but the code (line 14250) only checks
//      that the number is 1-6, so the list is advisory; that is kept.
//   2. The opponent picks a random aiming point D (1-8). The result of
//      HIS lance against YOUR defense comes from an 8x6 table (lines
//      14255-14295), printed first.
//   3. YOUR attack quality E (a d6) is rolled, but which values are
//      allowed depends on D (lines 14345-14375, a rejection loop): D of
//      1/5/7 needs E>=4, D=2 needs E>=3, D=3/6 anything, D=4 rejects 1 and
//      3, D=8 rejects 2 and 3. The result of YOUR lance comes from a 6x8
//      table (E by your aiming point, lines 14385-14410).
//   4. Each side is either UNSEATED (5) or not (0). Neither unseated: try
//      again against the same knight (ready to "try again"). Both: you
//      both lose. Only you: you win the joust. Only him: you lose.
//
// The two tables below are direct transcriptions of the ON...GOTO lists;
// each entry is the original line number of the result text, so they can be
// checked against the source line by line.
//
// Deliberate differences from the original:
//   * Line 14450 ("You injured and unseated your opponent") set the wrong
//     variable (T=5 instead of G=5), so it never counted as unseating him
//     unless G happened to be left at 5 from an earlier round. It counts
//     here, as obviously intended.
//   * Line 14455 said "You broke OUR lance"; fixed to "your".
//   * At the prompts, a blank line quits and an out-of-range number
//     re-asks (the original quit on a bad defense number).

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Joust";
export const DESCRIPTION = "A medieval tournament - beat four knights to win the princess.";

interface Result {
  lines: string[];
  unseated: boolean;
}

// What the OPPONENT's lance does to you (lines 14300-14340).
const AGAINST_YOU: Record<number, Result> = {
  14300: { lines: ["He missed you!"], unseated: false },
  14305: { lines: ["He hit your shield but it glanced off."], unseated: false },
  14310: { lines: ["He knocked off your helm!"], unseated: false },
  14315: { lines: ["He broke his lance."], unseated: false },
  14320: { lines: ["He has unseated you (THUD!)"], unseated: true },
  14325: {
    lines: ["He has broken his lance,", "injured and unseated you (OUCH!)"],
    unseated: true,
  },
  14335: { lines: ["He has injured and", "unseated you (CRASH!)"], unseated: true },
  14340: {
    lines: ["He has broken his lance and", "unseated you (CLANG!)"],
    unseated: true,
  },
};

// What YOUR lance does to him (lines 14415-14455).
const AGAINST_HIM: Record<number, Result> = {
  14415: { lines: ["You missed him (HISS!)"], unseated: false },
  14420: { lines: ["You hit his shield but glanced off."], unseated: false },
  14425: { lines: ["You knocked off his helm!(CHEERS!)"], unseated: false },
  14430: { lines: ["You broke your lance(CRACK...)"], unseated: false },
  14435: { lines: ["You unseated him", "(LOUD CHEERS AND HUZZAHS!!)"], unseated: true },
  14440: {
    lines: ["You broke your lance,", "but unseated and injured your foe."],
    unseated: true,
  },
  14450: { lines: ["You injured and unseated your opponent."], unseated: true },
  14455: { lines: ["You broke your lance,", "but unseated your opponent."], unseated: true },
};

// Rows are the opponent's aiming point D (1-8); columns are YOUR defense (1-6).
const OPPONENT_TABLE: number[][] = [
  [14300, 14300, 14300, 14310, 14320, 14300], // D=1
  [14325, 14320, 14305, 14315, 14340, 14335], // D=2
  [14325, 14320, 14305, 14315, 14340, 14335], // D=3
  [14305, 14300, 14315, 14305, 14305, 14320], // D=4
  [14315, 14340, 14300, 14315, 14300, 14315], // D=5
  [14340, 14305, 14315, 14340, 14325, 14315], // D=6
  [14305, 14300, 14340, 14305, 14305, 14305], // D=7
  [14315, 14305, 14325, 14315, 14325, 14315], // D=8
];

// Rows are YOUR attack roll E (1-6); columns are YOUR aiming point (1-8).
const YOUR_TABLE: number[][] = [
  [14415, 14435, 14440, 14420, 14430, 14455, 14420, 14430], // E=1
  [14415, 14430, 14435, 14415, 14455, 14420, 14415, 14420], // E=2
  [14415, 14415, 14420, 14430, 14415, 14430, 14455, 14435], // E=3
  [14425, 14430, 14430, 14420, 14430, 14455, 14420, 14430], // E=4
  [14435, 14430, 14455, 14420, 14415, 14440, 14420, 14440], // E=5
  [14415, 14415, 14450, 14435, 14430, 14430, 14420, 14430], // E=6
];

function rollAllowedAttack(opponentAim: number): number {
  for (;;) {
    const e = 1 + Math.floor(Math.random() * 6);
    switch (opponentAim) {
      case 1:
      case 5:
      case 7:
        if (e < 4) continue;
        break;
      case 2:
        if (e < 3) continue;
        break;
      case 4:
        if (e === 1 || e === 3) continue;
        break;
      case 8:
        if (e === 2 || e === 3) continue;
        break;
      // 3 and 6: any roll is allowed
    }
    return e;
  }
}

/** The (advisory) defense menu for each aiming point, lines 14190-14240. */
function defenseMenu(aim: number): string[] {
  switch (aim) {
    case 2:
      return [" 3-LEFT LEAN, 4-STEADY SEAT,", " 5-SHIELD HIGH, 6-SHIELD HIGH LOW."];
    case 3:
    case 6:
      return [
        " 1-LOWER HELM, 2-RIGHT LEAN,",
        " 3-LEFT LEAN, 4-STEADY SEAT,",
        " 5-SHIELD HIGH, 6-SHIELD LOW.",
      ];
    case 4:
      return [" 2-RIGHT LEAN, 4-STEADY SEAT,", " 5-SHIELD HIGH, 6-SHIELD LOW."];
    case 8:
      return [" 1-LOWER HELM, 4-STEADY SEAT,", " 5-SHIELD HIGH, 6-SHIELD LOW."];
    default: // 1, 5, 7
      return [" 4-STEADY SEAT, 5-SHIELD HIGH, 6-SHIELD LOW."];
  }
}

function introduceOpponent(io: GameIO, n: number): void {
  io.println();
  if (n === 1) {
    io.println("This is your first joust.");
    io.println("You are up against the Gold Knight.");
  } else if (n === 2) {
    io.println("This is your second joust.");
    io.println("Your opponent is the Silver Knight.");
  } else if (n === 3) {
    io.println("You are doing well!  Your third");
    io.println("joust is against the Red Knight.");
  } else {
    io.println("This is your final test!!");
    io.println("If you win this one the princess");
    io.println("is yours!!  This fight is");
    io.println("against the fierce Black Knight!!");
  }
}

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println(`Sir ${io.playerName},`);
  io.println("You are a medieval knight in a jousting");
  io.println("tournament.  The prize to the winner");
  io.println("is the princess' hand in marriage.");
  io.println();
  io.println("To win, you must beat four");
  io.println("other knights.  To joust, you pick");
  io.println("an aiming point for the lance,");
  io.println("and then one of from 3 to 6");
  io.println("different possible defense positions.");
  io.println();
  io.println("The aiming points are:");
  io.println("1- HELM");
  io.println("2- UPPER LEFT (OF SHIELD)");
  io.println("3- UPPER MIDDLE");
  io.println("4- UPPER RIGHT");
  io.println("5- LOWER LEFT");
  io.println("6- LOWER MIDDLE");
  io.println("7- LOWER RIGHT");
  io.println("8- BASE OF SHIELD");
  await io.readLine("\r\nPress Enter to continue... ");
  io.println();
  io.println("If you break a lance or lose");
  io.println("a helm, you will be given another.");
  io.println();
  io.println("Good luck, Sir!");

  for (let opponent = 1; opponent <= 4; opponent++) {
    introduceOpponent(io, opponent);

    for (;;) {
      io.println();
      const aim = await io.readChoice("Your aiming point (1-8)> ", 1, 8);
      if (aim === null) return;

      io.println();
      io.println("You may use one of these defenses:");
      for (const line of defenseMenu(aim)) io.println(line);
      io.println();
      const defense = await io.readChoice("What is your choice> ", 1, 6);
      if (defense === null) return;

      const opponentAim = 1 + Math.floor(Math.random() * 8);
      const against = AGAINST_YOU[OPPONENT_TABLE[opponentAim - 1][defense - 1]];
      const roll = rollAllowedAttack(opponentAim);
      const yours = AGAINST_HIM[YOUR_TABLE[roll - 1][aim - 1]];

      io.println();
      for (const line of against.lines) io.println(against.unseated ? paint(ROLE.bad, line) : line);
      for (const line of yours.lines) io.println(yours.unseated ? paint(ROLE.good, line) : line);
      io.println();

      const youUnseated = against.unseated;
      const heUnseated = yours.unseated;

      if (!youUnseated && !heUnseated) {
        io.println("You are now ready to try again.");
        continue; // same knight, new aiming point
      }
      if (youUnseated && heUnseated) {
        io.println(paint(ROLE.bad, "Too bad, you both lost."));
        io.println("At least your honor is intact.");
        io.println();
        io.println("Sorry, better luck next joust.");
        return;
      }
      if (youUnseated) {
        io.println(paint(ROLE.bad, "Too bad, you lost.  I hope your"));
        io.println("insurance was paid up.");
        io.println();
        io.println("Sorry, better luck next joust.");
        return;
      }
      io.println(paint(ROLE.good, "You have won this joust."));
      break; // on to the next knight
    }
  }

  io.println();
  io.println(paint(ROLE.good, "Hooray! You are the winner."));
  io.println("Here comes the bride!");
}
