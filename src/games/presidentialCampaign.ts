// Ported from GAMES_128_6.bas lines 6010-9300 ("Presidential Campaign"). A
// single-player election simulation. You choose an election year (any
// multiple of 4), your party (which sets how each region of the country
// leans) and which issue matters most and least to your campaign, then run
// nine monthly rounds (February-October). Each month you may:
//   * VISIT states: name a state, how many of your 30 days a month to stay,
//     how many of those to spend FUND RAISING (income = electoral votes x
//     1,600 x days/30) and how many CAMPAIGNING (closes days/30 of the gap
//     to 100% of that state's vote). Every day costs $1,100.
//   * SPEND campaign money on advertising, up to $50,000 a transaction,
//     never into debt (its effect is tiny: the gain is
//     (100-vote)*spend/1,000,000/electoral-votes, truncated to a whole
//     number, so it rounds to nothing unless a small state is well behind).
//   Then you see the month's finances and a poll of one random state, and one
//   random event happens (a foreign crisis, inflation, an oil shortage, an
//   illegal donation offer, a scandal investigation, a TV debate, a union or
//   farmer endorsement). Every state's support then drifts 2 points against
//   you, so you must keep campaigning.
//   On election night each state goes to whoever has over 50% (a tie goes to
//   your opponent) and the 538 electoral votes are counted.
//
// The BBS remembers "the President": whoever last WON the office becomes the
// next game's opponent. With no president yet, the opponent is "SYSOP". A
// sitting President who plays again may pick any member as the opponent (the
// original asked for a user ID).
//
// The state table is the original's DATA (electoral votes, and which of six
// regions and which slot of that region each state uses). The vote is a 6x13
// array of your percentage in each state.
//
// Deliberate differences from the original - it had more defects than any
// other game in the set:
//   * FUND RAISING WAS FREE. Line 6590 computes income from R (all the days
//     you stay) instead of D (the days you assign to fund raising), so
//     there was no trade-off between raising money and campaigning. It uses D.
//   * THE INFLATION EVENT DID NOTHING: it computed a swing (C) and then set
//     every state's swing to a constant 6 and never applied it (lines
//     7510-7520). It now applies C. Its issue tests looked at issue 1
//     (unemployment); inflation is issue 2, and the "least important issue"
//     term added instead of subtracted. The foreign-affairs event likewise
//     tested issue 2 for the "least important" penalty where every other
//     event tests the event's own issue (6 here). All three are made
//     consistent with the working (energy) event: +1 if the event's issue is
//     your MOST important, -1 if it is your LEAST.
//   * THE SCANDAL HANDLER WAS BROKEN: it divided by (G-F) where G was never
//     set (0), giving negative percentages that wiped out your vote; the
//     "found guilty" text and the arithmetic disagreed (it kept 1/(G-F) of
//     your vote instead of losing that share); region 2 was rebuilt from
//     region 5's array (line 7780); and the prison sentence for more than five
//     illegal donations printed and then the game simply continued (line
//     7762). Now: with F illegal donations (1-5) you lose 100/(6-F) percent of
//     your vote in every state (20%, 25%, 33%, 50%, 100%), and more than five
//     ends the campaign.
//   * MASSACHUSETTS SHARED CONNECTICUT'S SLOT (both 1,5, leaving slot 1,4 empty,
//     so those two states always moved together); Massachusetts is 1,4.
//   * The farmers' endorsement's "accept" branch never set the swing for
//     region 3 (line 8210), so it applied a leftover value from a previous
//     event (up to +-15); it is 0.
//   * The end-of-month poll picked from only the first 49 of the 51 states.
//   * A debate's leftover typo used region 2's vote to scale region 4's loss
//     (line 7910); region 4's own vote is used.
//   * The instructions promise that your decisions "will be compared to those
//     made earlier to determine your sincerity"; nothing in the code does
//     that, so the sentence is left out.
//   * Votes are kept between 0 and 100 (the original could go negative or over
//     100 and print "-5%").
//   * The original made you name a state to spend advertising money in every
//     month (a blank line quits the game); it asks first whether you want to
//     advertise.
//   * The defeated President was mailed a notice with a one-line message from
//     the winner (lines 518-544). That could let a player send an arbitrary
//     message to any member from inside a game, so it is not ported.
//   * Names may be typed in any case; "dc" is accepted for the District.
//   * A blank line at a prompt quits, as elsewhere.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";
import { findUserByHandle, getGameChampion, setGameChampion } from "../db";

export const NAME = "Presidential Campaign";
export const DESCRIPTION = "Run for President over nine months and win the electoral college.";

const GAME = "president";
const MONTHS = ["February", "March", "April", "May", "June", "July", "August", "September", "October"];
/** Slots in each region (index 0 unused). */
const SIZES = [0, 6, 13, 7, 13, 6, 7];

interface State {
  name: string;
  ev: number;
  region: number;
  slot: number;
}

const STATES: State[] = [
  { name: "Alabama", ev: 9, region: 4, slot: 9 },
  { name: "Alaska", ev: 3, region: 5, slot: 4 },
  { name: "Arizona", ev: 6, region: 6, slot: 4 },
  { name: "Arkansas", ev: 6, region: 4, slot: 12 },
  { name: "California", ev: 45, region: 5, slot: 6 },
  { name: "Colorado", ev: 7, region: 6, slot: 7 },
  { name: "Connecticut", ev: 8, region: 1, slot: 5 },
  { name: "Delaware", ev: 3, region: 2, slot: 3 },
  { name: "D.C.", ev: 3, region: 2, slot: 12 },
  { name: "Florida", ev: 17, region: 4, slot: 7 },
  { name: "Georgia", ev: 12, region: 4, slot: 8 },
  { name: "Hawaii", ev: 4, region: 5, slot: 5 },
  { name: "Idaho", ev: 4, region: 5, slot: 1 },
  { name: "Illinois", ev: 26, region: 2, slot: 9 },
  { name: "Indiana", ev: 13, region: 2, slot: 8 },
  { name: "Iowa", ev: 8, region: 3, slot: 2 },
  { name: "Kansas", ev: 7, region: 3, slot: 5 },
  { name: "Kentucky", ev: 9, region: 4, slot: 3 },
  { name: "Louisiana", ev: 10, region: 4, slot: 11 },
  { name: "Maine", ev: 4, region: 1, slot: 1 },
  { name: "Maryland", ev: 10, region: 2, slot: 5 },
  { name: "Massachusetts", ev: 14, region: 1, slot: 4 }, // 1,5 in the original (a typo)
  { name: "Michigan", ev: 21, region: 2, slot: 7 },
  { name: "Minnesota", ev: 10, region: 2, slot: 11 },
  { name: "Mississippi", ev: 7, region: 4, slot: 10 },
  { name: "Missouri", ev: 12, region: 4, slot: 13 },
  { name: "Montana", ev: 4, region: 3, slot: 6 },
  { name: "Nebraska", ev: 5, region: 3, slot: 4 },
  { name: "Nevada", ev: 3, region: 6, slot: 5 },
  { name: "New Hampshire", ev: 4, region: 1, slot: 2 },
  { name: "New Jersey", ev: 17, region: 2, slot: 4 },
  { name: "New Mexico", ev: 4, region: 6, slot: 3 },
  { name: "New York", ev: 41, region: 2, slot: 1 },
  { name: "North Carolina", ev: 13, region: 4, slot: 5 },
  { name: "North Dakota", ev: 4, region: 3, slot: 1 },
  { name: "Ohio", ev: 25, region: 2, slot: 6 },
  { name: "Oklahoma", ev: 8, region: 6, slot: 2 },
  { name: "Oregon", ev: 6, region: 5, slot: 3 },
  { name: "Pennsylvania", ev: 27, region: 2, slot: 2 },
  { name: "Rhode Island", ev: 4, region: 1, slot: 6 },
  { name: "South Carolina", ev: 8, region: 4, slot: 6 },
  { name: "South Dakota", ev: 4, region: 3, slot: 3 },
  { name: "Tennessee", ev: 10, region: 4, slot: 4 },
  { name: "Texas", ev: 26, region: 6, slot: 1 },
  { name: "Utah", ev: 4, region: 6, slot: 6 },
  { name: "Vermont", ev: 3, region: 1, slot: 3 },
  { name: "Virginia", ev: 12, region: 4, slot: 2 },
  { name: "Washington", ev: 8, region: 5, slot: 2 },
  { name: "West Virginia", ev: 6, region: 4, slot: 1 },
  { name: "Wisconsin", ev: 11, region: 2, slot: 10 },
  { name: "Wyoming", ev: 3, region: 3, slot: 7 },
];

const rand = (n: number): number => Math.floor(Math.random() * n);
const money = (n: number): string => Math.round(n).toLocaleString("en-US");

/** Your percentage of the vote in each state's slot, kept within 0-100. */
class Poll {
  private readonly v: number[][] = SIZES.map((size) => new Array<number>(size + 1).fill(50));

  get(s: State): number {
    return this.v[s.region][s.slot];
  }
  set(s: State, value: number): void {
    this.v[s.region][s.slot] = Math.max(0, Math.min(100, Math.floor(value)));
  }
  /** Adds `delta` to every slot of one region. */
  addRegion(region: number, delta: number): void {
    for (let j = 1; j <= SIZES[region]; j++) {
      this.v[region][j] = Math.max(0, Math.min(100, this.v[region][j] + delta));
    }
  }
  /** Applies f(current) to every slot of the given regions. */
  mapRegions(regions: number[], f: (current: number) => number): void {
    for (const r of regions) {
      for (let j = 1; j <= SIZES[r]; j++) {
        this.v[r][j] = Math.max(0, Math.min(100, Math.floor(f(this.v[r][j]))));
      }
    }
  }
  /** Line 7240: region r gets swing[r] (swing is indexed 1-6). */
  applySwing(swing: number[]): void {
    for (let r = 1; r <= 6; r++) this.addRegion(r, swing[r]);
  }
}

function findState(text: string): State | undefined {
  const wanted = text.trim().toLowerCase().replace(/\./g, "");
  return STATES.find((s) => s.name.toLowerCase().replace(/\./g, "") === wanted);
}

async function page(io: GameIO, lines: string[]): Promise<void> {
  io.println();
  for (const line of lines) io.println(line);
  await io.readLine("\r\nPress Enter to continue... ");
}

function listStates(io: GameIO): void {
  io.println();
  const columns = 3;
  const rows = Math.ceil(STATES.length / columns);
  for (let r = 0; r < rows; r++) {
    let line = "";
    for (let c = 0; c < columns; c++) {
      const s = STATES[r + c * rows];
      if (s) line += s.name.padEnd(20);
    }
    io.println(line.trimEnd());
  }
}

async function askState(io: GameIO, prompt: string): Promise<State | null> {
  for (;;) {
    io.println();
    const raw = (await io.readLine(prompt)).trim();
    if (raw === "") return null;
    const found = findState(raw);
    if (found) return found;
    io.println();
    io.println("You did not spell the state correctly.");
    if (await io.readYesNo("See a list of the states (Y/N)? ")) listStates(io);
  }
}

async function instructions(io: GameIO): Promise<void> {
  await page(io, [
    "            s c e n a r i o",
    "",
    "     You have decided to run for",
    "President and have obtained nomination",
    "from your party.  The campaign begins",
    "nine months before the election.  You",
    "have the options of deciding which",
    "states to visit each month, how many",
    "days you wish to spend in the states",
    "you visit, and whether the visit is",
    "for campaigning (which wins popular",
    "votes) or fund raising (which wins no",
    "popular votes but brings in",
    "contributions to meet expenses and",
    "finance campaign activities in other",
    "states).  The money that is in the",
    "campaign treasury can be spent as you",
    "wish in any state.",
  ]);
  await page(io, [
    "     At the beginning of the campaign,",
    "you are allowed to make some political",
    "decisions.  These will affect the",
    "initial attitudes of the voters with",
    "respect to you and your opponent.",
    "Throughout the campaign, you will have",
    "to make additional political decisions",
    "that will influence voter opinion.  As",
    "with all political decisions, whatever",
    "you decide will not please everyone.",
    "In some cases, changing position",
    "during a campaign can be the best",
    "strategy, while at other times, it may",
    "be disastrous.",
  ]);
  await page(io, [
    "     At the end of each month, you will",
    "receive a report of the finances of the",
    "treasury.  You will be shown the",
    "balance at the beginning of the month,",
    "the balance at the end of the month,",
    "total contributions during the month,",
    "and total expenditures during the month.",
    "",
    "     Campaigning is expensive not only",
    "because of advertising in states but",
    "also for your actual visits.  It is",
    "helpful to spend time fund raising.",
  ]);
  await page(io, [
    "     There are a few campaign laws to",
    "consider:",
    "  1) You cannot put the campaign",
    "treasury into debt.",
    "  2) A $50,000 maximum is placed on",
    "each transaction.",
    "  3) Unreported campaign contributions",
    "are illegal.  You may be tempted to",
    "accept some, but you may get caught.",
    "It may cost you the election or merely",
    "a few votes.",
    "  4) You may campaign as many days per",
    "month as you wish and visit as many",
    "states as you wish.  Each month is",
    "considered to have thirty days.",
  ]);
  await page(io, [
    "     At the end of each month, you will",
    "be shown your status in one state as of",
    "the end of the month.  This is the only",
    "indication that you will receive on",
    "your progress.",
    "     At the end of the campaign, the",
    "election is held and you will be shown",
    "the number of electoral college votes",
    "awarded by each state, to whom they",
    "were awarded, and the totals of votes",
    "that you and your opponent received.",
  ]);
  io.println();
  io.println("     Be sure to spell each state");
  io.println("correctly.  Do not use a dollar sign");
  io.println("when entering amounts of money and do");
  io.println("not use commas between number digits.");
  if (await io.readYesNo("\r\nWould you like a listing of all the states (Y/N)? ")) listStates(io);
}

interface Game {
  poll: Poll;
  funds: number;
  illegal: number; // illegal donations accepted (F)
  party: number; // 1 Democrat, 2 Republican (O2)
  most: number; // the issue most important to your campaign (GT)
  least: number; // ...and the least important (MC)
  opponent: string;
}

/** One random event. Returns "prison" if it ended the campaign. */
async function monthlyEvent(io: GameIO, g: Game): Promise<"ok" | "prison"> {
  const roll = rand(9);

  if (roll <= 1) {
    io.println("The U.S. is the target of");
    io.println("demonstrations in several Middle East");
    io.println("countries.  Several European countries");
    io.println("have also been critical of");
    io.println("our foreign policy");
    let c = 0;
    if (g.party === 2) c += 1;
    if (g.most === 6) c += 1;
    if (g.least === 6) c -= 1;
    g.poll.applySwing([0, c, c, c, c, c, c]);
  } else if (roll === 2) {
    const dropped = rand(10) <= 5;
    io.println("The rate of inflation has");
    io.println(dropped ? "dropped." : "risen.");
    let c = dropped ? 2 : -1;
    if (g.most === 2) c += 1;
    if (g.least === 2) c -= 1;
    g.poll.applySwing([0, c, c, c, c, c, c]);
  } else if (roll === 3) {
    io.println("There is a shortage of all petroleum");
    io.println("products, especially gasoline.  The");
    io.println("reasons for the shortage are unclear");
    io.println("at this time.");
    let c = 1;
    if (g.most === 3) c += 1;
    if (g.least === 3) c -= 1;
    g.poll.applySwing([0, c, c, c, c, c, c]);
  } else if (roll === 4) {
    const gift = rand(1000) + 1000;
    io.println("A political boss promises to");
    io.println(`contribute ${gift} dollars to your`);
    io.println("campaign if you will appoint some of");
    io.println("his friends to powerful positions if");
    io.println("you win.  This contribution is not");
    io.println("legal.");
    io.println();
    if (await io.readYesNo("Will you accept (Y/N)? ")) {
      g.illegal += 1;
      g.funds += gift;
    }
  } else if (roll === 5) {
    io.println("Allegations have been made that you");
    io.println("have accepted illegal campaign funds.");
    io.println("You are presently under investigation.");
    if (g.illegal === 0) {
      io.println(paint(ROLE.good, "You have been found innocent."));
    } else if (g.illegal > 5) {
      io.println(paint(ROLE.bad, "You have been found guilty and thrown"));
      io.println(paint(ROLE.bad, "in the Federal Penitentiary at"));
      io.println(paint(ROLE.bad, "Fort Leavenworth, Kansas for twenty years."));
      return "prison";
    } else {
      const pct = Math.floor(100 / (6 - g.illegal));
      io.println("You have been found guilty and you");
      io.println(`lose ${pct} % of your support`);
      io.println("in each state.");
      g.poll.mapRegions([1, 2, 3, 4, 5, 6], (e) => e * (1 - pct / 100));
    }
  } else if (roll === 6) {
    io.println(`You and ${g.opponent} agree to a televised`);
    io.println("debate.");
    if (g.most === 1) g.poll.mapRegions([2], (e) => e + Math.floor(0.07 * (100 - e)));
    if (g.most === 5) g.poll.mapRegions([4], (e) => e + Math.floor(0.06 * (100 - e)));
    if (g.least === 1) g.poll.mapRegions([2], (e) => e - Math.floor(0.05 * e));
    if (g.least === 5) g.poll.mapRegions([4], (e) => e - Math.floor(0.02 * e));
    let q = 0;
    do {
      q = Math.floor((Math.random() / 3) * 10);
    } while (q === 0);
    if (q === 3) {
      g.poll.mapRegions([1, 5], (e) => e + Math.floor(0.02 * (100 - e)));
      g.poll.mapRegions([3, 6], (e) => e + Math.floor(0.01 * (100 - e)));
      io.println(paint(ROLE.good, "You won the debate."));
    } else if (q === 1) {
      g.poll.mapRegions([1, 5], (e) => e - Math.floor(0.02 * e));
      g.poll.mapRegions([2, 4], (e) => e - Math.floor(0.01 * e));
      g.poll.mapRegions([3, 6], (e) => e - Math.floor(0.01 * e));
      io.println(paint(ROLE.bad, "You lost the debate."));
    } else {
      io.println("The debate was a draw.");
    }
  } else if (roll === 7) {
    io.println("The president of a large union promises");
    io.println("the support of the union's members if");
    io.println("you make some pro-union campaign");
    io.println("speeches.");
    io.println();
    if (await io.readYesNo("Will you accept his help (Y/N)? ")) {
      g.poll.applySwing([0, 0, -2, 3, 1, 0, 0]);
    } else {
      g.poll.applySwing([0, 0, 2, -2, -1, 1, -1]);
    }
  } else {
    io.println("Farmers and ranchers want you to");
    io.println("campaign that they should receive");
    io.println("higher prices for their products.");
    io.println("Keep in mind that consumers will not");
    io.println("like this.");
    io.println();
    if (await io.readYesNo("Will you support the farmers and\r\nranchers (Y/N)? ")) {
      g.poll.applySwing([0, 2, 3, 0, -2, 1, -2]);
    } else {
      g.poll.applySwing([0, -1, -1, 3, 2, -1, 2]);
    }
  }
  return "ok";
}

export async function run(io: GameIO): Promise<void> {
  const me = io.playerName.toUpperCase();

  io.println();
  io.println(paint(ROLE.heading, "*** The Presidential Campaign ***"));
  if (await io.readYesNo("\r\nDo you need instructions (Y/N)? ")) await instructions(io);

  io.println();
  io.println("Conditions");
  io.println();
  io.println("Choose the conditions that you wish to");
  io.println("be true.");

  let year = 0;
  for (;;) {
    io.println();
    io.println("In what year do you wish the election");
    const n = await io.readNumber("to take place> ");
    if (n === null || n > 9999) return;
    if (n === 0) continue;
    if (n % 4 !== 0) {
      io.println();
      io.println("That is not an election year.");
      io.println("It must be divisible by 4!");
      continue;
    }
    year = n;
    break;
  }

  // ---- who is President, and so who is the opponent ----
  const record = getGameChampion(GAME);
  const sitting = record ? record.champion.toUpperCase() : "";
  let opponent = sitting && sitting !== me ? sitting : "SYSOP";
  if (sitting === me) {
    io.println();
    io.println("You are the current President.");
    for (;;) {
      const raw = (await io.readLine("Pick your opponent's handle (Enter = SYSOP)> ")).trim();
      if (raw === "") {
        opponent = "SYSOP";
        break;
      }
      const found = findUserByHandle(raw);
      if (found && found.handle.toUpperCase() !== me) {
        opponent = found.handle.toUpperCase();
        break;
      }
      io.println("There is no such member (and you can't run against yourself).");
    }
  }
  io.println();
  io.println(`The current President is ${sitting || "SYSOP"}`);

  const g: Game = {
    poll: new Poll(),
    funds: 500000,
    illegal: 0,
    party: 0,
    most: 0,
    least: 0,
    opponent,
  };

  // ---- your party and the national mood ----
  io.println();
  io.println("Do you wish to be:");
  io.println("1) A Democrat or");
  io.println("2) A Republican");
  const party = await io.readChoice("> ", 1, 2);
  if (party === null) return;
  g.party = party;

  const mood = rand(100);
  let swing = mood < 30 ? -8 : mood < 40 ? -5 : mood < 55 ? 2 : mood < 65 ? 6 : 10;
  swing = -swing; // the original sets P=2, which always negates it (line 6270)
  g.poll.applySwing([0, swing, swing, swing, swing, swing, swing]);

  const lean = [0, -8, 10, -15, 12, 6, -9]; // Democratic baseline by region
  g.poll.applySwing(g.party === 1 ? lean : lean.map((v) => -v));

  io.println();
  io.println(paint(ROLE.heading, "              i s s u e s"));
  io.println();
  io.println("1) Unemployment   4) Social Adjustments");
  io.println("2) Inflation      5) Defense");
  io.println("3) Energy         6) Foreign Affairs");
  io.println();
  io.println("Which is most important to your");
  const most = await io.readChoice("campaign> ", 1, 6);
  if (most === null) return;
  g.most = most;
  io.println();
  const least = await io.readChoice("Which is least important> ", 1, 6);
  if (least === null) return;
  g.least = least;

  // ---- nine months ----
  for (let month = 1; month <= 9; month++) {
    io.println();
    io.println(paint(ROLE.heading, `Month: ${MONTHS[month - 1]}`));
    io.println(`${10 - month} months before the election`);
    const startFunds = g.funds;
    let contributions = 0;
    let expenditures = 0;
    io.println();
    io.println(`Your campaign fund has $${money(g.funds)}`);

    // visits
    let daysUsed = 0;
    for (;;) {
      const state = await askState(io, "What state do you wish to visit> ");
      if (state === null) return;

      io.println();
      io.println(`You have ${30 - daysUsed} unscheduled days`);
      io.println("left this month.");
      let days = 0;
      for (;;) {
        io.println();
        io.println("How many days do you wish to stay");
        const n = await io.readNumber("there> ");
        if (n === null) return;
        if (daysUsed + n <= 30) {
          days = n;
          break;
        }
      }
      daysUsed += days;

      let fundDays = 0;
      let campaignDays = 0;
      for (;;) {
        io.println();
        io.println(`How many of the ${days} days will be`);
        const d = await io.readNumber("for fund raising> ");
        if (d === null) return;
        const c = await io.readNumber("How many days for campaigning> ");
        if (c === null) return;
        if (days >= c + d) {
          fundDays = d;
          campaignDays = c;
          break;
        }
      }

      const income = Math.floor(state.ev * 1600 * (fundDays / 30));
      const cost = days * 1100;
      g.funds += income - cost;
      contributions += income;
      expenditures += cost;
      const before = g.poll.get(state);
      g.poll.set(state, before + Math.floor(((100 - before) * campaignDays) / 30));

      if (daysUsed >= 30) break;
      io.println();
      if (!(await io.readYesNo("Do you wish to visit another\r\nstate (Y/N)? "))) break;
    }

    // advertising
    if (g.funds > 0 && (await io.readYesNo("\r\nDo you wish to spend money on advertising (Y/N)? "))) {
      for (;;) {
        const state = await askState(io, "Spend campaign money in which state> ");
        if (state === null) return;
        io.println();
        io.println(`Your campaign fund has $${money(g.funds)}`);
        let amount = 0;
        for (;;) {
          io.println();
          const n = await io.readNumber("How much do you wish to spend> ");
          if (n === null) return;
          if (n > 50000) {
            io.println();
            io.println("The most you can spend at a single");
            io.println("time is $50,000.");
          } else if (n > g.funds) {
            io.println(paint(ROLE.bad, "You cannot put the campaign into debt."));
            io.println(`Your campaign fund has $${money(g.funds)}`);
          } else {
            amount = n;
            break;
          }
        }
        g.funds -= amount;
        expenditures += amount;
        const before = g.poll.get(state);
        g.poll.set(state, before + Math.floor((((100 - before) * amount) / 1000000) * (1 / state.ev)));
        if (g.funds <= 0) break;
        io.println();
        if (!(await io.readYesNo("Do you wish to spend money in another\r\nstate (Y/N)? "))) break;
      }
    }

    // the month's report and a poll
    io.println();
    io.println(paint(ROLE.heading, "Monthly Report to the Election"));
    io.println("Committee:");
    io.println();
    io.println("Beginning of month        End");
    io.println(`$${money(startFunds)}              $${money(g.funds)}`);
    io.println();
    io.println(`Contributions = $${money(contributions)}`);
    io.println(`Expenditures = $${money(expenditures)}`);

    const polled = STATES[rand(STATES.length)];
    const support = g.poll.get(polled);
    io.println();
    if (support > 50) {
      io.println(paint(ROLE.good, `Polls show you are ahead of ${opponent} in ${polled.name}.`));
      io.println(paint(ROLE.good, `You have ${support}% of the vote.`));
    } else if (support < 50) {
      io.println(paint(ROLE.bad, `Polls show ${opponent}`));
      io.println(paint(ROLE.bad, `ahead of you in ${polled.name}.`));
      io.println(paint(ROLE.bad, `He has ${100 - support}% of the vote.`));
    } else {
      io.println(`Polls show you are even with ${opponent} in ${polled.name}.`);
    }
    await io.readLine("\r\nPress Enter to begin next month> ");

    io.println();
    const outcome = await monthlyEvent(io, g);
    if (outcome === "prison") {
      io.println();
      io.println("Your campaign is over.");
      return;
    }
    g.poll.mapRegions([1, 2, 3, 4, 5, 6], (e) => e - 2);
    if (month < 9) await io.readLine("\r\nPress Enter> ");
  }

  // ---- election night ----
  io.println();
  io.println(paint(ROLE.heading, "        Election Night Results"));
  io.println("           Electoral Votes");
  io.println();
  io.println("                          Your  Opponent");
  io.println("State          You  Opp.  Total   Total");
  io.println();
  let yours = 0;
  let theirs = 0;
  for (const state of STATES) {
    const youWon = g.poll.get(state) > 50;
    if (youWon) yours += state.ev;
    else theirs += state.ev;
    const youCol = youWon ? String(state.ev).padStart(3) : "   ";
    const oppCol = youWon ? "    " : String(state.ev).padStart(4);
    io.println(
      paint(
        youWon ? ROLE.good : ROLE.bad,
        `${state.name.padEnd(14)} ${youCol} ${oppCol}   ${String(yours).padStart(4)}   ${String(theirs).padStart(4)}`
      )
    );
  }

  const youWin = yours > theirs;
  const winner = youWin ? me : opponent;
  const loser = youWin ? opponent : me;
  const margin = Math.abs(yours - theirs);
  io.println();
  io.println(paint(youWin ? ROLE.good : ROLE.bad, `${winner} IS THE WINNER`));
  io.println(paint(youWin ? ROLE.good : ROLE.bad, `OF THE ${year} PRESIDENTIAL ELECTION.`));
  io.println();
  io.println(`${winner} HAS ${margin}`);
  io.println("ELECTORAL VOTES, MORE THAN");
  io.println(`HIS OPPONENT, ${loser}.`);

  if (youWin && me !== sitting) {
    io.println();
    io.println("Moving you into the White House...");
    setGameChampion(GAME, io.playerName);
  }
}
