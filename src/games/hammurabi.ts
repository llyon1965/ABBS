// Ported from GAMES_128_3.bas lines 9020-9575 ("Hammurabi") - the classic
// "rule ancient Sumeria for ten years" resource game. Each year the caller
// decides how many acres to buy or sell, how many bushels to feed the
// people (20 per person), and how many acres to plant.
//
// Starting position (lines 9030-9035): 95 people, 2,800 bushels in store,
// 1,000 acres, harvest 3 bushels/acre, rats ate 200, 5 arrivals, no plague.
// Rules, traced from the source:
//   * Land trades at 17-26 bushels per acre (line 9105).
//   * You may BUY with grain you have, or - only if you bought none - SELL
//     land, but never all of it (line 9165 needs Q < acres).
//   * Feeding uses grain you have. Planting needs half a bushel of seed per
//     acre, acres you own, and one person per 10 acres - strictly fewer
//     than 10 per person (line 9290: D < 10*P).
//   * Harvest is 1-5 bushels/acre. Rats eat 1/2 or 1/4 of the store when
//     an even 1-5 roll comes up (40% of years).
//   * Arrivals = INT(roll * (20*acres + grain) / people / 100 + 1).
//   * Next year's plague roll is INT(10*(2*RND - .3)); it strikes (halving
//     the population) when that is <= 0, i.e. about 20% of years (the
//     original's test - the well-known published version used 15%).
//   * Starvation: people = grain-fed / 20. Starving more than 45% in one
//     year gets you impeached. If everyone is fed (people < fed
//     capacity) nobody starves and the average is NOT updated that year.
//   * After year 10 the final report is scored: > 33% starved per year or
//     < 7 acres per person is a disgrace; > 10% or < 9 acres is
//     unpopular; > 3% or < 10 acres is "not too bad"; anything better is
//     a fantastic performance.
//
// Deliberate differences from the original:
//   * Line 9050 assigns the "In year N, D people starved," text to P$ and
//     then immediately overwrites it with the arrivals text BEFORE the
//     print, so the yearly starvation count was never shown. It is.
//   * A blank line (or a non-number or over 5 digits, as line 9115's LEN>5
//     test) quits the game, as everywhere else in the original.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Hammurabi";
export const DESCRIPTION = "Govern ancient Sumeria for ten years - feed, plant, buy and sell.";

function fmt1(n: number): string {
  return Number.isFinite(n) ? String(Number(n.toFixed(1))) : "?";
}

/** Returns null if the caller quit (blank, non-numeric, or over 5 digits). */
async function ask(io: GameIO, prompt: string): Promise<number | null> {
  const n = await io.readNumber(prompt);
  if (n === null || n > 99999) return null;
  return n;
}

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("Try your hand at governing");
  io.println("ancient Sumeria");

  let year = 0;
  let population = 95;
  let bushels = 2800;
  let ratsAte = 200;
  let yieldPerAcre = 3;
  let acres = 1000;
  let immigrants = 5;
  let plagueRoll = 1;
  let starved = 0;
  let totalStarved = 0;
  let averageStarvedPercent = 0;

  const thinkAgainGrain = (): void => {
    io.println();
    io.println("Hamurabi:  Think again.  You have only");
    io.println(`${bushels} bushels of grain.  Now then,`);
  };
  const thinkAgainAcres = (): void => {
    io.println();
    io.println("Hamurabi:  Think again.  You own only");
    io.println(`${acres} acres.  Now then,`);
  };

  for (;;) {
    // ---- the yearly report ----
    year++;
    io.println();
    io.println(paint(ROLE.heading, "Hamurabi:  I beg to report to you,"));
    io.println(starved > 0 ? paint(ROLE.bad, `In year ${year}, ${starved} people starved,`) : `In year ${year}, ${starved} people starved,`);
    io.println(`${immigrants} came to the city,`);
    population += immigrants;
    if (plagueRoll <= 0) {
      population = Math.floor(population / 2);
      io.println(paint(ROLE.bad, "A horrible plague struck!"));
      io.println(paint(ROLE.bad, "Half the people died."));
    }
    io.println(`Population is now ${population}`);
    io.println(`The city now owns ${acres} acres.`);
    io.println(`You harvested ${yieldPerAcre} bushels per acre.`);
    io.println(ratsAte > 0 ? paint(ROLE.warn, `Rats ate ${ratsAte} bushels.`) : `Rats ate ${ratsAte} bushels.`);
    io.println(`You now have ${bushels} bushels in store.`);

    if (year === 11) break; // ten years are up - go and be judged

    // ---- decisions ----
    const price = 17 + Math.floor(10 * Math.random());
    io.println();
    io.println("Land is trading at");
    io.println(`${price} bushels per acre.`);

    let bought = 0;
    for (;;) {
      io.println();
      const q = await ask(io, "How many acres do you wish to buy> ");
      if (q === null) return;
      if (price * q <= bushels) {
        bought = q;
        break;
      }
      thinkAgainGrain();
    }
    if (bought > 0) {
      acres += bought;
      bushels -= price * bought;
    } else {
      for (;;) {
        io.println();
        const q = await ask(io, "How many acres do you wish to sell> ");
        if (q === null) return;
        if (q < acres) {
          acres -= q;
          bushels += price * q;
          break;
        }
        thinkAgainAcres();
      }
    }

    let feed = 0;
    for (;;) {
      io.println();
      io.println("How many bushels do you wish");
      const q = await ask(io, "to feed your people> ");
      if (q === null) return;
      if (q <= bushels) {
        feed = q;
        break;
      }
      thinkAgainGrain();
    }
    bushels -= feed;

    let planted = 0;
    for (;;) {
      io.println();
      io.println("How many acres do you wish to");
      const d = await ask(io, "plant with seed> ");
      if (d === null) return;
      if (d === 0) break;
      if (d > acres) {
        thinkAgainAcres();
        continue;
      }
      if (Math.floor(d / 2) > bushels) {
        thinkAgainGrain();
        continue;
      }
      if (d >= 10 * population) {
        io.println(`BUT YOU HAVE ONLY ${population}`);
        io.println("PEOPLE TO TEND THE FIELDS!  NOW THEN,");
        continue;
      }
      bushels -= Math.floor(d / 2);
      planted = d;
      break;
    }

    // ---- what happens over the year ----
    yieldPerAcre = 1 + Math.floor(Math.random() * 5);
    const harvest = planted * yieldPerAcre;

    ratsAte = 0;
    const ratRoll = 1 + Math.floor(Math.random() * 5);
    if (ratRoll % 2 === 0) ratsAte = Math.floor(bushels / ratRoll);
    bushels = bushels - ratsAte + harvest;

    const arrivalRoll = 1 + Math.floor(Math.random() * 5);
    immigrants = Math.floor((arrivalRoll * (20 * acres + bushels)) / population / 100 + 1);

    const fed = Math.floor(feed / 20);
    plagueRoll = Math.floor(10 * (2 * Math.random() - 0.3));

    if (population < fed) {
      starved = 0; // everyone fed with room to spare: nobody starves
      continue;
    }

    starved = population - fed;
    if (starved > 0.45 * population) {
      io.println();
      io.println(paint(ROLE.bad, `You starved ${starved} people in one year!`));
      disgrace(io);
      io.println();
      io.println("So long for now.");
      return;
    }
    averageStarvedPercent = ((year - 1) * averageStarvedPercent + (starved * 100) / population) / year;
    population = fed;
    totalStarved += starved;
  }

  // ---- the final judgement (line 9480 onwards) ----
  const acresPerPerson = acres / population;
  io.println();
  io.println("In your 10-year term of office,");
  io.println(`${fmt1(averageStarvedPercent)} percent of the`);
  io.println("population starved per year on");
  io.println("the average, i.e. a total of");
  io.println(`${totalStarved} people died!`);
  io.println("You started with 10 acres per");
  io.println("person and ended with");
  io.println(`${fmt1(acresPerPerson)} acres per person.`);

  if (averageStarvedPercent > 33 || acresPerPerson < 7) {
    disgrace(io);
  } else if (averageStarvedPercent > 10 || acresPerPerson < 9) {
    io.println();
    io.println(paint(ROLE.warn, "The people (remaining) find you"));
    io.println(paint(ROLE.warn, "an unpleasant ruler, and,"));
    io.println(paint(ROLE.warn, "frankly, hate your guts!"));
  } else if (averageStarvedPercent > 3 || acresPerPerson < 10) {
    io.println();
    io.println("Your performance could have been");
    io.println("somewhat better, but");
    io.println("really wasn't too bad at all.");
    io.println(`${Math.floor(population * 0.8 * Math.random())} people`);
    io.println("would dearly like to see you assassinated");
    io.println("but we all have our");
    io.println("trivial problems.");
  } else {
    io.println();
    io.println(paint(ROLE.good, "A fantastic performance!"));
    io.println(paint(ROLE.good, "Charlemagne, Disraeli, and"));
    io.println(paint(ROLE.good, "Jefferson combined could not"));
    io.println(paint(ROLE.good, "have done better!"));
  }
  io.println();
  io.println("So long for now.");
  // A completed term that was not a disgrace goes on the high scores (acres per person at the end).
  if (!(averageStarvedPercent > 33 || acresPerPerson < 7)) io.reportScore("hammurabi", acresPerPerson);
}

/** The impeachment ending (lines 9415-9425), shared by the mid-game
 *  "starved too many in one year" case and the poor final score. The
 *  callers print the closing "So long for now." (line 9575) themselves. */
function disgrace(io: GameIO): void {
  io.println(paint(ROLE.bad, "Due to this extreme mismanagement"));
  io.println(paint(ROLE.bad, "you have not only"));
  io.println(paint(ROLE.bad, "been impeached and thrown out"));
  io.println(paint(ROLE.bad, "of office but you have"));
  io.println(paint(ROLE.bad, "also been declared national fink!"));
}
