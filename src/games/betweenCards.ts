// Ported from GAMES_128_1.bas lines 9060-9995 ("Between Cards" - the classic
// "Acey Ducey" game). The dealer shows two cards; the caller bets on whether
// a third card will fall STRICTLY BETWEEN them. Betting 0 skips the deal
// ("Chicken!!"). The caller starts with 100 dollars of in-game money - this
// is NOT the BBS credit balance (V), so it fits the "no credits anywhere"
// decision made for the port.
//
// Cards run 2-10, Jack (11), Queen (12), King (13), Ace (14, high only).
// A tie with either card loses (lines 9890-9940: win only if C > O and
// C < B). Losing your entire stake ends the game ("blew your wad") with an
// offer to start over with a fresh 100.
//
// Deliberate difference: the original deals the LOW card by re-rolling it
// until it is below the HIGH card (line 9310, "IF O>=B THEN 9250" - which
// re-rolls only O). If the high card is a 2, no low card can ever be lower,
// so that loop never ends: about 1 deal in 13 would hang the game forever.
// In this app a hang would block Node's single thread and freeze the
// server for EVERYONE, so the pair is generated so the low card is always
// lower: the high card is 3-14 and the low card is 2 up to one below it.
// (The original's effective distribution - a 2 as the high card could
// never appear, since it would hang - is the same.)

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Between Cards";
export const DESCRIPTION = "Bet on whether the next card falls between the two showing.";

const STARTING_MONEY = 100;

function cardName(value: number): string {
  switch (value) {
    case 11:
      return "Jack";
    case 12:
      return "Queen";
    case 13:
      return "King";
    case 14:
      return "Ace";
    default:
      return String(value);
  }
}

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("The dealer (computer) deals two cards");
  io.println("face up.  You have an option to bet or");
  io.println("not bet depending on whether or not you");
  io.println("feel the next card will have a value");
  io.println("between the first two.");
  io.println();
  io.println("If you don't want to bet, input a 0.");

  let money = STARTING_MONEY;
  io.println();
  io.println(`You now have ${money} dollars.`);

  for (;;) {
    io.println();
    io.println("Here are your next two cards");
    const high = 3 + Math.floor(Math.random() * 12); // 3..14
    const low = 2 + Math.floor(Math.random() * (high - 2)); // 2..high-1
    io.println(cardName(low));
    io.println(cardName(high));

    let bet = 0;
    for (;;) {
      io.println();
      const input = await io.readNumber("What is your BET> ");
      if (input === null) return; // blank/non-numeric: quit
      if (input > money) {
        io.println("Sorry, my friend but you bet too much.");
        io.println(`You have only ${money} dollars to bet.`);
        continue;
      }
      bet = input;
      break;
    }

    if (bet === 0) {
      io.println("Chicken!!");
      continue; // deal again, no money changes hands
    }

    const third = 2 + Math.floor(Math.random() * 13); // 2..14
    io.println();
    io.println(cardName(third));

    if (third > low && third < high) {
      io.println(paint(ROLE.good, "You win!!!"));
      money += bet;
    } else {
      io.println(paint(ROLE.bad, "Sorry, you lose"));
      if (bet >= money) {
        io.println();
        io.println(paint(ROLE.bad, "Sorry, friend but you blew your wad"));
        if (await io.readYesNo("\r\nTry again (Y/N)? ")) {
          money = STARTING_MONEY;
          io.println();
          io.println(`You now have ${money} dollars.`);
          continue;
        }
        io.println("OK, hope you had fun");
        return;
      }
      money -= bet;
    }

    io.println();
    io.println(`You now have ${paint(ROLE.key, String(money))} dollars.`);
  }
}
