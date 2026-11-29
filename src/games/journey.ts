// Ported from GAMES_128_3.bas lines 11020-11825 ("Journey" - the classic
// "Camel" desert-crossing game). Cross 200 miles of the Gobi desert on a
// camel while a tribe of pygmies chases you. Every turn you give a
// command:
//   1 drink from your canteen (takes no time; 6 drinks per fill-up)
//   2 ahead at a moderate speed   (0-9 miles; tires the camel by 1)
//   3 ahead at full speed         (0-18 miles; tires the camel by 3)
//   4 stop for the night          (rests the camel; the pygmies gain)
//   5 status check
//   6 hope for help               (a 10% chance; otherwise you die)
// You must drink at least every 4 commands or you die of thirst; the camel
// dies if its tiredness reaches 8; the pygmies catch you if they reach
// your position (they start moving on your 4th command, 2-11 miles a
// turn). Each move has a 6% chance of Berber capture (a sub-menu: escape,
// or wait for the ransom), else oases, sandstorms and camel injuries can
// happen. After winning, being caught or dying you may play again.
//
// Deliberate differences from the original - Journey as written is close
// to UNWINNABLE and has clear typos, all fixed and listed here:
//   * OASES NEVER APPEARED. Line 11545 reads "O=INT(10*(1))" - the RND(1)
//     is missing, so O is always 10 and the "oasis" test (O<=2) can never
//     be true. Without oases a 6-drink canteen (24 commands) cannot cross
//     200 miles. It is O=INT(10*RND(1)), a 30% chance, as the rest of the
//     code expects.
//   * THE STATUS COMMAND (5) FELL INTO THE DRINK COMMAND: line 11385 has
//     no jump, so looking at your status also drank from the canteen.
//     It now just shows the status.
//   * BERBER CAPTURE NEVER STUCK: the flag Q that means "captured" is
//     tested at line 11195 but never set to 1 anywhere, so "wait for
//     payment" did nothing. It is set on capture and cleared when freed.
//   * A command other than 1-6 fell through to "hope for help" (a 90%
//     chance of death for a typo); it re-asks instead.
//   * The blank-line quit applies as everywhere else in the original.

import { GameIO } from "./engine";
import { gauge, paint, ROLE } from "../screen";

export const NAME = "Journey";
export const DESCRIPTION = "Cross 200 miles of desert by camel with pygmies at your heels.";

const rand = (n: number): number => Math.floor(Math.random() * n);

type Outcome = "win" | "caught" | "dead" | "quit";

const EPITAPHS: string[][] = [
  ["The National Camel's Union is", "not attending your funeral!"],
  ["Your body was eaten by vultures", "and imported cannibals !"],
  ["The local Sheik now uses your", "skull for a change purse!"],
  ["People with little intelligence", "should stay out of the desert"],
  ["Turkeys should fly, not ride camels!"],
];

function instructions(io: GameIO): void {
  io.println();
  io.println("The object of Journey is");
  io.println("to travel 200 miles across the");
  io.println("great Gobi Desert.  A tribe of knocked");
  io.println("kneed pygmies will be chasing you.");
  io.println("You will be asked for commands every so often.");
  io.println();
  io.println("C O M M A N D S :");
  io.println();
  io.println("#1 DRINK FROM YOUR CANTEEN");
  io.println("#2 AHEAD MODERATE SPEED");
  io.println("#3 AHEAD FULL SPEED");
  io.println("#4 STOP FOR THE NIGHT");
  io.println("#5 STATUS CHECK");
  io.println("#6 HOPE FOR HELP");
  io.println();
  io.println("You have one quart of water");
  io.println("which will last you six drinks.");
  io.println("You must renew your water");
  io.println("supply completely at an oases.");
  io.println("You get a half a quart if found by help.");
  io.println("If help does not find you");
  io.println("after command six, you lose.");
}

/** The Berber sub-menu (lines 11445-11535). */
async function captivity(io: GameIO): Promise<"free" | "still" | "dead" | "quit"> {
  io.println("#7 ATTEMPT AN ESCAPE");
  io.println("#8 WAIT FOR PAYMENT");
  const choice = await io.readChoice("Your sub-command> ", 7, 8);
  if (choice === null) return "quit";

  if (choice === 8) {
    if (rand(100) > 24) {
      io.println("The local sultan is collecting..just wait.");
      return "still";
    }
    io.println();
    io.println("Your ransom has been paid");
    io.println("and you are free to go.");
    return "free";
  }
  if (rand(10) < 5) {
    io.println("You were mortally wounded");
    io.println("by a pig stabber while escaping.");
    return "dead";
  }
  io.println("Congratulations, you successfully escaped!");
  return "free";
}

async function trek(io: GameIO): Promise<Outcome> {
  let thirst = 4; // commands you can still go without a drink
  let drinks = 6;
  let miles = 0;
  let pygmies = 0;
  let fatigue = 0;
  let turns = 0;
  let captured = false;
  let fast = false;

  const move = (): void => {
    if (fast) {
      miles += 2 * rand(10);
      io.println("Your camel is burning across the desert sands.");
    } else {
      miles += rand(10);
      io.println("Your camel likes this pace.");
    }
  };

  for (;;) {
    if (miles > 199) {
      io.println();
      io.println(paint(ROLE.good, "You win, a party is"));
      io.println("being given in your honor...");
      io.println("...the pygmies are planning to attend...");
      return "win";
    }

    thirst -= 1;
    if (thirst === 1) io.println(paint(ROLE.warn, "----------W A R N I N G---------- GET A DRINK"));
    if (thirst < 0) {
      io.println(paint(ROLE.bad, "You ran out of water...sorry chum!"));
      return "dead";
    }
    turns++;
    const pygmyAdvance = Math.floor(10 * Math.random() + 2.5);

    if (captured) {
      const result = await captivity(io);
      if (result === "quit") return "quit";
      if (result === "dead") return "dead";
      if (result === "free") captured = false;
      continue;
    }

    if (turns >= 4) {
      pygmies += pygmyAdvance;
      if (pygmies >= miles) {
        io.println();
        io.println(paint(ROLE.bad, "The pygmies have captured you."));
        io.println("Camel and people soup is");
        io.println("their favorite dish!");
        return "caught";
      }
      io.println(`The pygmies are ${miles - pygmies} miles behind you.`);
    }
    io.println(`You have travelled ${miles} miles alltogether. ${gauge(Math.max(0, miles), 200)}`);

    let command = 0;
    for (;;) {
      io.println();
      const c = await io.readChoice("What is your command> ", 1, 6);
      if (c === null) return "quit";
      if (c === 1) {
        drinks--;
        if (drinks < 0) return "dead";
        io.println("Better watch for an oases!");
        thirst = 4;
        continue;
      }
      if (c === 5) {
        io.println(`Your camel has ${7 - fatigue} good days left.`);
        io.println(`You have ${drinks} drinks left in your canteen. ${gauge(Math.max(0, drinks), 6)}`);
        io.println(`You can go ${thirst} commands without drinking.`);
        continue;
      }
      command = c;
      break;
    }

    if (command === 4) {
      io.println("Your camel thanks you!");
      fatigue = 0;
      continue;
    }
    if (command === 6) {
      if (rand(10) !== 1) return "dead";
      io.println("Help has found you in a state of unconsciousness.");
      drinks = 3;
      thirst = 4;
      continue;
    }

    if (command === 2) {
      fatigue += 1;
      fast = false;
      if (fatigue === 8) {
        io.println();
        io.println("You dirty rapscallion!");
        io.println("You ran your poor camel to death !");
        return "dead";
      }
    } else {
      fatigue += 3;
      fast = true;
      if (fatigue > 7) {
        io.println();
        io.println("You dirty rapscallion!");
        io.println("You ran your poor camel to death !");
        return "dead";
      }
    }

    // ---- what happens on this move ----
    if (rand(100) <= 5) {
      io.println();
      io.println("Wild Berbers hidden");
      io.println("in the sand have captured you.");
      io.println("Luckily the local Sheik");
      io.println("has agreed to their ransom-");
      io.println("demands...but...watch for the pygmies!");
      io.println("You have a new choice of sub-commands:");
      captured = true;
      const result = await captivity(io);
      if (result === "quit") return "quit";
      if (result === "dead") return "dead";
      if (result === "free") captured = false;
      continue;
    }

    if (rand(10) <= 2) {
      io.println();
      io.println(paint(ROLE.good, "You have arrived at an oases."));
      io.println("Your camel is");
      io.println("filling your canteen and eating figs.");
      thirst = 4;
      drinks = 6;
      move();
      continue;
    }

    if (rand(100) <= 5) {
      io.println();
      io.println(paint(ROLE.warn, "You have been caught in a sandstorm."));
      io.println("Good luck!");
      const amount = rand(10);
      miles += rand(10) < 5 ? -amount : amount;
      io.println();
      io.println(`Your new position is ${miles} miles so far!`);
      move();
      continue;
    }

    if (rand(100) <= 5) {
      pygmies += 1;
      io.println();
      io.println("Your camel hurt his hump.");
      io.println("Luckily the pygmies were footweary!");
    }
    move();
  }
}

export async function run(io: GameIO): Promise<void> {
  if (await io.readYesNo("\r\nWould you like instructions (Y/N)? ")) instructions(io);

  for (;;) {
    io.println();
    io.println("Good luck and good traveling!");
    io.println();
    io.println("You are in the middle of");
    io.println("the desert at an oasis.");

    const outcome = await trek(io);
    if (outcome === "quit") return;

    if (outcome === "dead") {
      io.println();
      io.println(paint(ROLE.bad, "You died in the desert."));
      const lines = EPITAPHS[rand(EPITAPHS.length)];
      io.println();
      for (const line of lines) io.println(line);
    }

    if (!(await io.readYesNo("\r\nWant a new camel and a new game (Y/N)? "))) {
      io.println();
      io.println("-----------------");
      io.println("     CHICKEN");
      io.println("-----------------");
      return;
    }
  }
}
