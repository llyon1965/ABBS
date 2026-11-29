// Ported from GAMES_128_1.bas lines 6800-6970 ("Luck-a-Chuck"). A dice game
// with in-game money: the caller bets, picks a number 1-6, and three dice
// are rolled. Each die that matches pays the bet again - one match pays even
// money (1:1), two pay 2:1, three pay 3:1 - and no match loses the bet.
//
// The original states "Not a credit game (start at $500)": the money is the
// game's own 500 dollars, NOT the BBS credit balance (V), so it fits the
// "no credits anywhere" decision made for the port.
//
// The game runs until the caller is broke (line 6920 - the original just
// returns silently; a message is added) or gives a blank/non-numeric
// answer at the bet or number prompt (line 6825/6850's usual "FL" exit).
// The original's scolding messages are kept: betting more than you have
// ("I don't take I.O.U.'s"), betting under 1 ("Don't get cute!!!") and
// picking a number outside 1-6 ("Cheater!!!" - it re-asks just the number).
// ("You loose" in the original is corrected to "lose".)

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Luck-a-Chuck";
export const DESCRIPTION = "Bet on a number, roll three dice - the more matches, the more you win.";

const STARTING_MONEY = 500;

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("Choose a number from 1 to 6.  I will");
  io.println("roll 3 dice.  If your number matches");
  io.println("1 die, I will pay off even money.");
  io.println("Two dice, 2:1   3 dice, 3:1");
  io.println();
  io.println(`Not a credit game (start at $${STARTING_MONEY})`);

  let money = STARTING_MONEY;

  for (;;) {
    io.println();
    const bet = await io.readNumber(`You have $${money}.  Make a bet> `);
    if (bet === null) return;
    if (bet > money) {
      io.println();
      io.println(paint(ROLE.error, "I don't take I.O.U.'s !!"));
      continue;
    }
    if (bet < 1) {
      io.println();
      io.println("Don't get cute!!!");
      continue;
    }

    let chosen = 0;
    for (;;) {
      io.println();
      const n = await io.readNumber("Choose a number> ");
      if (n === null) return;
      if (n >= 1 && n <= 6) {
        chosen = n;
        break;
      }
      io.println();
      io.println("Cheater!!!");
    }

    const dice = [0, 0, 0].map(() => 1 + Math.floor(Math.random() * 6));
    io.println();
    io.println(dice.join("    "));

    const matches = dice.filter((d) => d === chosen).length;
    io.println();
    io.println(`You've matched ${matches} times.`);

    if (matches === 0) {
      io.println();
      io.println(paint(ROLE.bad, `You lose $${bet}`));
      money -= bet;
      if (money <= 0) {
        io.println();
        io.println(paint(ROLE.bad, "You're broke!  Thanks for playing."));
        return;
      }
    } else {
      io.println();
      io.println(paint(ROLE.good, `You've won $${bet * matches}`));
      money += bet * matches;
    }
  }
}
