// All American Wrestling - the terminal interface (design doc
// WRESTLING_DESIGN.md section 8). The only file that talks to the player
// through GameIO; the rules are in src/wrestling/ (engine.ts: the moves and the
// bout, store.ts: the records and the PvP safeguards).
//
// Ported from GAMES_128_11.bas (lines 50000-58140). Credit-free. See the
// design document for what was changed from the original (the PvP safeguards,
// the one-wrestler-per-member list of opponents, the bugs fixed).

import { GameIO } from "./engine";
import { gauge, paint, ROLE } from "../screen";
import { findUserByHandle } from "../db";
import * as engine from "../wrestling/engine";
import * as store from "../wrestling/store";
import { BAD_WORD_MESSAGE, containsBadWord } from "../wordFilter";

export const NAME = "All American Wrestling";
export const DESCRIPTION = "Create a wrestler and fight other members' wrestlers (the computer plays them).";

function showAbilities(io: GameIO, a: engine.Abilities): void {
  io.println(`  Strength     : ${a.strength}`);
  io.println(`  Agility      : ${a.agility}`);
  io.println(`  Skill        : ${a.skill}`);
  io.println(`  Execution    : ${a.execution}`);
  io.println(`  Flexibility  : ${a.flexibility}`);
  io.println(`  Endurance    : ${a.endurance}%`);
  io.println(`  Height       : ${a.height} inches`);
  io.println(`  Weight       : ${a.weight} pounds`);
}

function showWrestler(io: GameIO, w: store.Wrestler, mine: boolean): void {
  io.println();
  io.println(`${paint(ROLE.heading, w.name)}   (managed by ${w.handle})${w.champion ? "   " + paint(ROLE.good, "** AAWF CHAMPION **") : ""}`);
  showAbilities(io, w);
  io.println(`  Division     : ${w.division}`);
  io.println(`  Record       : ${w.wins} won, ${w.losses} lost`);
  if (mine) io.println(`  Finishing move: ${engine.FINISHERS[w.finisher - 1]}`);
}

function showHelp(io: GameIO): void {
  io.println();
  io.println("ALL AMERICAN WRESTLING");
  io.println();
  io.println("Each member has one wrestler. You fight another member's wrestler,");
  io.println("which the computer plays from its saved abilities, so nobody has to");
  io.println("be online together. You choose every move of your own.");
  io.println();
  io.println("Win and your record improves. When your wins minus losses reach");
  io.println("10 times your division you move up a division and gain +1 to every");
  io.println("ability and +5% endurance. Reach net +110 in division 11 and you are");
  io.println("an AAWF champion.");
  io.println();
  io.println("To keep it fair:");
  io.println(`  - you may fight wrestlers within ${store.RULES.divisionRange} divisions of yours;`);
  io.println("  - once a day per opponent;");
  io.println(`  - you may start ${store.RULES.startsPerDay} bouts a day, and a wrestler can be`);
  io.println(`    challenged ${store.RULES.challengesPerDay} times a day;`);
  io.println("  - a wrestler that loses while DEFENDING records no loss;");
  io.println("  - leaving a bout unfinished counts as a loss.");
}

// ---------------------------------------------------------------- creating

async function createFlow(io: GameIO, userId: number): Promise<boolean> {
  io.println();
  io.println("CREATE A WRESTLER!!!");
  let name = "";
  for (;;) {
    const raw = await io.readLine("Enter your wrestler's name (Enter to cancel) -=> ");
    if (raw.trim() === "") return false;
    name = engine.normalizeName(raw);
    if (!engine.validWrestlerName(name)) {
      io.println("A name is 3-24 characters: letters, digits, spaces and . ' - ! only.");
      continue;
    }
    if (containsBadWord(name)) {
      io.println(BAD_WORD_MESSAGE);
      continue;
    }
    io.println(`Wrestler's name: ${name}`);
    if (await io.readYesNo("Correct (Y/N)? ")) break;
  }

  let abilities = engine.rollAbilities(Math.random);
  for (let roll = 1; ; roll++) {
    io.println();
    io.println(`RANDOMIZING ABILITIES... (roll ${roll} of 10)`);
    showAbilities(io, abilities);
    if (roll >= 10) {
      io.println("That was your tenth roll: you must keep it.");
      break;
    }
    if (!(await io.readYesNo("Do you wish to reroll (Y/N)? "))) break;
    abilities = engine.rollAbilities(Math.random);
  }

  io.println();
  io.println("Choose your finishing move:");
  engine.FINISHERS.forEach((f, i) => io.println(`  (${i + 1}) ${f}`));
  const finisher = await io.readChoice("Choose -=> ", 1, engine.FINISHERS.length);
  if (finisher === null) return false;

  const r = store.createWrestler(userId, name, abilities, finisher);
  io.println(r.ok ? `${name} is ready for the ring!` : r.reason);
  return r.ok;
}

// ------------------------------------------------------------------ fighting

/** Plays the bout to its end. Returns true if the challenger won. */
async function playBout(io: GameIO, me: store.Wrestler, foe: store.Wrestler): Promise<boolean> {
  const bout = new engine.Bout(store.toFighter(me), store.toFighter(foe), me.finisher, Math.random);
  let expert = false;

  io.println();
  for (const line of bout.intro()) io.println(line);

  for (;;) {
    if (bout.atMainMenu) {
      io.println();
      io.println(`${me.name}'S CONDITION: ${bout.myCondition}%  ${gauge(bout.myCondition, 100, 10)}`);
      io.println(`${foe.name}'S CONDITION: ${bout.foeCondition}%  ${gauge(bout.foeCondition, 100, 10)}`);
    }
    const menu = bout.menu();
    if (!expert) {
      io.println();
      io.println(menu.title);
      for (const o of menu.options) io.println(`  (${o.key}) ${o.label}`);
    }
    const raw = (await io.readLine("Your move? (X = expert mode, Q = forfeit) -=> ")).trim().toUpperCase();
    if (raw === "X") {
      expert = !expert;
      io.println(`Expert mode ${expert ? "on" : "off"}.`);
      continue;
    }
    if (raw === "Q") {
      if (await io.readYesNo("Forfeit the bout (Y/N)? ")) return false;
      continue;
    }
    const r = bout.choose(raw);
    io.println();
    for (const line of r.lines) io.println(line);
    if (r.done) return r.done === "me";
  }
}

async function fightFlow(io: GameIO, userId: number): Promise<void> {
  const me = store.getWrestler(userId);
  if (!me) return;
  if (me.fightsToday >= store.RULES.startsPerDay) {
    io.println(`MAX FIGHTS TODAY! (${store.RULES.startsPerDay})`);
    return;
  }
  const opponents = store.eligibleOpponents(userId);
  if (opponents.length === 0) {
    io.println();
    io.println(`There is nobody you can challenge right now: opponents must be within ${store.RULES.divisionRange}`);
    io.println("divisions of yours, not already fought today, and not challenged too often today.");
    return;
  }

  io.println();
  io.println(paint(ROLE.heading, "=== Opponents you may challenge ==="));
  opponents.forEach((o, i) => {
    io.println(
      `${String(i + 1).padStart(2)}. ${o.name.padEnd(24)} ${o.handle.padEnd(14)} Div ${String(o.division).padStart(2)}   ${o.wins}-${o.losses}`
    );
  });
  const choice = await io.readChoice("Challenge which wrestler (Enter to cancel)? ", 1, opponents.length);
  if (choice === null) return;
  const target = opponents[choice - 1];
  showWrestler(io, target, false);
  if (!(await io.readYesNo(`\r\nStep into the ring with ${target.name} (Y/N)? `))) return;

  const start = store.startBout(userId, target.userId);
  if (!start.ok) {
    io.println(start.reason);
    return;
  }
  io.println();
  io.println("ANNOUNCING TODAY'S MATCH...");
  io.println(`${start.attacker.name}  VERSUS  ${start.defender.name}!`);

  const won = await playBout(io, start.attacker, start.defender);

  const done = store.finishBout(start.boutId, userId, won);
  if (!done.ok) {
    io.println(done.reason);
    return;
  }
  const r = done.result;
  io.println();
  io.println(won ? paint(ROLE.good, `${r.attacker.name} IS THE WINNER!`) : paint(ROLE.bad, `${r.defender.name} IS THE WINNER!`));
  for (const d of r.attackerPromotions) {
    io.println();
    io.println(paint(ROLE.good, "CONGRATULATIONS! +1 to ALL your abilities and +5% endurance."));
    io.println(paint(ROLE.good, `You advance to DIVISION ${d}!`));
  }
  if (r.attackerChampion) {
    io.println();
    io.println(paint(ROLE.good, "*** YOU ARE AN AAWF CHAMPION! ***"));
  }
  io.println();
  io.println(`Your record: ${r.attacker.wins} won, ${r.attacker.losses} lost.`);
  const left = Math.max(0, store.RULES.startsPerDay - r.attacker.fightsToday);
  io.println(`You have ${left} fight${left === 1 ? "" : "s"} left for today.`);
}

// ----------------------------------------------------------------- the rest

async function listFlow(io: GameIO, userId: number): Promise<void> {
  const all = store.listWrestlers(20);
  io.println();
  io.println(paint(ROLE.heading, "=== The wrestlers ==="));
  if (all.length === 0) io.println("There are no wrestlers yet.");
  all.forEach((w, i) => {
    io.println(
      `${String(i + 1).padStart(2)}. ${w.name.padEnd(24)} ${w.handle.padEnd(14)} Div ${String(w.division).padStart(2)}   ${w.wins}-${w.losses}${
        w.champion ? "  *" : ""
      }`
    );
  });
  if (all.length === 0) return;
  const choice = await io.readChoice("View which wrestler's abilities (Enter to go back)? ", 1, all.length);
  if (choice === null) return;
  showWrestler(io, all[choice - 1], all[choice - 1].userId === userId);
}

function newsFlow(io: GameIO): void {
  io.println();
  io.println(paint(ROLE.heading, "=== Wrestling news ==="));
  const lines = store.recentNews(15);
  if (lines.length === 0) io.println("Nothing has happened yet.");
  for (const n of lines) io.println(`  ${n.at.slice(0, 10)}  ${n.text}`);
}

function fameFlow(io: GameIO): void {
  io.println();
  io.println(paint(ROLE.heading, "=== AAWF Hall of Fame ==="));
  const champs = store.hallOfFame(20);
  if (champs.length === 0) io.println("There are no champions yet.");
  for (const c of champs) io.println(`  ${c.at.slice(0, 10)}  ${c.name}  (managed by ${c.handle})`);
}

export async function run(io: GameIO): Promise<void> {
  const user = findUserByHandle(io.playerName);
  if (!user) {
    io.println("Sorry - your account could not be found.");
    return;
  }
  const userId = user.id;

  io.println();
  io.println(paint(ROLE.heading, "        ***  A L L   A M E R I C A N   W R E S T L I N G  ***"));
  const abandoned = store.settleAbandoned(userId);
  if (abandoned > 0) {
    io.println();
    io.println(`You left ${abandoned} bout${abandoned === 1 ? "" : "s"} unfinished last time; that counts as a loss.`);
  }

  for (;;) {
    const me = store.getWrestler(userId);
    io.println();
    if (!me) {
      io.println("You have no wrestler yet.");
      io.println("  (C) Create your wrestler   (W) The wrestlers   (N) News   (H) Hall of Fame   (?) Help");
    } else {
      io.println(`${me.name}   Division ${me.division}   ${me.wins}-${me.losses}`);
      io.println("  (F) Fight   (M) My wrestler   (W) The wrestlers   (N) News   (H) Hall of Fame   (?) Help");
    }
    const cmd = (await io.readLine("Command (Enter to leave)> ")).trim().toUpperCase().charAt(0);
    if (cmd === "") return;
    if (cmd === "?") showHelp(io);
    else if (cmd === "W") await listFlow(io, userId);
    else if (cmd === "N") newsFlow(io);
    else if (cmd === "H") fameFlow(io);
    else if (cmd === "C" && !me) await createFlow(io, userId);
    else if (cmd === "F" && me) await fightFlow(io, userId);
    else if (cmd === "M" && me) showWrestler(io, me, true);
    else io.println("Unknown command. Type ? for help.");
  }
}
