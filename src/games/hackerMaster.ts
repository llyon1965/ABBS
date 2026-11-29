// Ported from GAMES_128_8.bas lines 45000-45540 ("Hacker Master"), which
// the original credits "converted for All American BBS by Nick Smith". A
// harmless spy-thriller toy: you are shown five "mystery numbers" to dial,
// and each connects to a pretend system that wants an access code. It is up
// to you to guess the codes - each is only a number in a hard-coded range,
// checked in the source, and you get a few tries before the connection is
// "terminated". There is nothing real in it: no numbers are dialled, nothing
// is connected to, and the typed entries are not stored or shown to anyone
// but the player.
//
//   1  a spy agency: a 5-digit access code (20000-50000), then a query code
//      (1 = a pretend missile launch, 2 = a pretend assassination order,
//      3 = "today's secret message", which reports on what you did earlier
//      in the same visit, once you repeat your code)
//   2  a secret service: any number of 500 or more, the 2-letter code SS, then
//      a 5-digit agent code (90000-95000) for a briefing and a password
//   3  a satellite network: the first key you press must be H, then a 7-digit
//      authorization code (1000000-1300000) and a 6-digit satellite code
//      (500000-650000) to "adjust" a pretend satellite
//   4  a billing network: a 5-digit code (73000-89000), a 7-digit account
//      number (4935000-6123450), then debit, credit or cancel
//   5  out of service
//
// Deliberate differences from the original:
//   * The five telephone numbers on the menu looked like real 1980s numbers,
//     and one screen printed the BBS's own; they are replaced with fictional
//     555-01xx numbers (the range reserved for fiction).
//   * The Secret Service briefing named a real group ("an unidentified
//     p.l.o. faction") in a threat against the President; it now says "an
//     unidentified foreign faction".
//   * A NEGATIVE menu choice crashed the original (ON...GOSUB with a
//     negative number is an illegal-quantity error); it re-asks.
//   * "Today's secret message" tested an attempt counter that nothing ever
//     incremented, so a wrong repeat code could never lock you out; that is
//     kept (the only ways out are the right code or 0) - but note it.
//   * The dramatic delay loops are dropped. A blank line at the menu quits.
//   * Whatever you type as a destination or a victim is capped in length and
//     shown only to you.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";
import { sanitizeSingleLine } from "../textSafety";

export const NAME = "Hacker Master";
export const DESCRIPTION = "Dial five mystery numbers and try to break the pretend systems' codes.";

const NUMBERS = ["555-0101", "555-0102", "555-0103", "555-0104", "555-0105"];

/** What the caller did earlier in this visit (the original's J, LN$(0..2)). */
interface Visit {
  last: 0 | 1 | 2;
  destination: string;
  warheads: number;
  victim: string;
}

const clean = (text: string): string => sanitizeSingleLine(text).slice(0, 40);

async function terminated(io: GameIO): Promise<void> {
  io.println();
  io.println(paint(ROLE.bad, "      ** Connection Terminated **"));
}

// ---- 1: the spy agency (lines 45082-45262) ----

async function agency(io: GameIO, visit: Visit): Promise<void> {
  io.println();
  io.println("     ******************************");
  io.println(paint(ROLE.heading, "     *    Central Intelligence    *"));
  io.println("     *          Agency            *");
  io.println("     ******************************");

  let code = 0;
  let bad = 0;
  for (;;) {
    if (bad === 4) return terminated(io);
    io.println();
    io.println("Enter your five digit access code-");
    const n = await io.readNumber("-----> ");
    if (n === null) return; // anything but digits drops you back to the menu
    code = n;
    if (code === 0) return terminated(io);
    if (code < 20000 || code > 50000) {
      io.println(paint(ROLE.bad, "--Unauthorized code...try again-"));
      bad += 1;
      continue;
    }
    break;
  }

  io.println();
  io.println(paint(ROLE.good, "Connection Established..."));
  bad = 0;
  let query = 0;
  for (;;) {
    if (bad === 5) return terminated(io);
    io.println();
    const raw = (await io.readLine("Enter query code---> ")).trim();
    if (raw === "" || raw.length > 3) return;
    query = /^\d+$/.test(raw) ? parseInt(raw, 10) : -1;
    if (query < 0 || query > 3) {
      io.println(paint(ROLE.bad, "--Invalid Code--"));
      bad += 1;
      continue;
    }
    break;
  }

  if (query === 1) {
    visit.last = 1;
    io.println();
    io.println(paint(ROLE.warn, "      -- Nuclear Missile Launch --"));
    const destination = clean(await io.readLine("Enter destination--> "));
    const warheads = await io.readNumber("Enter # of warheads--> ");
    if (warheads === null) return;
    visit.destination = destination || "AN UNKNOWN TARGET";
    visit.warheads = warheads;
    io.println(`${warheads} warheads have been deployed.`);
    io.println(`Destination is ${visit.destination}.`);
    io.println("    Est. time of arrival- 20.03 secs.");
    io.println(`${visit.destination} has been destroyed....`);
  } else if (query === 2) {
    visit.last = 2;
    io.println();
    io.println(paint(ROLE.warn, "         --   Assassination   --"));
    io.println();
    const victim = clean(await io.readLine("Enter name of victim--> "));
    const location = clean(await io.readLine("Enter location of victim--> "));
    visit.victim = victim || "THE SUBJECT";
    io.println(`Subject-  ${visit.victim}`);
    io.println(`Location- ${location}`);
    io.println("  Your code has been confirmed.");
    io.println("  The activity has been scheduled...");
    io.println("  Time to activity-------  04.56 hours");
  } else if (query === 3) {
    io.println();
    io.println(paint(ROLE.heading, "      -- Today's Secret Message --"));
    io.println();
    io.println("Enter your five digit code again.");
    for (;;) {
      const again = await io.readNumber("---> ");
      if (again === null) return;
      if (again === 0) return terminated(io);
      if (again === code) break;
      io.println();
      io.println("    -That's not your code-try again-");
    }
    io.println();
    io.println("Please wait-");
    io.println("Searching update directory...");
    io.println();
    if (visit.last === 0) {
      io.println("    There is no message at this time.");
    } else if (visit.last === 2) {
      io.println(`${visit.victim} is scheduled for`);
      io.println("assassination today...");
    } else {
      io.println(`${visit.destination} has been destroyed in`);
      io.println(`a ${visit.warheads} warhead attack...`);
    }
  }
  // query 0: nothing happens, as in the original
}

// ---- 2: the secret service (lines 45264-45350) ----

async function secretService(io: GameIO): Promise<void> {
  io.println();
  let bad = 0;
  for (;;) {
    if (bad === 5) return terminated(io);
    const n = await io.readNumber("--> ");
    if (n === null) return;
    bad += 1;
    if (n === 0 || n < 500) continue;
    break;
  }

  io.println();
  io.println("        --------------------------");
  io.println(paint(ROLE.heading, "              Secret Service"));
  io.println("        --------------------------");
  for (;;) {
    io.println();
    const entry = (await io.readLine("Enter 2 letter entry code- ")).trim().toUpperCase();
    if (entry === "SS") break;
    if (bad === 5) return terminated(io);
    io.println(paint(ROLE.bad, "--Invalid code--Try again..."));
    bad += 1;
  }

  io.println();
  io.println("      S E C R E T    S E R V I C E");
  io.println("              H O T L I N E");
  bad = 0;
  for (;;) {
    io.println();
    io.println("Enter your five digit agent code-");
    const agent = (await io.readNumber("-----> ")) ?? 0;
    if (agent === 0) return terminated(io);
    if (agent < 90000 || agent > 95000) bad += 1;
    if (bad === 5) return terminated(io);
    if (agent < 90000 || agent > 95000) {
      io.println(paint(ROLE.bad, "--Unauthorized code...try again-"));
      continue;
    }
    break;
  }

  io.println();
  io.println(paint(ROLE.good, "    *** High Security Access ***"));
  io.println();
  io.println("  Today's message- All agents are to");
  io.println("meet tomorrow at 12:00 at the White");
  io.println("House underground facility.  The Pres-");
  io.println("ident's life has been threatened by");
  io.println("an unidentified foreign faction...");
  io.println();
  io.println("  Your secret password will be...");
  io.println();
  io.println("             strawberry");
  await io.readLine("\r\nPress Enter to continue... ");
}

// ---- 3: the satellite network (lines 45352-45442) ----

async function satellite(io: GameIO): Promise<void> {
  io.println();
  const first = (await io.readLine("> ")).trim().toUpperCase().charAt(0);
  if (first !== "H") {
    io.println();
    io.println("   Incorrect entry letter- Consult your");
    io.println("A.T.& T. computer network instruction");
    io.println("guide.   Your call is automatically");
    io.println("cancelled if the first keystroke is");
    io.println("not the correct entry key...");
    io.println();
    io.println(paint(ROLE.bad, "        >>>>> autologoff <<<<<"));
    return;
  }

  io.println();
  io.println("--------------------------------------");
  io.println("          A    TTTTT   TTTTT");
  io.println("         A A     T       T");
  io.println("        A   A    T   &   T");
  io.println("        AAAAA    T       T");
  io.println("        A   A    T       T");
  io.println("--------------------------------------");
  io.println(paint(ROLE.heading, "       Satellite Communications"));
  io.println("--------------------------------------");

  let bad = 0;
  for (;;) {
    if (bad === 4) return terminated(io);
    io.println();
    io.println("     Enter your seven digit auth-");
    const n = await io.readNumber("   Authorization code---> ");
    if (n === null) return;
    if (n === 0 || bad === 4) return terminated(io);
    if (n < 1000000 || n > 1300000) {
      io.println("--Unauthorized code...try again-");
      bad += 1;
      continue;
    }
    break;
  }

  io.println("        Remote Site Satellite");
  io.println("              Adjustment");
  io.println("--------------------------------------");
  bad = 0;
  for (;;) {
    if (bad === 4) return terminated(io);
    const n = await io.readNumber("6 digit satellite code--> ");
    if (n === null) return;
    if (n === 0) return terminated(io);
    if (n < 500000 || n > 650000) {
      io.println("--Unauthorized code...try again-");
      bad += 1;
      continue;
    }
    break;
  }
  await io.readLine("Enter new 'X' setting-> ");
  await io.readLine("Enter new 'Y' setting-> ");
  await io.readLine("Enter new 'Z' setting-> ");
  io.println();
  io.println(paint(ROLE.good, "     ****Satellite Adjusted****"));
}

// ---- 4: the billing network (lines 45444-45537) ----

async function billing(io: GameIO): Promise<void> {
  io.println();
  io.println("**************************************");
  io.println("*                                    *");
  io.println(paint(ROLE.heading, "*       M A S T E R C A R D          *"));
  io.println("*         Billing Network            *");
  io.println("*       (Authorized Personnel        *");
  io.println("*                Only)               *");
  io.println("**************************************");

  let bad = 0;
  for (;;) {
    io.println();
    io.println("Enter your 5 digit authorization code-");
    const code = (await io.readNumber("-----> ")) ?? 0;
    if (code === 0) return terminated(io);
    if (code < 73000 || code > 89000) bad += 1;
    if (bad === 5) return terminated(io);
    if (code < 73000 || code > 89000) {
      io.println("--Unauthorized code...try again-");
      continue;
    }
    break;
  }

  io.println();
  io.println("          m a s t e r c a r d");
  io.println("--------------------------------------");
  io.println("          Debit/Credit/Cancel");
  io.println("--------------------------------------");
  bad = 0;
  for (;;) {
    if (bad === 4) return terminated(io);
    io.println();
    io.println("     Enter credit card account");
    const account = await io.readNumber("     number---> ");
    if (account === null) return;
    if (account === 0) return terminated(io);
    if (String(account).length !== 7) {
      io.println("     -Account number is 7 digits-");
      continue;
    }
    if (account < 4935000 || account > 6123450) {
      io.println("  -Unauthorized code...try again-");
      bad += 1;
      continue;
    }
    break;
  }

  io.println();
  await io.readLine("Account number--> ");
  for (;;) {
    io.println();
    io.println("--------------------------------------");
    io.println("Enter  -d-  for debit");
    io.println("       -c-  for credit");
    io.println("       -x-  to cancel the account");
    const choice = (await io.readLine("\r\n--> ")).trim().toUpperCase();
    if (choice === "") return;
    if (choice === "X") {
      io.println();
      io.println("        -Account Discontinued-");
      return;
    }
    if (choice === "D" || choice === "C") {
      await io.readLine("\r\n  Amount--> ");
      io.println();
      io.println(paint(ROLE.good, "         -Transaction Complete-"));
      return;
    }
  }
}

export async function run(io: GameIO): Promise<void> {
  const visit: Visit = { last: 0, destination: "", warheads: 0, victim: "" };

  io.println();
  io.println(" **********************************");
  io.println();
  io.println("          THE");
  io.println("          MASTER");
  io.println(paint(ROLE.heading, "          H A C K E R"));
  io.println();
  io.println(" **********************************");
  io.println();
  io.println("Converted for All American BBS");
  io.println("by Nick Smith");
  io.println();
  io.println("  The next screen will display several");
  io.println("'mystery' numbers that you may dial.");
  io.println("After you dial a number, the connection");
  io.println("will be established.  You will be online");
  io.println("with another computer somewhere.  You");
  io.println("may or may not be prompted for informa-");
  io.println("tion.  It is up to you to decide how to");
  io.println("get into the system.  Good luck trying");
  io.println("to break the codes and guess passwords.");
  io.println();
  io.println("(These are pretend systems: nothing real");
  io.println("is dialled or contacted.)");
  await io.readLine("\r\nPress Enter to continue... ");

  for (;;) {
    io.println();
    io.println(paint(ROLE.heading, "           -Mystery Numbers-"));
    io.println();
    io.println("         enter         to dial");
    io.println("         -----         -------");
    NUMBERS.forEach((number, i) => io.println(`           ${i + 1}           ${number}`));
    io.println();

    let choice = -1;
    for (;;) {
      const raw = (await io.readLine("Enter choice or '0' to exit--> ")).trim();
      if (raw === "") return;
      if (/^\d{1,3}$/.test(raw) && parseInt(raw, 10) <= NUMBERS.length) {
        choice = parseInt(raw, 10);
        break;
      }
      io.println(" Choice out of range...Retry");
    }
    if (choice === 0) return;

    io.println();
    io.println(" ---Now dialing number...please wait---");
    if (choice === 1) await agency(io, visit);
    else if (choice === 2) await secretService(io);
    else if (choice === 3) await satellite(io);
    else if (choice === 4) await billing(io);
    else {
      io.println();
      io.println(" Number out of service...");
    }
  }
}
