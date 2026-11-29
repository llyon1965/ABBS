// Quadrant Conflict - the terminal interface (design doc section 9). The only
// file that talks to the player through GameIO; all rules live in
// src/quadrant/ (market.ts, universe.ts, combat.ts, store.ts). An ORIGINAL
// game in the spirit of the classic BBS space-trading doors - it shares no
// code, text, map or numbers with any of them.
//
// Stage 1: the four-quadrant galaxy, trading, turns, charts and course
// plotting, the net-worth rankings.
// Stage 2: Space Pirates, weapons, shields, armour, repairs and the shipyard.

import { GameIO } from "./engine";
import { gauge, paint, ROLE } from "../screen";
import { findUserByHandle } from "../db";
import * as combat from "../quadrant/combat";
import { COMMODITIES, QC, STARBASE_PATTERN } from "../quadrant/config";
import * as market from "../quadrant/market";
import * as store from "../quadrant/store";
import * as planetStore from "../quadrant/planetStore";
import * as planetRules from "../quadrant/planets";
import * as eventRules from "../quadrant/events";
import { quadrantOf, TOTAL_SECTORS } from "../quadrant/universe";

export const NAME = "Quadrant Conflict";
export const DESCRIPTION = "Trade between the stars, fight off pirates and build a fortune.";

const num = (x: number): string => x.toLocaleString("en-US");
const quadName = (sectorId: number): string => QC.quadrantNames[quadrantOf(sectorId)];
const pirateName = (level: number): string => QC.pirates.levelNames[level - 1] ?? "Pirate";

// Colour (stage 2c). Every helper takes a COMPLETE string and returns it painted, so a colour code is never
// split across two prints. Session strips all colour for members who turned it off.
const hd = (s: string): string => paint(ROLE.heading, s);
const good = (s: string): string => paint(ROLE.good, s);
const bad = (s: string): string => paint(ROLE.bad, s);
const warn = (s: string): string => paint(ROLE.warn, s);
const dim = (s: string): string => paint(ROLE.dim, s);
const key = (s: string): string => paint(ROLE.key, s);
/** "Hull ██████░░░░ 60/100" - a gauge with the real numbers beside it. */
const meter = (label: string, value: number, max: number): string =>
  `${label} ${gauge(value, max)} ${value}/${max}`;

const join = (items: string[]): string =>
  items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/** "Sells Alloys; buys Fuel Cells and Tech Parts." for a port pattern. */
function describePattern(pattern: string): string {
  if (pattern === STARBASE_PATTERN) return "Starbase: buys and sells everything, with a shipyard and repairs.";
  const sells = COMMODITIES.filter((_, i) => pattern[i] === "S").map((c) => c.name);
  const buys = COMMODITIES.filter((_, i) => pattern[i] === "B").map((c) => c.name);
  const parts: string[] = [];
  if (sells.length) parts.push(`sells ${join(sells)}`);
  if (buys.length) parts.push(`buys ${join(buys)}`);
  const text = parts.join("; ");
  return text.charAt(0).toUpperCase() + text.slice(1) + ".";
}

/** The sector screen, plus a line about the planet here (if there is one). */
function showSector(io: GameIO, p: store.Player): void {
  showSectorBase(io, p);
  showSectorEvents(io, p.sector);
  const planet = planetStore.getPlanet(p.sector);
  if (planet) {
    const owner =
      planet.ownerId === null ? "unclaimed" : planet.ownerId === p.userId ? "YOUR colony" : `owned by ${planet.ownerHandle}`;
    io.println(`A planet orbits here: ${QC.planets.typeNames[planet.kind]} (${owner}). Type G to go down.`);
  }
}

/** What is happening in this sector's quadrant right now. */
function showSectorEvents(io: GameIO, sector: number): void {
  const day = store.currentDay();
  for (const e of store.eventsInQuadrant(quadrantOf(sector))) {
    io.println(warn(`News: ${eventRules.describeEvent(e, day)}`));
  }
}

/** The galactic news: events in force, recent ones, and the season. */
function showNews(io: GameIO): void {
  const day = store.currentDay();
  io.println();
  io.println(hd("=== Galactic news ==="));
  const active = store.galacticEvents();
  if (active.length === 0) io.println("All quiet across the quadrants.");
  else for (const e of active) io.println(`  ${eventRules.describeEvent(e, day)}`);
  const recent = store.recentGalacticEvents(4);
  if (recent.length > 0) {
    io.println();
    io.println("Recently:");
    for (const e of recent) io.println(`  ${eventRules.describeEvent(e, day)}`);
  }
  const info = store.seasonInfo();
  io.println();
  io.println(
    good(
      `Season ${store.seasonNumber(info.season)}: ${info.daysLeft} day${info.daysLeft === 1 ? "" : "s"} left. ` +
        `The three captains who gain the most net worth win ${QC.seasons.prizes.map(num).join(" / ")} credits.`
    )
  );
}

/** Tells a captain about season prizes won while they were away. */
function showSeasonNotices(io: GameIO, userId: number): void {
  for (const n of store.takeSeasonNotices(userId)) {
    io.println();
    io.println(
      good(`*** Season ${store.seasonNumber(n.season)} has ended: you finished #${n.place} and won ${num(n.prize)} credits! ***`)
    );
  }
}

function showSectorBase(io: GameIO, p: store.Player): void {
  const info = store.sectorInfo(p.sector);
  const visited = store.visitedSectors(p.userId);
  io.println();
  io.println(hd(`=== Sector ${p.sector} - ${quadName(p.sector)} Quadrant ===`));
  if (info.kind === "starbase") {
    io.println(`${quadName(p.sector)} Starbase: a safe harbour with a full market, a shipyard and repairs.`);
  } else if (info.pattern) {
    io.println(`A trading port is here. ${describePattern(info.pattern)}`);
  } else {
    io.println("Empty space.");
  }
  if (info.kind !== "starbase") {
    io.println(
      info.safe
        ? good("Pirates keep out of this sector: a starbase patrols nearby.")
        : bad(`Pirate danger: ${QC.pirates.dangerNames[info.quadrant]}.`)
    );
  }
  io.println(
    `Warp lanes: ${info.lanes.map((id) => (visited.has(id) ? dim(`${id}*`) : String(id))).join("  ")}   ${dim("(* = visited)")}`
  );
  io.println(`Credits: ${key(num(p.credits))}   ${meter("Turns:", p.turns, QC.turnsPerDay)}`);
  io.println(`${meter("Hull: ", p.hull, p.maxHull)}   ${meter("Cargo:", store.cargoUsed(p), p.holds)}`);
}

/** Ship status, plus your colonies. */
function showStatus(io: GameIO, p: store.Player): void {
  showStatusBase(io, p);
  const colonies = planetStore.ownedPlanets(p.userId);
  if (colonies.length > 0) {
    io.println(`Colonies (${colonies.length} of ${QC.planets.maxOwned}):`);
    for (const c of colonies) {
      io.println(
        `  Sector ${c.sectorId} ${QC.planets.typeNames[c.kind]}, level ${c.level}, defense ${c.defense}: ${c.stock}/${c.capacity} ${COMMODITIES[c.kind].name} waiting${c.raidCount > 0 ? "  " + bad("(RAIDED! land to see the report)") : ""}`
      );
    }
  }
}

function showStatusBase(io: GameIO, p: store.Player): void {
  io.println();
  io.println(`Captain ${io.playerName}`);
  io.println(`Position: sector ${p.sector} (${quadName(p.sector)})    Turns left today: ${p.turns}`);
  io.println(`Credits: ${key(num(p.credits))}    Net worth: ${key(num(store.netWorth(p)))}    Standing: #${store.rankOf(p.userId)}`);
  io.println(`Ship: ${meter("hull", p.hull, p.maxHull)}   ${meter("cargo", store.cargoUsed(p), p.holds)}`);
  io.println(`      lasers ${p.lasers}   ${paint(ROLE.shield, `shields ${p.shields}`)}`);
  io.println(`Cargo: ${COMMODITIES.map((c, i) => `${c.name} ${p.cargo[i]}`).join(",  ")}`);
  io.println(`Pirates destroyed: ${p.kills}    Ships lost: ${p.deaths}`);
}

/** The scan, plus any planets in the adjacent sectors. */
function showScan(io: GameIO, p: store.Player): void {
  showScanBase(io, p);
  const near = store.sectorInfo(p.sector).lanes.filter((id) => planetStore.planetAt(id) !== null);
  if (near.length > 0) {
    io.println();
    io.println(
      `Planets nearby: ${near.map((id) => `${id} (${QC.planets.typeNames[(planetStore.planetAt(id) as { kind: number }).kind]})`).join(", ")}`
    );
  }
}

function showScanBase(io: GameIO, p: store.Player): void {
  const info = store.sectorInfo(p.sector);
  io.println();
  io.println("Adjacent sectors:");
  for (const id of info.lanes) {
    const next = store.sectorInfo(id);
    const what = next.kind === "starbase" ? "STARBASE" : next.pattern ? "trading port" : "empty space";
    io.println(`  ${String(id).padStart(3)}  ${quadName(id).padEnd(6)}  ${what}${next.safe ? "  (safe)" : ""}`);
  }
}

/** The charts, plus the planets in the sectors you have visited. */
function showCharts(io: GameIO, p: store.Player): void {
  showChartsBase(io, p);
  const visited = store.visitedSectors(p.userId);
  const charted = planetStore.allPlanetSectors().filter((id) => visited.has(id));
  if (charted.length > 0) {
    io.println();
    io.println(`-- Planets charted (${charted.length} of ${planetStore.allPlanetSectors().length}) --`);
    for (const id of charted) {
      const planet = planetStore.getPlanet(id);
      if (!planet) continue;
      const owner =
        planet.ownerId === null ? "unclaimed" : planet.ownerId === p.userId ? "yours" : `owned by ${planet.ownerHandle}`;
      io.println(
        `  ${String(id).padStart(3)}  ${QC.planets.typeNames[planet.kind]}, richness ${(planet.richness / 100).toFixed(2)}, ${owner}`
      );
    }
  }
}

function showChartsBase(io: GameIO, p: store.Player): void {
  const visited = [...store.visitedSectors(p.userId)].sort((a, b) => a - b);
  io.println();
  io.println(`Charted sectors: ${visited.length} of ${TOTAL_SECTORS}`);
  for (let q = 0; q < QC.quadrantNames.length; q++) {
    const here = visited.filter((id) => quadrantOf(id) === q);
    if (here.length === 0) continue;
    io.println();
    io.println(`-- ${QC.quadrantNames[q]} Quadrant (${here.length} charted; pirate danger ${QC.pirates.dangerNames[q]}) --`);
    const empty: number[] = [];
    for (const id of here) {
      const info = store.sectorInfo(id);
      if (info.pattern) io.println(`  ${String(id).padStart(3)}  ${describePattern(info.pattern)}`);
      else empty.push(id);
    }
    if (empty.length) io.println(`  Empty space: ${empty.join(" ")}`);
  }
}

/** The richest captains, plus this season's standings and the Hall of Champions. */
function showRankings(io: GameIO, p: store.Player): void {
  showRankingsBase(io, p);
  const info = store.seasonInfo();
  io.println();
  io.println(
    hd(`=== Season ${store.seasonNumber(info.season)}: ${info.daysLeft} day${info.daysLeft === 1 ? "" : "s"} left ===`)
  );
  const standings = store.seasonStandings(5);
  if (standings.length === 0) {
    io.println("Nobody has gained ground yet this season.");
  } else {
    standings.forEach((r, i) => {
      const prize = i < QC.seasons.prizes.length ? `   prize ${num(QC.seasons.prizes[i])}` : "";
      io.println(`${String(i + 1).padStart(2)}. ${r.handle.padEnd(18)} +${num(r.gain).padStart(10)}${prize}`);
    });
  }
  const gain = store.seasonGainOf(p.userId);
  const rank = store.seasonRankOf(p.userId);
  io.println(
    rank === null
      ? `Your gain this season: ${num(gain)} (you need a positive gain to place).`
      : `Your season standing: #${rank} (+${num(gain)}).`
  );
  const hall = store.hallOfChampions(QC.seasons.hallShown);
  if (hall.length > 0) {
    io.println();
    io.println(hd("=== Hall of Champions ==="));
    let shown = -1;
    for (const c of hall) {
      if (c.season !== shown) {
        shown = c.season;
        io.println(`Season ${store.seasonNumber(c.season)}:`);
      }
      io.println(`  #${c.place} ${c.handle.padEnd(18)} +${num(c.gain)}`);
    }
  }
}

function showRankingsBase(io: GameIO, p: store.Player): void {
  const rows = store.rankings(QC.rankingsShown);
  io.println();
  io.println(hd("=== The richest captains ==="));
  rows.forEach((r, i) =>
    io.println(`${String(i + 1).padStart(2)}. ${r.handle.padEnd(18)} ${num(r.worth).padStart(12)} credits`)
  );
  const hunters = store.pirateHunters(5);
  if (hunters.length) {
    io.println();
    io.println(hd("=== Pirate hunters ==="));
    hunters.forEach((h, i) => io.println(`${String(i + 1).padStart(2)}. ${h.handle.padEnd(18)} ${String(h.kills).padStart(6)} destroyed`));
  }
  io.println();
  io.println(`Your standing: #${store.rankOf(p.userId)}   (net worth ${num(store.netWorth(p))})`);
}

function showHelp(io: GameIO): void {
  io.println();
  io.println("Commands:");
  io.println("  M  Move: warp to an adjacent sector (costs 1 turn)");
  io.println("  D  Dock at this sector's port to trade");
  io.println("  S  Scan the sectors next to you");
  io.println("  P  Plot a course through space you have charted");
  io.println("  C  Charts: the sectors you have visited and their ports");
  io.println("  I  Ship status");
  io.println("  R  Rankings: the richest captains and the pirate hunters");
  io.println("  G  Go down to a planet in this sector: claim, collect, upgrade");
  io.println("  N  News: galactic events and the season");
  io.println("  L  Look at the current sector again");
  io.println("  Q  Leave the game");
  io.println();
  io.println("Buy cheap where a port has plenty and sell dear where it is");
  io.println("short. Prices move as you trade and recover over the days.");
  io.println("Your turns are restored every day at midnight UTC.");
  io.println();
  io.println("Pirates lurk in open space, more often and stronger the further");
  io.println("you go from home, and they go after rich cargo. They never come");
  io.println("to a starbase or the sectors next to one. Starbases sell cargo");
  io.println("holds, lasers, shields and armour, and repair your hull.");
  io.println("If you are destroyed you lose your cargo and a quarter of your");
  io.println("credits, but keep your upgrades.");
}

// ------------------------------------------------------------------- combat

/** Runs the fight in progress to its end. Returns true if the ship was
 *  destroyed. (A fight survives a dropped connection, so this is also what
 *  runs when you come back to one.) */
async function combatFlow(io: GameIO, userId: number): Promise<boolean> {
  for (;;) {
    const enc = store.getEncounter(userId);
    if (!enc) return false;
    const p = store.loadPlayer(userId);
    const name = pirateName(enc.level);

    io.println();
    io.println(bad(`*** ${name.toUpperCase()} (level ${enc.level}): hull ${enc.hull}/${enc.maxHull}, attack ${enc.attack} ***`));
    io.println(`Your ship: ${meter("hull", p.hull, p.maxHull)}   lasers ${p.lasers}   ${paint(ROLE.shield, `shields ${p.shields}`)}`);
    const tribute = combat.tributeFor(p.credits);
    const answer = (
      await io.readLine(`(F)ight  (R)un  (P)ay tribute${tribute !== null ? ` (${num(tribute)})` : ""} > `)
    )
      .trim()
      .toUpperCase()
      .charAt(0);
    const action = answer === "F" ? "fight" : answer === "R" ? "flee" : answer === "P" ? "pay" : null;
    if (!action) {
      io.println("Choose F, R or P.");
      continue;
    }

    const r = store.combatRound(userId, action);
    io.println();
    switch (r.kind) {
      case "none":
        return false;
      case "continue":
        if (r.note === "flee-failed") io.println("You cannot shake them!");
        else if (r.note === "tribute-refused") io.println("They laugh, refuse your offer and open fire!");
        else if (r.note === "cannot-pay") io.println("You have nothing worth paying. They attack!");
        else io.println(good(`Your lasers hit for ${r.dealt}.`));
        io.println(bad(`The ${name.toLowerCase()} hits you for ${r.taken}.`));
        break;
      case "victory":
        io.println(good(`Your lasers hit for ${r.dealt}. The ${name.toLowerCase()} explodes!`));
        io.println(good(`Bounty: ${num(r.bounty)} credits.`));
        if (r.salvage) {
          io.println(`You recover ${r.salvage.qty} ${COMMODITIES[r.salvage.commodity].name} from the wreckage.`);
        }
        return false;
      case "fled":
        io.println(good("You break away and escape!"));
        return false;
      case "paid":
        io.println(`You pay ${num(r.amount)} credits and the pirates let you go.`);
        return false;
      case "destroyed":
        if (action === "fight") io.println(good(`Your lasers hit for ${r.dealt}.`));
        io.println(bad(`The ${name.toLowerCase()} hits you for ${r.taken}.`));
        io.println();
        io.println(bad("Your ship is destroyed!"));
        io.println(bad(`You lose all your cargo and ${num(r.lostCredits)} credits.`));
        io.println(`You are picked up and towed to ${quadName(QC.start.sector)} Starbase with a repaired hull.`);
        return true;
    }
  }
}

// ------------------------------------------------------------------ trading

function showPort(io: GameIO, p: store.Player, port: store.PortView): void {
  io.println();
  io.println(
    hd(
      port.kind === "starbase"
        ? `=== ${quadName(p.sector)} Starbase (sector ${p.sector}) ===`
        : `=== Trading port, sector ${p.sector} (${quadName(p.sector)}) ===`
    )
  );
  io.println(`Credits: ${key(num(p.credits))}   ${meter("Cargo:", store.cargoUsed(p), p.holds)}   Turns: ${p.turns}`);
  for (const e of store.eventsInQuadrant(quadrantOf(p.sector))) {
    if (e.kind === "shortage" || e.kind === "glut" || e.kind === "boom" || e.kind === "slump") {
      io.println(warn(`Market news: ${eventRules.describeEvent(e, store.currentDay())}`));
    }
  }
  io.println();
  io.println("      Commodity     Port      Stock   Price        You hold");
  COMMODITIES.forEach((c, i) => {
    const unit = market.unitPrice(c.base * store.priceMultiplier(p.sector, i), port.stock[i], port.capacity);
    const pay = Math.ceil(unit * QC.portSellMargin);
    const get = Math.floor(unit * QC.portBuyMargin);
    const sells = market.portSells(port.pattern, i);
    const buys = market.portBuys(port.pattern, i);
    const action = sells && buys ? "both" : sells ? "sells" : "buys";
    // Colour carries information here: green is a good price for you, red a poor one, judged against
    // the commodity's fair price in this quadrant right now.
    const fair = c.base * store.priceMultiplier(p.sector, i);
    const payShown = paint(unit <= fair ? ROLE.good : ROLE.bad, String(pay));
    const getShown = paint(unit >= fair ? ROLE.good : ROLE.bad, String(get));
    const price = sells && buys ? `pay ${pay}/get ${get}` : sells ? `pay ${pay}` : `get ${get}`;
    const priceShown = sells && buys ? `pay ${payShown}/get ${getShown}` : sells ? `pay ${payShown}` : `get ${getShown}`;
    io.println(
      `  ${i + 1}.  ${key(c.name)}${" ".repeat(12 - c.name.length)}  ${action.padEnd(6)}  ${String(port.stock[i]).padStart(5)}   ${priceShown}${" ".repeat(Math.max(0, 14 - price.length))}${p.cargo[i]}`
    );
  });
}

async function buyFlow(io: GameIO, userId: number, p: store.Player, port: store.PortView): Promise<void> {
  const choice = await io.readChoice("Buy which commodity (1-3, Enter to cancel)? ", 1, 3);
  if (choice === null) return;
  const c = choice - 1;
  if (!market.portSells(port.pattern, c)) {
    io.println("This port does not sell that.");
    return;
  }
  const base = COMMODITIES[c].base * store.priceMultiplier(p.sector, c);
  const free = p.holds - store.cargoUsed(p);
  const max = market.maxAffordable(base, port.stock[c], port.capacity, p.credits, free);
  if (max < 1) {
    io.println(
      free < 1
        ? "You have no free cargo space."
        : port.stock[c] < 1
          ? "The port is out of stock."
          : "You cannot afford even one unit."
    );
    return;
  }
  const qty = await io.readNumber(`How many? (up to ${max}, Enter to cancel) `);
  if (qty === null) return;
  if (qty < 1 || qty > max) {
    io.println(`Choose a number from 1 to ${max}.`);
    return;
  }
  let quote = market.buyCost(base, port.stock[c], port.capacity, qty);
  if (!(await io.readYesNo(`Buy ${qty} ${COMMODITIES[c].name} for ${num(quote)} credits (Y/N)? `))) return;

  for (let attempt = 0; attempt < 3; attempt++) {
    const r = store.buy(userId, c, qty, quote);
    if (r.ok) {
      io.println(`Bought ${qty} ${COMMODITIES[c].name} for ${num(r.total)} credits.`);
      return;
    }
    if (r.newTotal === undefined) {
      io.println(r.reason);
      return;
    }
    io.println(`${r.reason} The total is now ${num(r.newTotal)} credits.`);
    if (!(await io.readYesNo("Buy anyway (Y/N)? "))) return;
    quote = r.newTotal;
  }
  io.println("The market is too unsettled; try again.");
}

async function sellFlow(io: GameIO, userId: number, p: store.Player, port: store.PortView): Promise<void> {
  const choice = await io.readChoice("Sell which commodity (1-3, Enter to cancel)? ", 1, 3);
  if (choice === null) return;
  const c = choice - 1;
  if (!market.portBuys(port.pattern, c)) {
    io.println("This port does not buy that.");
    return;
  }
  const max = Math.min(p.cargo[c], port.capacity - port.stock[c]);
  if (max < 1) {
    io.println(p.cargo[c] < 1 ? "You are not carrying any." : "The port has no room for more.");
    return;
  }
  const qty = await io.readNumber(`How many? (up to ${max}, Enter to cancel) `);
  if (qty === null) return;
  if (qty < 1 || qty > max) {
    io.println(`Choose a number from 1 to ${max}.`);
    return;
  }
  let quote = market.sellProceeds(COMMODITIES[c].base * store.priceMultiplier(p.sector, c), port.stock[c], port.capacity, qty);
  if (!(await io.readYesNo(`Sell ${qty} ${COMMODITIES[c].name} for ${num(quote)} credits (Y/N)? `))) return;

  for (let attempt = 0; attempt < 3; attempt++) {
    const r = store.sell(userId, c, qty, quote);
    if (r.ok) {
      io.println(`Sold ${qty} ${COMMODITIES[c].name} for ${num(r.total)} credits.`);
      return;
    }
    if (r.newTotal === undefined) {
      io.println(r.reason);
      return;
    }
    io.println(`${r.reason} The payout is now ${num(r.newTotal)} credits.`);
    if (!(await io.readYesNo("Sell anyway (Y/N)? "))) return;
    quote = r.newTotal;
  }
  io.println("The market is too unsettled; try again.");
}

// ----------------------------------------------------------------- starbase

async function shipyardFlow(io: GameIO, userId: number): Promise<void> {
  for (;;) {
    const p = store.loadPlayer(userId);
    const cost = (kind: store.UpgradeKind): string => {
      const c = store.upgradeCost(p, kind);
      return c === null ? "maxed out" : `${num(c)} credits`;
    };
    io.println();
    io.println(hd(`=== Shipyard ===   You have ${num(p.credits)} credits.`));
    io.println(`  1. Cargo holds +${QC.holds.step}   (now ${p.holds}/${QC.holds.max})        ${cost("holds")}`);
    io.println(`  2. Lasers +1        (now ${p.lasers}/${QC.upgrades.lasers.max})         ${cost("lasers")}`);
    io.println(`  3. Shields +1       (now ${p.shields}/${QC.upgrades.shields.max})         ${cost("shields")}`);
    io.println(
      `  4. Armour +${QC.upgrades.armour.step}      (max hull now ${p.maxHull})   ${cost("armour")}`
    );
    const choice = await io.readChoice("Buy which (1-4, Enter to leave)? ", 1, 4);
    if (choice === null) return;
    const kind: store.UpgradeKind = (["holds", "lasers", "shields", "armour"] as const)[choice - 1];
    const price = store.upgradeCost(p, kind);
    if (price === null) {
      io.println("That is already at its maximum.");
      continue;
    }
    if (!(await io.readYesNo(`Buy it for ${num(price)} credits (Y/N)? `))) continue;
    const r = store.buyUpgrade(userId, kind);
    io.println(r.ok ? `Done. You spent ${num(r.cost)} credits.` : r.reason);
  }
}

async function repairFlow(io: GameIO, userId: number): Promise<void> {
  const p = store.loadPlayer(userId);
  const missing = p.maxHull - p.hull;
  if (missing < 1) {
    io.println("Your hull is undamaged.");
    return;
  }
  const each = QC.upgrades.repairPerPoint;
  const affordable = Math.floor(p.credits / each);
  io.println();
  io.println(`Hull ${p.hull}/${p.maxHull}: ${missing} points to repair at ${each} credits each (${num(missing * each)} for all).`);
  if (affordable < 1) {
    io.println("You cannot afford any repairs.");
    return;
  }
  const raw = (await io.readLine(`Repair how many points? (Enter for all you can afford, max ${Math.min(missing, affordable)}) `)).trim();
  let requested = missing;
  if (raw !== "") {
    if (!/^\d{1,6}$/.test(raw)) {
      io.println("Please enter a whole number.");
      return;
    }
    requested = parseInt(raw, 10);
  }
  const r = store.repairHull(userId, requested);
  io.println(r.ok ? `Repaired ${r.points} points for ${num(r.cost)} credits. Hull now ${r.player.hull}/${r.player.maxHull}.` : r.reason);
}

async function dock(io: GameIO, userId: number): Promise<void> {
  for (;;) {
    const p = store.loadPlayer(userId);
    const port = store.getPort(p.sector);
    if (!port) {
      io.println("There is no port in this sector.");
      return;
    }
    showPort(io, p, port);
    const starbase = port.kind === "starbase";
    const answer = (
      await io.readLine(`\r\nPort: (B)uy  (S)ell  ${starbase ? "(U)pgrade ship  (R)epair hull  " : ""}(L)eave > `)
    )
      .trim()
      .toUpperCase()
      .charAt(0);
    if (answer === "" || answer === "L") return;
    if (answer === "B") await buyFlow(io, userId, p, port);
    else if (answer === "S") await sellFlow(io, userId, p, port);
    else if (answer === "U" && starbase) await shipyardFlow(io, userId);
    else if (answer === "R" && starbase) await repairFlow(io, userId);
    else io.println(`Choose B, S${starbase ? ", U, R" : ""} or L.`);
  }
}

// ----------------------------------------------------------------- movement

// ------------------------------------------------------------------ planets

async function planetFlow(io: GameIO, userId: number): Promise<void> {
  for (;;) {
    const p = store.loadPlayer(userId);
    const planet = planetStore.getPlanet(p.sector);
    if (!planet) {
      io.println("There is no planet in this sector.");
      return;
    }
    const typeName = QC.planets.typeNames[planet.kind];
    const product = COMMODITIES[planet.kind].name;
    io.println();
    io.println(hd(`=== ${typeName}, sector ${p.sector} (${quadName(p.sector)}) ===`));
    io.println(`Richness ${(planet.richness / 100).toFixed(2)}x.  Produces ${product}.`);

    if (planet.ownerId === null) {
      const owned = planetStore.ownedPlanets(userId).length;
      io.println("This planet is unclaimed.");
      io.println(
        `Claiming it costs ${num(QC.planets.claimCost)} credits. You hold ${owned} of ${QC.planets.maxOwned} allowed planets and have ${num(p.credits)} credits.`
      );
      io.println(`A level-1 colony here would make ${planetRules.dailyOutput(planet.kind, 1, planet.richness)} ${product} a day.`);
      const a = (await io.readLine("\r\nPlanet: (C)laim  (L)eave > ")).trim().toUpperCase().charAt(0);
      if (a === "" || a === "L") return;
      if (a !== "C") {
        io.println("Choose C or L.");
        continue;
      }
      if (!(await io.readYesNo(`Claim it for ${num(QC.planets.claimCost)} credits (Y/N)? `))) continue;
      const r = planetStore.claimPlanet(userId);
      io.println(r.ok ? `It is yours! Your colony is founded for ${num(r.detail)} credits.` : r.reason);
    } else if (planet.ownerId === userId) {
      const next = planetRules.levelUpCost(planet.level);
      io.println(`Your colony: level ${planet.level} of ${QC.planets.maxLevel}. It makes ${planet.output} ${product} a day.`);
      io.println(`Stockpile: ${planet.stock} of ${planet.capacity}. You are using ${store.cargoUsed(p)} of ${p.holds} cargo holds.`);
      const nextDefense = planetRules.defenseCost(planet.defense);
      io.println(
        `Defense ${planet.defense} of ${QC.planets.defenseMax}: pirates raid this colony on about ` +
          `${(planet.raidChance * 100).toFixed(1)}% of days${planet.raidChance === 0 ? " (your defenses make it immune)" : ""}.`
      );
      if (nextDefense !== null) io.println(`The next defense level costs ${num(nextDefense)} credits.`);
      if (planet.raidCount > 0) {
        io.println();
        io.println(
          bad(
            `!!! Pirates raided your colony ${planet.raidCount} time${planet.raidCount > 1 ? "s" : ""} while you were away ` +
              `and carried off ${num(planet.raidLoss)} units. !!!`
          )
        );
        planetStore.acknowledgeRaids(userId);
      }
      io.println(next === null ? "The colony is fully developed." : `The next level costs ${num(next)} credits.`);
      const a = (await io.readLine("\r\nColony: (C)ollect  (U)pgrade  (D)efend  (A)bandon  (L)eave > ")).trim().toUpperCase().charAt(0);
      if (a === "" || a === "L") return;
      if (a === "C") {
        const r = planetStore.collectPlanet(userId);
        io.println(r.ok ? `You load ${r.detail} ${product} into your cargo holds.` : r.reason);
      } else if (a === "U") {
        if (next === null) {
          io.println("The colony is fully developed.");
          continue;
        }
        if (!(await io.readYesNo(`Upgrade to level ${planet.level + 1} for ${num(next)} credits (Y/N)? `))) continue;
        const r = planetStore.upgradePlanet(userId);
        io.println(r.ok ? `Done. The colony is now level ${r.planet.level}.` : r.reason);
      } else if (a === "D") {
        const cost = planetRules.defenseCost(planet.defense);
        if (cost === null) {
          io.println("Your colony's defenses are already at their maximum.");
          continue;
        }
        if (!(await io.readYesNo(`Raise defense to ${planet.defense + 1} for ${num(cost)} credits (Y/N)? `))) continue;
        const r = planetStore.defendPlanet(userId);
        io.println(r.ok ? `Done. The colony's defense is now ${r.planet.defense}.` : r.reason);
      } else if (a === "A") {
        io.println("Abandoning the colony gives up the planet, its stockpile and all your upgrades.");
        if (!(await io.readYesNo("Abandon it (Y/N)? "))) continue;
        const r = planetStore.abandonPlanet(userId);
        io.println(r.ok ? "You abandon the colony." : r.reason);
      } else {
        io.println("Choose C, U, D, A or L.");
      }
    } else {
      io.println(`This planet has been claimed by ${planet.ownerHandle}.`);
      return;
    }
  }
}

function announcePirates(io: GameIO, level: number): void {
  io.println();
  io.println(bad(`!!! A pirate ${pirateName(level).toLowerCase()} drops out of warp and locks onto your ship !!!`));
}

async function moveFlow(io: GameIO, userId: number): Promise<void> {
  const to = await io.readNumber("Warp to which sector? (Enter to cancel) ");
  if (to === null) return;
  const r = store.jump(userId, to);
  if (!r.ok) {
    io.println(r.reason);
    return;
  }
  io.println(`Warping to sector ${to}...`);
  if (r.encounter) {
    announcePirates(io, r.encounter.level);
    await combatFlow(io, userId);
  }
}

async function plotFlow(io: GameIO, userId: number, p: store.Player): Promise<void> {
  const target = await io.readNumber("Plot a course to which sector? (Enter to cancel) ");
  if (target === null) return;
  if (target < 1 || target > TOTAL_SECTORS) {
    io.println("There is no such sector.");
    return;
  }
  if (target === p.sector) {
    io.println("You are already there.");
    return;
  }
  if (!store.isKnown(userId, target)) {
    io.println("That sector is not on your charts. Explore to chart it.");
    return;
  }
  const route = store.plotCourse(userId, p.sector, target);
  if (!route) {
    io.println("You know no route there through charted space.");
    return;
  }
  const cost = store.routeTurns(p.sector, route);
  io.println(
    `Route: ${[p.sector, ...route].join(" > ")}   (${route.length} jump${route.length > 1 ? "s" : ""}` +
      `${cost !== route.length ? `, ${cost} turns because of a blockade` : ""})`
  );
  if (p.turns < cost) {
    io.println(`You have only ${p.turns} turns left today, so you would stop short.`);
  }
  if (!(await io.readYesNo("Fly it (Y/N)? "))) return;

  for (const hop of route) {
    const r = store.jump(userId, hop);
    if (!r.ok) {
      io.println(r.reason);
      return;
    }
    io.println(`  Sector ${hop} (${quadName(hop)})`);
    if (r.encounter) {
      announcePirates(io, r.encounter.level);
      await combatFlow(io, userId);
      io.println("Your flight plan is cancelled.");
      return;
    }
  }
}

// --------------------------------------------------------------------- game

export async function run(io: GameIO): Promise<void> {
  const user = findUserByHandle(io.playerName);
  if (!user) {
    io.println("Sorry - your account could not be found.");
    return;
  }
  const userId = user.id;
  let player = store.loadPlayer(userId);

  io.println();
  io.println(hd("        ***  Q U A D R A N T   C O N F L I C T  ***"));
  io.println();
  io.println("Four quadrants of space, two hundred sectors, and a market that");
  io.println("moves when you do. Buy low, sell high, chart the unknown - and");
  io.println("mind the pirates that lurk in the outer quadrants.");
  showSeasonNotices(io, userId);

  if (store.getEncounter(userId)) {
    io.println();
    io.println("The pirates who caught you last time are still on your tail!");
    await combatFlow(io, userId);
  }
  player = store.loadPlayer(userId);
  showSector(io, player);

  for (;;) {
    if (store.getEncounter(userId)) {
      io.println();
      io.println("The pirates are still on you!");
      await combatFlow(io, userId);
      showSector(io, store.loadPlayer(userId));
    }
    player = store.loadPlayer(userId);
    const raw = (await io.readLine("\r\nCommand (? for help)> ")).trim().toUpperCase();
    const cmd = raw.charAt(0);

    if (cmd === "Q") {
      io.println("Safe travels, Captain.");
      return;
    }
    if (cmd === "") continue;
    if (cmd === "?" || cmd === "H") {
      showHelp(io);
    } else if (cmd === "M") {
      await moveFlow(io, userId);
      showSector(io, store.loadPlayer(userId));
    } else if (cmd === "D") {
      await dock(io, userId);
      showSector(io, store.loadPlayer(userId));
    } else if (cmd === "S") showScan(io, player);
    else if (cmd === "P") {
      await plotFlow(io, userId, player);
      showSector(io, store.loadPlayer(userId));
    } else if (cmd === "C") showCharts(io, player);
    else if (cmd === "I") showStatus(io, player);
    else if (cmd === "R") showRankings(io, player);
    else if (cmd === "G") await planetFlow(io, userId);
    else if (cmd === "N") showNews(io);
    else if (cmd === "L") showSector(io, player);
    else io.println("Unknown command. Type ? for help.");
  }
}
