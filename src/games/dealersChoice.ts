// Ported from GAMES_128_2.bas lines 8020-8915 ("Dealer's Choice") - a
// simulation of a TV game show in four rounds, played with an in-game bank
// that starts at $100 (this is NOT the BBS credit balance, so it fits the
// port's "no credits anywhere" decision):
//   1. THE WHEEL OF CHANCE: pick a suit (1 diamonds 11:1, 2 spades 1:1,
//      3 hearts 3:1, 4 clubs 3:1) and bet up to $25; the wheel picks a suit
//      at random (all four equally likely - so diamonds at 11:1 is a
//      spectacular bet, exactly as in the original).
//   2. IN BETWEEN: bet up to $30. Cards 1-12 are dealt; a card under 3 or
//      over 10 ends the round with a loss of your bet; each safe card adds
//      2x your bet to your winnings, and you may stop whenever you like or
//      keep going up to five safe cards.
//   3. BLACKJACK: the dealer draws to 17; bet up to $50, take cards (1-12),
//      beat the dealer without going over 21 (exactly 21 pays double). A tie
//      replays the hand; a dealer bust pays the maximum $50.
//   4. THE LAST CHANCE ROUND: guess the category the total of five cards falls
//      in. Finish with $300 or more to try the BONUS ROUND: roll for
//      50/100/150/200 pairs until you reach 1,000 for a $10,000 grand prize -
//      but a spade ends the round and loses the bonus winnings.
//
// Deliberate differences from the original (which had a number of clear
// bugs):
//   * PART 4 IGNORED YOUR CATEGORY. Line 8655 branches with "ON A GOTO"
//     using a stale variable A (some earlier value) instead of the K you
//     chose, so the result was effectively judged as category 1 whatever you
//     picked. Your category is used.
//   * WINNING CATEGORY 2 RESTARTED THE GAME: line 8680 jumps to 8025 (the
//     intro, resetting your money to $100) instead of 8725 (the 3:1 payout).
//     It pays 3:1.
//   * PART 4's card total started from a leftover value from an earlier
//     round (the variable BS was never cleared); it starts at zero.
//   * PART 2's WINNINGS VANISHED. On a win the original set B=B+O (for the
//     message) but never added the winnings to O, the money used by the later
//     rounds. They are added.
//   * The dealer's running total ("So far:") was built but never printed; it is.
//   * Busting on the sixth blackjack card was treated as a tie (the six-card
//     check came before the bust check); a bust is a loss.
//   * Bets of zero or less were accepted in parts 2 and 4 (a negative bet made
//     losing profitable); bets must be at least $1 (and no more than you have).
//   * The last-chance categories overlapped at 31 and left the boundary values
//     (20, 40, 50) unassigned; they are now 6-20, 21-30, 31-40 and 41-50.
//   * The dice roll's "YGU NOW HAVE" typo is fixed; the timing and bell loops
//     are dropped.
//   * A blank line at a prompt quits.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Dealer's Choice";
export const DESCRIPTION = "A TV game show in four rounds: wheel, in-between, blackjack, last chance.";

const rand = (n: number): number => Math.floor(Math.random() * n);
const card = (): number => 1 + rand(12);

/** A whole-dollar bet from `min` to `max`. Null if the caller quit. */
async function askBet(
  io: GameIO,
  prompt: string,
  max: number,
  houseLimit: number | null
): Promise<number | null> {
  for (;;) {
    const bet = await io.readNumber(prompt);
    if (bet === null) return null;
    if (bet < 1) {
      io.println("***The smallest bet is $1***");
    } else if (houseLimit !== null && bet > houseLimit) {
      io.println("***You bet over the house limit***");
    } else if (bet > max) {
      io.println("***You bet over what you have***");
    } else {
      return bet;
    }
  }
}

/** Part 1 - the wheel. Returns the new bank or null on quit. */
async function wheel(io: GameIO, bank: number): Promise<number | null> {
  io.println();
  io.println("For the first game, we will play on");
  io.println("the wheel of chance.");
  io.println("The object is simple.");
  io.println("Guess what suit will appear on the");
  io.println("wheel and you will get paid");
  io.println("at those odds if you are right.");
  io.println("They are as follows:");
  io.println();
  io.println("1=Diamonds at 11 to 1 odds");
  io.println("2=Spades at 1 to 1 odds.");
  io.println("3=Hearts at 3 to 1 odds");
  io.println("4=Clubs at 3 to 1 odds.");
  io.println("You may bet up to $25.  Good luck!");

  const suit = await io.readChoice("\r\nWhat suit do you want> ", 1, 4);
  if (suit === null) return null;
  const bet = await askBet(io, "What is the bet> ", bank, 25);
  if (bet === null) return null;

  io.println();
  io.println("O.k. Now we will spin");
  io.println("the wheel.  Good luck!");
  io.println("The wheel is slowing down.");
  io.println(paint(ROLE.heading, "The wheel is stopping."));
  io.println("The suit is ");
  const result = 1 + rand(4);
  io.println(`****${result}****`);

  const names = ["", "diamonds", "spades", "hearts", "clubs"];
  const odds = [0, 11, 1, 3, 3];
  if (result === suit) {
    bank += odds[result] * bet;
    io.println(paint(ROLE.good, `You win on ${names[result]}`));
  } else {
    bank -= bet;
    io.println(paint(ROLE.bad, "You lose."));
  }
  io.println(`At the end of part 1, you have $${bank}`);
  return bank;
}

/** Part 2 - In Between. */
async function inBetween(io: GameIO, bank: number): Promise<number | null> {
  io.println();
  io.println("This is the game of in between.");
  io.println("The object is: 5 cards will");
  io.println("be dealt out.  If any card is less");
  io.println("than a 3 or greater than a");
  io.println("10, the game is over.  You may");
  io.println("bet up to $30. Your money");
  io.println("will be doubled each time you");
  io.println("are right. Good luck!");

  const bet = await askBet(io, "\r\nWhat is the bet> ", bank, 30);
  if (bet === null) return null;

  let winnings = 0;
  for (let t = 1; t <= 5; t++) {
    const c = card();
    io.println(`Card number ${t} is a ${c}`);
    winnings += 2 * bet;
    if (c < 3 || c > 10) {
      bank -= bet;
      io.println(paint(ROLE.bad, "You lost.  At the end of part 2,"));
      io.println(`you have $${bank}`);
      return bank;
    }
    if (t === 5) break;
    io.println("You are still in the game.");
    io.println(`You have ${winnings}`);
    if (await io.readYesNo("Stop (Y/N)? ")) break;
  }
  bank += winnings;
  io.println(paint(ROLE.good, "You win.  At the end of part 2,"));
  io.println(`you have $${bank}`);
  return bank;
}

/** Part 3 - blackjack, dealer's choice style. */
async function blackjack(io: GameIO, bank: number): Promise<number | null> {
  io.println();
  io.println("This is the game of blackjack");
  io.println("<dealer's choice style>");
  io.println("The object is to beat the dealer");
  io.println("with over 17 or 21 or");
  io.println("under.  You may bet up to $50.");
  io.println("You may stop when you wish.");
  io.println("If you make blackjack,");
  io.println("your money is doubled.");
  io.println("If the house deals out less than");
  io.println("a total of 17 in 6 tries,");
  io.println("you will keep the money you bet.");
  io.println("Good luck!");
  await io.readLine("\r\nPress Enter to continue... ");

  for (;;) {
    io.println();
    io.println("The dealer will get his cards first");
    io.println();
    io.println("Here I go");
    let dealer = 0;
    let dealt = 0;
    for (;;) {
      const c = card();
      dealer += c;
      dealt += 1;
      io.println(`The card is a ${c}`);
      io.println(`So far: ${dealer}`);
      if (dealt === 6 || dealer >= 17) break;
    }

    if (dealer > 21) {
      io.println();
      io.println(paint(ROLE.good, "I blew it.  You win the greatest"));
      io.println("amount allowed to be");
      io.println("bet by the house.");
      bank += 50;
      io.println("You keep it with our best wishes.");
      return bank;
    }
    if (dealer === 21) {
      io.println("I got blackjack");
    } else if (dealer >= 17) {
      io.println(`I stop.  The total for me is ${dealer}`);
      io.println("Now you go");
    } else {
      io.println("The house dealt out less than 17.");
      io.println("Now you must try to");
      io.println("beat me");
    }

    const bet = await askBet(io, "\r\nWhat is the bet> ", bank, 50);
    if (bet === null) return null;

    let mine = 0;
    let mineCount = 0;
    for (;;) {
      const c = card();
      mine += c;
      mineCount += 1;
      io.println(`Your card is a ${c}`);
      io.println(`So far the total for you is ${mine}`);
      if (mine > 21) {
        bank -= bet;
        io.println(paint(ROLE.bad, "The dealer beat you.  You lose"));
        return bank;
      }
      if (mineCount === 6) break;
      if (await io.readYesNo("Stop (Y/N)? ")) break;
    }

    if (mineCount === 6 && mine < 17) {
      bank += bet;
      io.println("The house dealt out less than 17 in");
      io.println("6 tries.  You get the money you bet");
      return bank;
    }
    if (mine === dealer) {
      io.println("We are the same so we will play again");
      continue;
    }
    if (mine < dealer) {
      bank -= bet;
      io.println(paint(ROLE.bad, "The dealer beat you.  You lose"));
    } else if (mine === 21) {
      bank += 2 * bet;
      io.println(paint(ROLE.good, "You beat the dealer with blackjack!!"));
    } else {
      bank += bet;
      io.println(paint(ROLE.good, "The dealer lost.  You win"));
    }
    return bank;
  }
}

/** Part 4 - the last chance round. */
async function lastChance(io: GameIO, bank: number): Promise<number | null> {
  io.println();
  io.println("Now we enter the last chance round.");
  io.println("If you make up to");
  io.println("$300 you will be able to go into");
  io.println("the bonus round.  The");
  io.println("object is to guess into");
  io.println("which category the total of 5 cards");
  io.println("will add up to.");
  io.println("These are the categories:");
  io.println();
  io.println("1=31-40 at 1 to 1 odds");
  io.println("2=41-50 at 3 to 1 odds");
  io.println("3=21-30 at 3 to 1 odds");
  io.println("4=6-20 at 20 to 1 odds");
  io.println("Good luck!!");
  io.println();
  io.println("At this point in the game");
  io.println(`you have $${bank}`);

  const category = await io.readChoice("What category do you want> ", 1, 4);
  if (category === null) return null;
  const bet = await askBet(io, "What is the bet> ", bank, null);
  if (bet === null) return null;

  io.println();
  io.println("The cards are now being added up");
  io.println("Good luck!");
  let total = 0;
  for (let n = 1; n <= 5; n++) {
    const c = card();
    total += c;
    io.println(`Card number ${n} is a ${c}`);
    io.println(`So far: ${total}`);
  }

  const wins =
    category === 1
      ? total >= 31 && total <= 40
      : category === 2
        ? total >= 41 && total <= 50
        : category === 3
          ? total >= 21 && total <= 30
          : total >= 6 && total <= 20;
  const multiplier = category === 1 ? 1 : category === 4 ? 20 : 3;
  if (wins) {
    bank += multiplier * bet;
    io.println(paint(ROLE.good, "You win"));
  } else {
    bank -= bet;
    io.println(paint(ROLE.bad, "You lose"));
  }
  return bank;
}

/** The bonus round. Returns the final bank. */
async function bonus(io: GameIO, bank: number): Promise<number | null> {
  io.println();
  io.println("This is the bonus round.");
  io.println("If you get a total of 1,000");
  io.println("without getting a spade in the rolls,");
  io.println("you will get");
  io.println("a grand prize of $10,000.00.");
  io.println("You may stop at any point");
  io.println("during the game.  You will keep");
  io.println("what you made.  Good luck!");

  const values = [50, 100, 150, 200];
  let winnings = 0;
  for (;;) {
    io.println();
    io.println("The dice are rolling");
    io.println("Good luck.");
    io.println("The dice are");
    const first = 1 + rand(5); // 5 = a spade
    const second = values[rand(4)];
    if (first === 5) {
      io.println(paint(ROLE.bad, `****SPADES ${second}****`));
      io.println(`Total ${second}`);
      io.println("You lose the money from the");
      io.println("last chance round but you still");
      io.println(`have a grand total of $${bank}`);
      return bank;
    }
    const firstValue = values[first - 1];
    io.println(`****${firstValue} ${second}****`);
    io.println(`Total ${firstValue + second}`);
    winnings += firstValue + second;
    io.println(`You now have ${winnings}`);
    if (winnings >= 1000) {
      const total = bank + 10000;
      io.println();
      io.println(paint(ROLE.good, "        ****CONGRATULATIONS****"));
      io.println("You won the grand prize.");
      io.println("At the end of the game, you have");
      io.println();
      io.println(`******${total}******`);
      return total;
    }
    if (await io.readYesNo("Stop (Y/N)? ")) {
      io.println(paint(ROLE.good, "Smart move.  You get the money"));
      io.println("from the beginning of");
      io.println("the game plus the bonus round.");
      io.println("At the end of the game");
      io.println(`you have the grand total of $${winnings + bank}`);
      return winnings + bank;
    }
  }
}

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("This program will simulate");
  io.println("the T.V. show, Dealer's Choice.");
  io.println();
  io.println("You have $100 to start with.");
  io.println("Enjoy the game.");

  let bank = 100;

  let next = await wheel(io, bank);
  if (next === null) return;
  bank = next;

  next = await inBetween(io, bank);
  if (next === null) return;
  bank = next;

  next = await blackjack(io, bank);
  if (next === null) return;
  bank = next;
  io.println(`At the end of part 3, you have $${bank}`);

  if (bank > 0) {
    next = await lastChance(io, bank);
    if (next === null) return;
    bank = next;
  }

  io.println();
  io.println("At the end of the game you have");
  io.println(`a grand total of $${bank}`);

  if (bank >= 300) {
    io.println();
    io.println("You are eligible for the bonus round.");
    if (await io.readYesNo("Do you want to play it (Y/N)? ")) {
      next = await bonus(io, bank);
      if (next === null) return;
      bank = next;
    }
  }

  io.println();
  io.println("This is the end of the game.");
  io.println("I hope you enjoyed it.");
}
