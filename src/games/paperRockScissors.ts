// Ported from GAMES_128_1.bas lines 8200-8400 ("Paper, Rock, Scissors").
// Best-effort series against the computer: keep playing games until the
// caller enters something that isn't a number (or a blank line), then show
// the final tally.
//
// Choices use the original's numbering: 1 = Paper, 2 = Scissors, 3 = Rock.
// Traced from the win/lose branches at lines 8290-8360, the caller wins
// with paper over rock (1 vs 3), scissors over paper (2 vs 1) and rock over
// scissors (3 vs 2); equal choices are a tie; everything else is a
// computer win.
//
// As in the original (lines 8230/8380): a blank or non-numeric entry ends
// the series and shows the score - there is no separate quit command - while
// a number outside 1-3 just says "invalid" and asks again for the SAME
// game (the computer's choice for that game was already made and is kept).
//
// The original derived the tie count as games-started minus wins minus
// one (to discount the unfinished last game); counting ties directly, as
// done here, gives the same number.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Paper, Rock, Scissors";
export const DESCRIPTION = "The classic hand game against the computer - a series until you quit.";

const CHOICE_NAMES = ["", "Paper", "Scissors", "Rock"]; // index = original's 1..3

function callerWins(caller: number, computer: number): boolean {
  return (
    (caller === 1 && computer === 3) ||
    (caller === 2 && computer === 1) ||
    (caller === 3 && computer === 2)
  );
}

export async function run(io: GameIO): Promise<void> {
  let computerWins = 0;
  let callerWinCount = 0;
  let ties = 0;
  let gameNumber = 0;

  for (;;) {
    gameNumber++;
    io.println();
    io.println(paint(ROLE.heading, `Game number ${gameNumber}`));
    const computer = 1 + Math.floor(Math.random() * 3);

    let choice: number | null = null;
    for (;;) {
      io.println("3=Rock...2=Scissors...1=Paper");
      choice = await io.readNumber("1...2...3...Your choice> ");
      if (choice === null) break; // blank/non-numeric: end the series
      if (choice >= 1 && choice <= 3) break;
      io.println("Invalid");
    }

    if (choice === null) {
      io.println();
      io.println(paint(ROLE.heading, "Here is the final game score:"));
      io.println(`I have won ${computerWins} game(s).`);
      io.println(`You have won ${callerWinCount} game(s).`);
      io.println(`And ${ties} game(s) ended in a tie.`);
      io.println();
      io.println("Thanks for playing!!");
      return;
    }

    io.println();
    io.println("This is my choice...");
    io.println(`...${CHOICE_NAMES[computer]}`);

    if (choice === computer) {
      io.println("Tie game.  No winner.");
      ties++;
    } else if (callerWins(choice, computer)) {
      io.println(paint(ROLE.good, "You win!!!"));
      callerWinCount++;
    } else {
      io.println(paint(ROLE.bad, "Wow!  I win!!!"));
      computerWins++;
    }
  }
}
