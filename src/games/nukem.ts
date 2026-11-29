// NUKEM! - the terminal interface (design doc NUKEM_DESIGN.md). The only file
// that talks to the player through GameIO; the rules are in src/nukem/ (engine.ts:
// the maths, store.ts: the records and the PvP safeguards).
//
// Ported from GAMES_128_12.bas (lines 50000-54700). The nations are invented
// (the original used real ones), nobody is ever eliminated (a "knockout" restarts
// the victim), and a campaign ends at ten knockouts. See the design document.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";
import { findUserByHandle } from "../db";
import * as rules from "../nukem/engine";
import * as store from "../nukem/store";

export const NAME = "NUKEM!";
export const DESCRIPTION = "Rule a nation, build a missile arsenal and win the cold war (other members rule the rest).";

const blocName = (bloc: number): string => rules.BLOCS[bloc] ?? "";
const nowSec = (): number => Math.floor(Date.now() / 1000);
const hd = (s: string): string => paint(ROLE.heading, s);

/** Reads a whole number (H = help). Blank asks again. */
async function askAmount(io: GameIO, prompt: string, help?: () => void): Promise<number> {
  for (;;) {
    const raw = (await io.readLine(prompt)).trim();
    if (raw.toUpperCase() === "H" && help) {
      help();
      continue;
    }
    if (/^\d{1,7}$/.test(raw)) return parseInt(raw, 10);
    io.println("Please enter a whole number.");
  }
}

function showStatus(io: GameIO, r: store.Ruler): void {
  const c = r.country;
  io.println();
  io.println(hd(`RULER of ${r.name}  (${blocName(r.bloc)})`));
  io.println(`  Launch-ready missiles: ${c.missiles}`);
  io.println(`  Sabasnoops: ${c.sabasnoops}      Plutonium: ${c.plutonium}`);
  io.println(`  Technicians: ${c.technicians}     Electronics: ${c.electronics}`);
  io.println(`  Reactors: ${c.reactors}        Delivery systems: ${c.delivery}`);
  io.println(`  Spies: ${c.spies}           Interceptors: ${c.interceptors}`);
  io.println(`  Moves left today: ${c.moves}   Population: ${c.population} million   Money: ${c.money + c.dbud + c.pbud} million`);
  io.println(`  State of the union: ${rules.moraleBand(c.morale)}   Tax: ${rules.TAX_NAMES[c.tax]}   Knockouts: ${c.knockouts} of ${rules.RULES.knockoutsToWin}`);
  const shield = r.shieldUntil - nowSec();
  if (shield > 0) {
    io.println(paint(ROLE.good, `  A shield protects you for another ${Math.ceil(shield / 3600)} hour${Math.ceil(shield / 3600) === 1 ? "" : "s"}.`));
  }
  if (c.virus > 0) io.println(paint(ROLE.bad, "  Millions are infected with a virus!"));
}

function seatTag(s: store.Seat): string {
  switch (s.status) {
    case "unclaimed":
      return "unclaimed";
    case "reclaimable":
      return `${s.rulerHandle} (away over ${rules.RULES.reclaimDays} days - can be taken)`;
    case "dormant":
      return `${s.rulerHandle} (away - out of reach)`;
    case "shielded":
      return `${s.rulerHandle} (shielded)`;
    default:
      return `${s.rulerHandle}`;
  }
}

function showSeats(io: GameIO, seats: store.Seat[], mark?: (s: store.Seat) => string): void {
  io.println();
  for (let bloc = 0; bloc < rules.BLOCS.length; bloc++) {
    io.println(hd(`-- ${blocName(bloc)} --`));
    for (const s of seats.filter((x) => x.bloc === bloc)) {
      io.println(`  ${String(s.slot).padStart(2)}. ${s.name.padEnd(10)} ${seatTag(s)}   knockouts ${s.knockouts}${mark ? mark(s) : ""}`);
    }
  }
}

function showHelp(io: GameIO): void {
  io.println();
  io.println("NUKEM!  Rule a nation of 75 million people. Each day you get 6 moves.");
  io.println("A move: set TAXES (high taxes make money but unhappy people), pay for SOCIAL");
  io.println("PROGRAMS, split the rest between DEFENSE and PROPAGANDA, BUY plutonium,");
  io.println("electronics, delivery systems, reactors, spies, sabasnoops and technicians,");
  io.println("then IMPLEMENT two things (assemble missiles, start reactors, convert missiles to");
  io.println("interceptors, clear sabotage, spy), then ATTACK: launch missiles, win people over");
  io.println("with propaganda, or sabotage someone's missiles.");
  io.println();
  io.println("Reduce a rival to a knockout (its people fall to the floor of 15 million) and you");
  io.println(`score it. The first ruler with ${rules.RULES.knockoutsToWin} knockouts wins the campaign and a place in the`);
  io.println("Hall of Fame; then a new campaign starts and every nation begins afresh.");
  io.println();
  io.println("To keep it fair:");
  io.println("  - nobody is ever put out of the game: a knocked-out nation starts again, with");
  io.println(`    a ${rules.RULES.knockoutShieldHours}-hour shield, and keeps its ruler;`);
  io.println(`  - new rulers are shielded for ${rules.RULES.newcomerShieldDays} days (attacking ends your own shield);`);
  io.println(`  - a ruler away for over ${rules.RULES.dormantDays} days cannot be attacked;`);
  io.println(`  - a nation suffers at most ${rules.RULES.hostilePerDay} hostile acts a day, and loses at most ${rules.RULES.lossShareCap * 100}% of`);
  io.println("    its people to other members in a day;");
  io.println("  - unclaimed nations cannot be attacked;");
  io.println("  - what was done to you is listed for you (command A).");
}

// ---------------------------------------------------------------- taking a seat

async function seizeFlow(io: GameIO, userId: number): Promise<store.Ruler | null> {
  for (;;) {
    const seats = store.listSeats();
    const free = seats.filter((s) => s.status === "unclaimed" || s.status === "reclaimable");
    io.println();
    io.println(hd("=== Nations ==="));
    showSeats(io, seats);
    if (free.length === 0) {
      io.println();
      io.println("Every nation has a ruler who is playing. Come back later.");
      return null;
    }
    const raw = (await io.readLine("\r\nSeize which nation (Enter to leave)? ")).trim();
    if (raw === "") return null;
    const slot = /^\d{1,2}$/.test(raw) ? parseInt(raw, 10) : 0;
    if (!free.some((s) => s.slot === slot)) {
      io.println("Choose an unclaimed nation from the list.");
      continue;
    }
    const seat = free.find((s) => s.slot === slot) as store.Seat;
    if (!(await io.readYesNo(`Take control of ${seat.name} (Y/N)? `))) continue;
    const r = store.seize(userId, slot);
    if (r.ok) {
      io.println(paint(ROLE.good, `You have seized control of ${seat.name}!`));
      io.println(`A ${rules.RULES.newcomerShieldDays}-day shield protects you while you build.`);
      return r.ruler;
    }
    io.println(r.reason);
  }
}

// ------------------------------------------------------------------- a move

function economyHelp(io: GameIO): void {
  io.println();
  io.println("Taxes give money, but high taxes make the people unhappy (-1 a move for HIGH,");
  io.println("-2 for SQUEEZE, +1 for LOW). Social programs: spend about 10% of your people (the");
  io.println("minimum) or morale suffers; spend more and it rises. If morale falls under 1,");
  io.println("the people REVOLT and you lose people and arms.");
}

async function budgetFlow(io: GameIO, userId: number, r: store.Ruler): Promise<void> {
  const c = r.country;
  io.println();
  io.println(hd("=== TAXES ==="));
  let tax = c.tax;
  for (;;) {
    io.println(`Your tax rate is: ${rules.TAX_NAMES[tax]}`);
    io.println("  (1) Low   (2) Fair   (3) High   (4) SQUEEZE");
    const raw = (await io.readLine("New rate (1-4), or Enter to keep it> ")).trim();
    if (raw === "") break;
    const n = parseInt(raw, 10);
    if (n >= 1 && n <= 4) tax = n;
    else io.println("Choose 1 to 4.");
  }

  const income = rules.taxIncome(c.population, tax);
  const money = c.money + income;
  io.println();
  io.println(hd("=== BUDGET ==="));
  io.println(`Taxes bring in ${income} million: you have ${money} million.`);
  const minimum = rules.minimumSocial(c.population, money);
  io.println("You must spend money on social programs.");
  io.println(`Population: ${c.population} million.   Minimum needed: ${minimum}`);
  let social = 0;
  for (;;) {
    social = await askAmount(io, "Allot how much to social programs (H = help)> ", () => economyHelp(io));
    if (social <= money) break;
    io.println("TOO MUCH!");
  }
  const left = social >= 1 ? money - social : money;
  io.println();
  io.println(hd("=== DEFENSE / PROPAGANDA ==="));
  io.println(`You have ${left} million to spend. What you put into defense can buy arms;`);
  io.println("whatever is left becomes your propaganda budget.");
  let defense = 0;
  for (;;) {
    defense = await askAmount(io, "Allot how much to DEFENSE> ");
    if (defense <= left) break;
    io.println("TOO MUCH!");
  }
  const res = store.submitBudget(userId, { tax, social, defense });
  io.println(res.ok ? "" : res.reason);
  if (res.ok) for (const line of res.lines) io.println(line);
}

async function purchaseFlow(io: GameIO, userId: number, r: store.Ruler): Promise<void> {
  io.println();
  io.println(hd("=== DEFENSE SPENDING ==="));
  io.println(`Defense budget: ${r.country.dbud} million`);
  rules.ITEMS.forEach((it, i) => io.println(`  (${i + 1}) ${it.label.padEnd(18)} ${it.cost} each`));
  io.println("  (8) Help");
  const raw = (await io.readLine("Enter a number, or 0 for none> ")).trim();
  if (raw === "" || raw === "0") {
    store.finishPurchases(userId);
    return;
  }
  const n = parseInt(raw, 10);
  if (n === 8) {
    io.println();
    io.println("A missile needs 1 plutonium, 1 electronics, 1 delivery system and 1 technician.");
    io.println("Reactors make plutonium. Spies learn secrets and can sabotage. Sabasnoops remove");
    io.println("sabotage. Technicians are not used up.");
    return;
  }
  const item = rules.ITEMS[n - 1];
  if (!item) {
    io.println("Choose 1 to 8, or 0.");
    return;
  }
  const max = rules.maxBuy(r.country, item.key);
  if (max < 1) {
    io.println("You cannot afford any of those.");
    return;
  }
  const qty = await askAmount(io, `${item.label}: buy how many (max ${max})> `);
  if (qty === 0) return;
  const res = store.buyItem(userId, item.key, qty);
  io.println(res.ok ? `You buy ${qty}.` : res.reason);
}

async function pickTarget(io: GameIO, userId: number, prompt: string): Promise<number | null> {
  const targets = store.listTargets(userId);
  io.println();
  showSeats(io, targets, (s) => {
    const t = targets.find((x) => x.slot === s.slot);
    return t && t.blocked ? "   [out of reach]" : "";
  });
  const raw = (await io.readLine(`\r\n${prompt} (0 = none)> `)).trim();
  if (raw === "" || raw === "0") return null;
  const slot = /^\d{1,2}$/.test(raw) ? parseInt(raw, 10) : 0;
  const t = targets.find((x) => x.slot === slot);
  if (!t) {
    io.println("Choose a nation from the list.");
    return null;
  }
  return slot;
}

async function implementFlow(io: GameIO, userId: number, r: store.Ruler): Promise<void> {
  const c = r.country;
  showStatus(io, r);
  io.println();
  io.println(hd(`=== IMPLEMENT PHASE (${2 - r.implDone} action${2 - r.implDone === 1 ? "" : "s"} left) ===`));
  io.println("  (1) Use sabasnoops      (4) Convert missiles to interceptors");
  io.println("  (2) Assemble missiles   (5) Spy");
  io.println("  (3) Start reactors      (6) Help");
  const raw = (await io.readLine("Select (1-6, 0 = none)> ")).trim();
  if (raw === "0" || raw === "") {
    store.skipImplement(userId);
    return;
  }
  const report = (res: store.StepResult): void => {
    if (res.ok) for (const line of res.lines) io.println(line);
    else io.println(res.reason);
  };
  switch (raw) {
    case "1":
      report(store.implementClearTraps(userId));
      break;
    case "2": {
      const limit = rules.assembleLimit(c);
      if (limit < 1) {
        io.println("You need 1 each of plutonium, electronics, a delivery system and a technician.");
        break;
      }
      const n = await askAmount(io, `Assemble how many (max ${limit})> `);
      if (n === 0) break;
      report(store.implementAssemble(userId, n));
      break;
    }
    case "3": {
      if (c.reactors < 1) {
        io.println("You have no reactors.");
        break;
      }
      const mode = (await io.readLine("(N)ormal or (G)o for broke? ")).trim().toUpperCase();
      if (mode !== "N" && mode !== "G") break;
      report(store.implementReactors(userId, mode === "G" ? "broke" : "normal"));
      break;
    }
    case "4": {
      if (c.missiles < 1) {
        io.println("You have no missiles.");
        break;
      }
      const n = await askAmount(io, `Convert how many (max ${c.missiles})> `);
      if (n === 0) break;
      report(store.implementConvert(userId, n));
      break;
    }
    case "5": {
      if (c.spies < 1) {
        io.println("You have no spies!");
        break;
      }
      const slot = await pickTarget(io, userId, "Which nation gets scanned");
      if (slot === null) break;
      report(store.implementSpy(userId, slot));
      break;
    }
    case "6":
      io.println();
      io.println("Two actions a move. Assemble missiles, start reactors for plutonium, turn missiles");
      io.println("into interceptors, clear booby traps with sabasnoops, or spy (the more spies, the");
      io.println("more you learn - and the more can be caught).");
      break;
    default:
      io.println("Choose 1 to 6, or 0.");
  }
}

function showHostile(io: GameIO, res: store.HostileResult | { ok: false; reason: string }): void {
  if (res.ok) for (const line of res.lines) io.println(line);
  else io.println(res.reason);
}

async function virusFlow(io: GameIO, userId: number): Promise<void> {
  io.println();
  io.println("Time to share your good fortune: your virus can be given to another nation");
  io.println("(or you can keep it to yourself).");
  for (;;) {
    const slot = await pickTarget(io, userId, "Who gets the virus");
    if (slot === null) {
      showHostile(io, store.giveVirus(userId, 0));
      return;
    }
    const res = store.giveVirus(userId, slot);
    showHostile(io, res);
    if (res.ok) return;
  }
}

async function attackFlow(io: GameIO, userId: number, r: store.Ruler): Promise<void> {
  const c = r.country;
  showStatus(io, r);
  io.println();
  io.println(hd(`=== ${r.name.toUpperCase()}: NUKE 'EM TIL THEY GLOW ===`));
  io.println(`Kills: ${c.knockouts}   Missiles: ${c.missiles}   Spies: ${c.spies}   Propaganda budget: ${c.pbud}`);
  io.println("  (1) Nuke 'em   (2) Propaganda   (3) Sabotage   (4) Help");
  const raw = (await io.readLine("Select (1-4, 0 = end the move)> ")).trim();

  if (raw === "0" || raw === "") {
    const fin = store.finishMove(userId);
    if (!fin.ok) {
      io.println(fin.reason);
      return;
    }
    io.println();
    for (const line of fin.lines) io.println(line);
    if (fin.virusPending) await virusFlow(io, userId);
    io.println();
    io.println("Your move is over.");
    return;
  }
  if (raw === "1") {
    if (c.missiles < 1) {
      io.println("We have no missiles!");
      return;
    }
    const slot = await pickTarget(io, userId, "Who do we nuke");
    if (slot === null) return;
    const n = await askAmount(io, `You have ${c.missiles} missiles. Launch how many> `);
    if (n === 0) return;
    showHostile(io, store.launchMissiles(userId, slot, n));
  } else if (raw === "2") {
    if (c.pbud < 1) {
      io.println("You have no propaganda budget!");
      return;
    }
    const slot = await pickTarget(io, userId, "Propaganda for which nation");
    if (slot === null) return;
    const max = Math.min(rules.RULES.maxPropaganda, c.pbud);
    const n = await askAmount(io, `You have ${c.pbud} million. Spend how much (max ${max})> `);
    if (n === 0) return;
    showHostile(io, store.propaganda(userId, slot, n));
  } else if (raw === "3") {
    if (c.spies < 1) {
      io.println("You have no spies!");
      return;
    }
    const slot = await pickTarget(io, userId, "Sabotage whom");
    if (slot === null) return;
    const n = await askAmount(io, `You have ${c.spies} spies. Deploy how many> `);
    if (n === 0) return;
    showHostile(io, store.sabotage(userId, slot, n));
  } else if (raw === "4") {
    io.println();
    io.println("NUKE 'EM: each missile kills 2-11 million, unless the target has interceptors");
    io.println("(65% stop it) or booby traps (the missile blows up on YOU). PROPAGANDA: each million");
    io.println("you spend has a 57% chance to win a million people over. SABOTAGE: each spy has a");
    io.println("60% chance to booby-trap an enemy missile, else is caught. All of these count");
    io.println("against the target's daily limits.");
  } else {
    io.println("Choose 1 to 4, or 0.");
  }
}

/** Plays (or resumes) a move from wherever it stands. */
async function playMove(io: GameIO, userId: number): Promise<void> {
  for (let guard = 0; guard < 200; guard++) {
    const r = store.getRuler(userId);
    if (!r) return;
    if (r.phase === 0 && guard > 0) return; // the move is over
    if (r.phase === 0) {
      const start = store.startMove(userId);
      if (!start.ok) {
        io.println(start.reason);
        return;
      }
      io.println();
      io.println(`You have ${start.ruler.country.moves} move${start.ruler.country.moves === 1 ? "" : "s"} left after this one.`);
      for (const line of start.lines) io.println(line);
      continue;
    }
    if (r.phase === 1) await budgetFlow(io, userId, r);
    else if (r.phase === 2) await purchaseFlow(io, userId, r);
    else if (r.phase === 3) await implementFlow(io, userId, r);
    else await attackFlow(io, userId, r);
  }
}

// -------------------------------------------------------------------- the rest

function describe(l: store.LogLine): string {
  const who = `${l.attackerCountry} (${l.attackerHandle})`;
  switch (l.kind) {
    case "missiles":
      return paint(ROLE.bad, `${who} fired missiles at you: ${l.amount} million casualties.`);
    case "propaganda":
      return `${who} won ${l.amount} million of your people over.`;
    case "sabotage":
      return `${who} booby-trapped ${l.amount} of your missiles.`;
    case "virus":
      return `${who} gave you a virus.`;
    case "knockout":
      return paint(ROLE.bad, `${who} KNOCKED YOU OUT. You started again with a ${rules.RULES.knockoutShieldHours}-hour shield.`);
    case "spy":
      return `${who} spied on you (${l.amount} spies were caught).`;
    default:
      return `${who}: ${l.kind}.`;
  }
}

function showLog(io: GameIO, userId: number): void {
  const lines = store.recentLog(userId, 12);
  io.println();
  io.println(hd("=== What has been done to you ==="));
  if (lines.length === 0) io.println("Nothing, so far.");
  for (const l of lines) io.println(`  ${l.at.slice(0, 16)}  ${describe(l)}`);
}

function showNews(io: GameIO): void {
  io.println();
  io.println(hd(`=== The world news (campaign ${store.currentCampaign()}) ===`));
  const lines = store.recentNews(15);
  if (lines.length === 0) io.println("Nothing has happened yet.");
  for (const n of lines) io.println(`  ${n.at.slice(0, 10)}  ${n.text}`);
}

function showFame(io: GameIO): void {
  io.println();
  io.println(hd("=== Hall of Fame ==="));
  const champs = store.hallOfFame(15);
  if (champs.length === 0) io.println("Nobody has won a campaign yet.");
  for (const c of champs) io.println(`  Campaign ${c.campaign}: ${c.country} (${c.handle})   ${c.at.slice(0, 10)}`);
}

export async function run(io: GameIO): Promise<void> {
  const user = findUserByHandle(io.playerName);
  if (!user) {
    io.println("Sorry - your account could not be found.");
    return;
  }
  const userId = user.id;

  io.println();
  io.println(hd("          ***  N U K E M !   -   nuke 'em til they glow  ***"));

  let ruler = store.getRuler(userId);
  if (!ruler) {
    io.println();
    io.println("You do not rule a nation yet.");
    ruler = await seizeFlow(io, userId);
    if (!ruler) return;
  }

  const unseen = store.takeUnseenLog(userId);
  if (unseen.length > 0) {
    io.println();
    io.println(paint(ROLE.warn, "*** WHILE YOU WERE AWAY ***"));
    for (const l of unseen) io.println(`  ${describe(l)}`);
  }
  if (ruler.virusPending) await virusFlow(io, userId);

  for (;;) {
    ruler = store.getRuler(userId);
    if (!ruler) {
      io.println();
      io.println("You no longer rule a nation (it was taken after a long absence).");
      ruler = await seizeFlow(io, userId);
      if (!ruler) return;
    }
    if (ruler.phase !== 0) {
      io.println();
      io.println("You are in the middle of a move.");
      await playMove(io, userId);
      continue;
    }
    showStatus(io, ruler);
    io.println();
    io.println("  (C) Continue: a new move   (N) News   (L) Nations   (A) Attacks on you   (H) Hall of Fame   (?) Help");
    const cmd = (await io.readLine("Command (Enter to leave)> ")).trim().toUpperCase().charAt(0);
    if (cmd === "") return;
    if (cmd === "C") {
      if (ruler.country.moves < 1) io.println("You are out of moves for today. Come back tomorrow!");
      else await playMove(io, userId);
    } else if (cmd === "N") showNews(io);
    else if (cmd === "L") showSeats(io, store.listSeats());
    else if (cmd === "A") showLog(io, userId);
    else if (cmd === "H") showFame(io);
    else if (cmd === "?") showHelp(io);
    else io.println("Unknown command. Type ? for help.");
  }
}
