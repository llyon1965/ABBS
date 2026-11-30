// Emberhold - the terminal interface. The only file that talks to the player through GameIO; all rules live in
// src/ember/ (data.ts, rules.ts, events.ts) and all database work in src/ember/store.ts. An ORIGINAL fantasy
// game in the spirit of the classic BBS door games - it shares no code, text, map or numbers with any of them.
//
// Stage 2: the hero, the town square, the Thornwood (fights and events), the Smithy, the Armourer, the Healer
// and the Bank. (Masters, the Lantern Inn and player fights come in later stages.)

import { GameIO } from "./engine";
import { gauge, paint, ROLE } from "../screen";
import { findUserByHandle, getDb } from "../db";
import { ARMOURS, CALLINGS, Calling, GAME_NAME, MASTERS, MAX_LEVEL, WEAPONS, XP_TO_CHALLENGE } from "../ember/data";
import {
  ARMOUR_DEF, ARMOUR_PRICE, Action, Hero, WEAPON_ATK, WEAPON_PRICE, heroAttack, heroDefence, heroMaxHp, healCost, isDead,
} from "../ember/rules";
import { createStore, EmberStore } from "../ember/store";
import { isOnline } from "../sessions";
import { BUILT_IN_EVENTS, EmberBuilding } from "../ember/events";
import { LoadedModules, loadModuleDir, MODULE_DIR } from "../ember/modules";
import { PVP_MAX_LEVEL_GAP, PVP_PROTECT_BELOW } from "../ember/data";

export const NAME = GAME_NAME;
export const DESCRIPTION = "A fantasy world shared with other callers: hunt the Thornwood, grow strong, slay the Cinder Wyrm.";

const hd = (s: string): string => paint(ROLE.heading, s);
const good = (s: string): string => paint(ROLE.good, s);
const bad = (s: string): string => paint(ROLE.bad, s);
const warn = (s: string): string => paint(ROLE.warn, s);
const dim = (s: string): string => paint(ROLE.dim, s);
const key = (s: string): string => paint(ROLE.key, s);
const num = (x: number): string => x.toLocaleString("en-US");
const rng = (): number => Math.random();

/** The sysop's modules (data/ember-modules/*.json), checked once when the game is first used. Restart the server to reload. */
let loadedModules: LoadedModules | null = null;
function modules(): LoadedModules {
  if (!loadedModules) {
    loadedModules = loadModuleDir(MODULE_DIR);
    for (const m of loadedModules.accepted) console.log(`[emberhold] module ${m.module} loaded (${m.events} events, ${m.buildings} buildings) from ${m.file}`);
    for (const r of loadedModules.rejected) console.warn(`[emberhold] module file ${r.file} REFUSED: ${r.reason}`);
  }
  return loadedModules;
}
const suitsBuilding = (b: EmberBuilding, h: Hero): boolean => h.level >= b.minLevel && h.level <= b.maxLevel && (!b.calling || b.calling === h.calling);

let theStore: EmberStore | null = null;
const store = (): EmberStore => (theStore ??= createStore(getDb()));

/** "2 hours 14 minutes" */
function span(ms: number): string {
  const mins = Math.max(1, Math.ceil(ms / 60000));
  const h = Math.floor(mins / 60), m = mins % 60;
  return [h ? `${h} hour${h === 1 ? "" : "s"}` : "", m ? `${m} minute${m === 1 ? "" : "s"}` : ""].filter(Boolean).join(" ");
}

function showStatus(io: GameIO, h: Hero, now = Date.now()): void {
  const max = heroMaxHp(h.level, h.slays);
  const next = h.level >= MAX_LEVEL ? "the Wyrm" : "the master";
  io.println();
  io.println(hd(`=== ${io.playerName} the ${CALLINGS[h.calling].name} - level ${h.level} ===`));
  io.println(`Hit points: ${gauge(h.hp, max)} ${h.hp}/${max}${isDead(h, now) ? "  " + bad("(dead)") : ""}`);
  io.println(`Experience: ${num(h.xp)} (you may challenge ${next} at ${num(XP_TO_CHALLENGE[h.level - 1])})`);
  io.println(`Gold: ${key(num(h.gold))} carried, ${key(num(h.bank))} in the bank`);
  io.println(`Weapon: ${WEAPONS[h.weapon]}   Armour: ${ARMOURS[h.armour]}   ${dim(`(attack ${heroAttack(h)}, defence ${heroDefence(h)})`)}`);
  if (h.xp >= XP_TO_CHALLENGE[h.level - 1]) io.println(good(`You are ready to challenge ${MASTERS[h.level - 1]} in the Training Hall!`));
  io.println(`Woodland fights left today: ${h.fightsLeft}${h.slays ? `   Wyrm slain: ${h.slays}` : ""}`);
}

function showTown(io: GameIO, h: Hero): void {
  showStatus(io, h);
  io.println();
  io.println(hd("The Town Square"));
  // Fixed 27-column cells (colour codes take no width, so pad by the plain text's length).
  const cell = (k: string, label: string): string => `${key(k)}  ${label}` + " ".repeat(Math.max(1, 27 - 3 - label.length));
  io.println("  " + cell("T", "The Thornwood (hunt)") + cell("S", "The Smithy (weapons)") + `${key("A")}  The Armourer`);
  io.println("  " + cell("H", "The Healer") + cell("B", "The Bank") + `${key("L")}  The Training Hall`);
  io.println("  " + cell("I", "The Lantern Inn") + `${key("Y")}  Your status`);
  const extra = modules().buildings.filter((b) => suitsBuilding(b, h));
  for (let i = 0; i < extra.length; i += 3) {
    io.println("  " + extra.slice(i, i + 3).map((b, j, a) => (j < a.length - 1 ? cell(b.key, b.name) : `${key(b.key)}  ${b.name}`)).join(""));
  }
  io.println(`  ${key("Q")}  Leave Emberhold`);
}

async function building(io: GameIO, userId: number, b: EmberBuilding): Promise<void> {
  io.println();
  io.println(hd(`=== ${b.name} ===`));
  io.println(b.text);
  b.choices.forEach((c, i) => io.println(`  ${key(String(i + 1))}  ${c.label}`));
  const n = await io.readChoice("Which (Enter to leave)> ", 1, b.choices.length);
  if (n === null) return;
  const r = store().visitBuilding(userId, b, n - 1);
  if (!r.ok) { io.println(r.reason); return; }
  io.println();
  for (const line of r.lines) io.println(line);
}

async function createHero(io: GameIO, userId: number): Promise<Hero | null> {
  io.println();
  io.println(hd(`        ***  ${GAME_NAME.toUpperCase().split("").join(" ")}  ***`));
  io.println();
  io.println("A hundred villages lie scattered under the shadow of the Cinder Wyrm.");
  io.println("You arrive in Emberhold with fifty gold and a stout heart. Hunt in the");
  io.println("Thornwood, train, buy better gear - and one day face the Wyrm itself.");
  io.println();
  io.println("Choose your calling (it cannot be changed):");
  const order: Calling[] = ["blade", "shadow", "sage"];
  order.forEach((c, i) => io.println(`  ${key(String(i + 1))}  ${CALLINGS[c].name} - ${CALLINGS[c].move}: ${CALLINGS[c].text}`));
  const pick = await io.readChoice("Calling (Enter to leave)> ", 1, 3);
  if (pick === null) return null;
  const res = store().createHero(userId, order[pick - 1]);
  if (!res.ok) { io.println(res.reason); return null; }
  io.println(good(`Welcome, ${io.playerName} the ${CALLINGS[order[pick - 1]].name}!`));
  return res.hero;
}

/** One fight, round by round, until it ends. Returns false if the hero died. */
async function fightFlow(io: GameIO, userId: number): Promise<void> {
  for (;;) {
    const f = store().currentFight(userId);
    const h = store().getHero(userId);
    if (!f || !h) return;
    const move = CALLINGS[h.calling].move;
    io.println();
    io.println(`${hd(f.master ? f.foe.name : `The ${f.foe.name}`)}  ${gauge(f.foeHp, f.foe.hp)} ${f.foeHp}/${f.foe.hp}`);
    io.println(`You  ${gauge(f.heroHp, heroMaxHp(h.level, h.slays))} ${f.heroHp}/${heroMaxHp(h.level, h.slays)}`);
    const raw = (await io.readLine(`${key("A")}ttack  ${key("S")} ${move}${f.specialUsed ? dim(" (used)") : ""}${f.master ? "" : `  ${key("R")}un`}> `)).trim().toUpperCase();
    const action: Action | null = raw === "A" || raw === "" ? "attack" : raw === "S" ? "special" : raw === "R" ? "run" : null;
    if (!action) { io.println("A, S or R."); continue; }
    if (action === "special" && f.specialUsed) { io.println("You have already used that in this fight."); continue; }
    const r = store().fightRound(userId, action, rng);
    if (!r.ok) { io.println(r.reason); return; }
    for (const line of r.lines) io.println(line);
    if (r.over === "won" && r.slain) {
      io.println();
      io.println(good(`*** You have slain ${r.fight.foe.name}! It took you ${r.slain.days} day${r.slain.days === 1 ? "" : "s"}. ***`));
      io.println(`The land is free, and legends are told of you. Wyrm slain: ${r.slain.slays}.`);
      io.println("But the fires rekindle, and a new hero must rise: you begin again at level 1, your gear and carried gold gone.");
      io.println(`The bank still holds your gold, and each slaying leaves you permanently stronger${r.slain.slays >= 10 ? " (you have reached the greatest bonus)" : ""}.`);
      return;
    }
    if (r.over === "won" && r.leveledTo !== null) {
      io.println(good(`You have defeated ${r.fight.foe.name}! You are now level ${r.leveledTo}, fully healed, and stronger.`));
      return;
    }
    if (r.over === "lost" && r.fight.master) {
      io.println(warn(`${r.fight.foe.name} beats you but spares your life. You are left with 1 hit point. Heal, train, and come back.`));
      return;
    }
    if (r.over === "won") {
      io.println(good(`You win! +${num(r.xp)} experience, +${num(r.gold)} gold.`));
      return;
    }
    if (r.over === "fled") return;
    if (r.over === "lost") {
      const after = store().getHero(userId);
      io.println(bad("You have been slain! The gold you carried is lost, and so is a tenth of your experience."));
      if (after?.deadUntil) io.println(`You will be revived in ${span(after.deadUntil - Date.now())}. Until then you can still use the bank and the shops.`);
      return;
    }
  }
}

async function thornwood(io: GameIO, userId: number): Promise<void> {
  if (store().currentFight(userId)) {
    io.println("The creature that was fighting you has not gone away!");
    await fightFlow(io, userId);
    return;
  }
  const r = store().thornwood(userId, rng, Date.now(), [...BUILT_IN_EVENTS, ...modules().events]);
  if (!r.ok) { io.println(r.reason); return; }
  io.println();
  if (r.kind === "event") {
    for (const line of r.lines) io.println(line);
    return;
  }
  io.println(`You push into the Thornwood... a ${warn(r.foe.name)} bars your way!`);
  await fightFlow(io, userId);
}

async function trainingHall(io: GameIO, userId: number): Promise<void> {
  const h = store().getHero(userId);
  if (!h) return;
  io.println();
  io.println(hd("=== The Training Hall ==="));
  const master = MASTERS[h.level - 1];
  const wyrm = h.level >= MAX_LEVEL;
  if (wyrm) io.println("There is nothing more the masters can teach you. Only the Cinder Wyrm remains.");
  const need = XP_TO_CHALLENGE[h.level - 1];
  if (h.xp < need) {
    io.println(wyrm ? `You are not yet strong enough to seek ${master}.` : `${master} watches you train, and shakes their head. "Not yet. Come back with more experience."`);
    io.println(`You need ${num(need - h.xp)} more experience (${num(h.xp)} of ${num(need)}).`);
    return;
  }
  if (wyrm) {
    io.println(`${master} waits in its cinder-lit lair. Win, and you are a legend - but you begin again at level 1.`);
    io.println("Losing will not kill you, but you will be left hurt. Heal fully first!");
  } else io.println(`${master} stands ready. "You have earned a challenge." Losing will not kill you, but you will be left hurt.`);
  if (!(await io.readYesNo(wyrm ? "Enter the lair? (Y/N): " : "Challenge now? (Y/N): "))) return;
  const r = store().challenge(userId);
  if (!r.ok) { io.println(r.reason); return; }
  await fightFlow(io, userId);
}

const stamp = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** The Lantern Inn: the news, the roll of heroes, and ambushing sleepers. */
async function inn(io: GameIO, userId: number): Promise<void> {
  for (;;) {
    const h = store().getHero(userId);
    if (!h) return;
    io.println();
    io.println(hd("=== The Lantern Inn ==="));
    io.println(`  ${key("N")}  Listen to the news      ${key("H")}  The roll of heroes`);
    io.println(`  ${key("A")}  Ambush a sleeping hero (${h.pvpLeft} left today)      ${key("W")}  The Wyrm-slayers`);
    io.println(`  ${key("L")}  Leave`);
    const c = (await io.readLine("Inn> ")).trim().toUpperCase().charAt(0);
    if (c === "L" || c === "") return;
    if (c === "W") {
      io.println();
      const list = store().slayers(15);
      if (list.length === 0) io.println("No hero has yet slain the Cinder Wyrm.");
      else {
        io.println(hd("The Wyrm-slayers (quickest first)"));
        list.forEach((x, i) => io.println(`${String(i + 1).padStart(3)}  ${x.handle.padEnd(16)} ${String(x.days).padStart(3)} day${x.days === 1 ? " " : "s"}  ${dim(`slaying no. ${x.slayNo}, ${stamp(x.at)}`)}`));
      }
    } else if (c === "N") {
      io.println();
      const news = store().recentNews(12);
      if (news.length === 0) io.println("Nothing much has happened lately.");
      for (const n of news) io.println(`${dim(stamp(n.at))}  ${n.text}`);
    } else if (c === "H" || c === "A") {
      const all = store().heroList(40);
      const state = (x: { handle: string; dead: boolean; userId: number }) =>
        x.userId === userId ? "you" : x.dead ? "dead" : isOnline(x.handle) ? "awake" : "asleep";
      const shown = c === "H" ? all : all.filter((x) => x.userId !== userId && !x.dead && !isOnline(x.handle) && x.level >= PVP_PROTECT_BELOW && Math.abs(x.level - h.level) <= PVP_MAX_LEVEL_GAP);
      io.println();
      if (shown.length === 0) {
        io.println(c === "H" ? "No heroes yet." : "There is nobody you can ambush: heroes must be asleep, alive, level 3 or more and within 2 levels of you.");
        continue;
      }
      shown.forEach((x, i) => {
        const line = `${String(i + 1).padStart(3)}  ${x.handle.padEnd(16)} level ${String(x.level).padStart(2)}  ${CALLINGS[x.calling].name.padEnd(7)} ${state(x)}${x.slays ? `  (Wyrm slain: ${x.slays})` : ""}`;
        io.println(state(x) === "asleep" ? line : dim(line));
      });
      if (c === "H") continue;
      if (h.pvpLeft <= 0) { io.println("You have no ambushes left today."); continue; }
      const n = await io.readChoice("Ambush which number (Enter to cancel)> ", 1, shown.length);
      if (n === null) continue;
      const target = shown[n - 1];
      if (!(await io.readYesNo(`Creep up on ${target.handle} in the dark? You may be killed. (Y/N): `))) continue;
      const r = store().attack(userId, target.userId, isOnline(target.handle), rng);
      if (!r.ok) { io.println(r.reason); continue; }
      if (r.winner === "attacker") {
        io.println(good(`You overpower ${r.defenderHandle}! +${num(r.xp)} experience${r.gold > 0 ? `, and you take ${num(r.gold)} gold` : ""}.`));
      } else {
        io.println(bad(`${r.defenderHandle} wakes and beats you down! You are slain, and the gold you carried is lost.`));
        const after = store().getHero(userId);
        if (after?.deadUntil) io.println(`You will be revived in ${span(after.deadUntil - Date.now())}.`);
      }
    } else io.println("N, H, A, W or L.");
  }
}

async function shop(io: GameIO, userId: number, what: "weapon" | "armour"): Promise<void> {
  const weapon = what === "weapon";
  const names = weapon ? WEAPONS : ARMOURS;
  const price = weapon ? WEAPON_PRICE : ARMOUR_PRICE;
  const power = weapon ? WEAPON_ATK : ARMOUR_DEF;
  for (;;) {
    const h = store().getHero(userId);
    if (!h) return;
    const cur = weapon ? h.weapon : h.armour;
    io.println();
    io.println(hd(weapon ? "=== The Smithy ===" : "=== The Armourer ==="));
    io.println(`You have: ${names[cur]}. Gold carried: ${key(num(h.gold))}. Half the price of what you wear is allowed back.`);
    for (let t = 1; t <= MAX_LEVEL; t++) {
      const cost = price[t] - Math.floor(price[cur] / 2);
      const line = `${String(t).padStart(3)}  ${names[t].padEnd(18)} ${weapon ? "attack" : "defence"} +${String(power[t]).padEnd(3)} ${num(cost).padStart(9)} gold`;
      io.println(t <= cur ? dim(line + (t === cur ? "  (yours)" : "")) : cost <= h.gold ? line : dim(line));
    }
    const n = await io.readChoice("Buy which number (Enter to leave)> ", 1, MAX_LEVEL);
    if (n === null) return;
    const r = store().buy(userId, what, n);
    io.println(r.ok ? good(`You buy the ${names[n]} for ${num(r.paid)} gold.`) : r.reason);
  }
}

async function healer(io: GameIO, userId: number): Promise<void> {
  const h = store().getHero(userId);
  if (!h) return;
  const max = heroMaxHp(h.level, h.slays);
  io.println();
  io.println(hd("=== The Healer ==="));
  if (isDead(h, Date.now())) { io.println("The healer shakes her head. \"I cannot help the dead.\""); return; }
  const missing = max - h.hp;
  if (missing <= 0) { io.println("\"You look perfectly well,\" says the healer."); return; }
  io.println(`You are missing ${missing} hit points. Healing costs ${healCost(h.level, 1)}-${healCost(h.level, missing)} gold (${num(healCost(h.level, missing))} for all).`);
  io.println(`Gold carried: ${key(num(h.gold))}`);
  const raw = (await io.readLine("How many points? (Enter = as many as you can afford, 0 to leave)> ")).trim();
  if (raw === "0") return;
  let points = missing;
  if (raw !== "") {
    if (!/^\d{1,5}$/.test(raw)) { io.println("Please enter a number."); return; }
    points = parseInt(raw, 10);
  }
  const r = store().heal(userId, points);
  io.println(r.ok ? good(`You are healed by ${r.healed} for ${num(r.paid)} gold.`) : r.reason);
}

async function bank(io: GameIO, userId: number): Promise<void> {
  for (;;) {
    const h = store().getHero(userId);
    if (!h) return;
    io.println();
    io.println(hd("=== The Bank ==="));
    io.println(`Carried: ${key(num(h.gold))} gold.  In the bank: ${key(num(h.bank))} gold. ${dim("(Banked gold cannot be stolen or lost when you die.)")}`);
    const c = (await io.readLine(`${key("D")}eposit  ${key("W")}ithdraw  ${key("L")}eave> `)).trim().toUpperCase();
    if (c === "L" || c === "") return;
    if (c !== "D" && c !== "W") { io.println("D, W or L."); continue; }
    const have = c === "D" ? h.gold : h.bank;
    const raw = (await io.readLine(`How much? (A = all ${num(have)}, Enter to cancel)> `)).trim().toUpperCase();
    if (raw === "") continue;
    const amount = raw === "A" ? have : /^\d{1,11}$/.test(raw) ? parseInt(raw, 10) : 0;
    const r = store().bank(userId, c === "D" ? "deposit" : "withdraw", amount);
    io.println(r.ok ? good(c === "D" ? `Deposited ${num(amount)} gold.` : `Withdrew ${num(amount)} gold.`) : r.reason);
  }
}

export async function run(io: GameIO): Promise<void> {
  const user = findUserByHandle(io.playerName);
  if (!user) { io.println("Sorry - your account could not be found."); return; }
  const userId = user.id;
  let hero = store().getHero(userId);
  if (!hero) {
    hero = await createHero(io, userId);
    if (!hero) return;
  } else {
    for (const n of store().takeNotices(userId)) io.println(warn(`While you were away: ${n}`));
    io.println();
    io.println(hd(`        ***  ${GAME_NAME.toUpperCase().split("").join(" ")}  ***`));
    if (store().currentFight(userId)) {
      io.println();
      io.println("You come back to find the creature still waiting for you!");
      await fightFlow(io, userId);
    }
  }
  for (;;) {
    hero = store().getHero(userId);
    if (!hero) return;
    if (isDead(hero, Date.now())) io.println(bad(`\r\nYou are dead. You will be revived in ${span((hero.deadUntil as number) - Date.now())}.`));
    showTown(io, hero);
    const cmd = (await io.readLine("\r\nEmberhold> ")).trim().toUpperCase().charAt(0);
    if (cmd === "Q") { io.println("You leave Emberhold. The Wyrm waits."); return; }
    if (cmd === "T") await thornwood(io, userId);
    else if (cmd === "S") await shop(io, userId, "weapon");
    else if (cmd === "A") await shop(io, userId, "armour");
    else if (cmd === "H") await healer(io, userId);
    else if (cmd === "B") await bank(io, userId);
    else if (cmd === "L") await trainingHall(io, userId);
    else if (cmd === "I") await inn(io, userId);
    else if (cmd === "Y" || cmd === "") continue;
    else {
      const b = modules().buildings.find((x) => x.key === cmd && suitsBuilding(x, hero as Hero));
      if (b) await building(io, userId, b);
      else io.println("Unknown command.");
    }
  }
}
