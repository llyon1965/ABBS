// Quadrant Conflict - self-check of the pure logic (run: npm run qc-check).
// No database and no server: it exercises the galaxy generator and the market
// maths against the guarantees in the design document, and exits non-zero if
// anything is wrong. It cannot test the database layer or the screens; those
// are covered by the manual test list.

import { COMMODITIES, QC, STARBASE_PATTERN } from "./config";
import * as combat from "./combat";
import * as events from "./events";
import * as market from "./market";
import * as planets from "./planets";
import * as seasons from "./seasons";
import { mulberry32 } from "./universe";
import {
  adjacencyFromLanes,
  generateGalaxy,
  quadrantOf,
  shortestPath,
  TOTAL_SECTORS,
} from "./universe";

let checks = 0;
let failures = 0;

function check(name: string, ok: boolean, detail = ""): void {
  checks++;
  if (!ok) {
    failures++;
    console.log(`FAIL  ${name}${detail ? "  (" + detail + ")" : ""}`);
  }
}

const approx = (a: number, b: number, tolerance: number): boolean => Math.abs(a - b) <= tolerance;

// ------------------------------------------------------------- the generator

const SEEDS = [1, 2, 7, 42, 12345, 987654321, 2147483646];
const ADJACENT_PAIRS: Array<[number, number]> = [
  [0, 1],
  [1, 2],
  [2, 3],
  [0, 3],
];

for (const seed of SEEDS) {
  const tag = `seed ${seed}: `;
  const galaxy = generateGalaxy(seed);
  const adj = adjacencyFromLanes(galaxy.lanes);

  check(tag + "200 sectors", galaxy.sectors.length === TOTAL_SECTORS, String(galaxy.sectors.length));
  check(
    tag + "exactly the four starbases",
    galaxy.sectors.filter((s) => s.kind === "starbase").length === 4 &&
      QC.starbaseSectors.every((id) => galaxy.sectors[id - 1].kind === "starbase")
  );

  // lanes: in range, ordered, no duplicates
  const keys = new Set<string>();
  let lanesOk = true;
  for (const [a, b] of galaxy.lanes) {
    if (!(a >= 1 && b <= TOTAL_SECTORS && a < b)) lanesOk = false;
    keys.add(`${a}-${b}`);
  }
  check(tag + "lanes valid and unique", lanesOk && keys.size === galaxy.lanes.length);

  // degree limits
  let degreesOk = true;
  for (let id = 1; id <= TOTAL_SECTORS; id++) {
    const d = adj.get(id)?.length ?? 0;
    if (d < QC.minLanes || d > QC.maxLanes) degreesOk = false;
  }
  check(tag + `every sector has ${QC.minLanes}-${QC.maxLanes} lanes`, degreesOk);

  // connected
  const reached = new Set<number>([1]);
  const queue = [1];
  for (let head = 0; head < queue.length; head++) {
    for (const n of adj.get(queue[head]) ?? []) {
      if (!reached.has(n)) {
        reached.add(n);
        queue.push(n);
      }
    }
  }
  check(tag + "galaxy is connected", reached.size === TOTAL_SECTORS, `${reached.size} reachable`);

  // gateways: only between adjacent quadrants, 2-3 per border, never at a starbase
  const crossing = new Map<string, number>();
  let starbaseCrosses = false;
  for (const [a, b] of galaxy.lanes) {
    const qa = quadrantOf(a);
    const qb = quadrantOf(b);
    if (qa === qb) continue;
    const key = `${Math.min(qa, qb)}-${Math.max(qa, qb)}`;
    crossing.set(key, (crossing.get(key) ?? 0) + 1);
    if (galaxy.sectors[a - 1].kind === "starbase" || galaxy.sectors[b - 1].kind === "starbase") {
      starbaseCrosses = true;
    }
  }
  for (const [qa, qb] of ADJACENT_PAIRS) {
    const count = crossing.get(`${Math.min(qa, qb)}-${Math.max(qa, qb)}`) ?? 0;
    check(tag + `border ${qa}-${qb} has ${QC.gatewaysMin}-${QC.gatewaysMax} gateways`, count >= QC.gatewaysMin && count <= QC.gatewaysMax, String(count));
  }
  check(tag + "no lanes between opposite quadrants", !crossing.has("0-2") && !crossing.has("1-3"));
  check(tag + "starbases are not gateways", !starbaseCrosses);

  // ports
  const portBySector = new Map(galaxy.ports.map((p) => [p.sectorId, p.pattern]));
  check(tag + "one port per sector at most", portBySector.size === galaxy.ports.length);
  check(
    tag + "starbases are neutral ports",
    QC.starbaseSectors.every((id) => portBySector.get(id) === STARBASE_PATTERN)
  );
  const ordinary = galaxy.ports.filter((p) => p.pattern !== STARBASE_PATTERN);
  check(tag + "a sensible number of ordinary ports", ordinary.length >= 80 && ordinary.length <= 155, String(ordinary.length));
  check(tag + "port patterns valid", ordinary.every((p) => /^[SB]{3}$/.test(p.pattern) && p.pattern !== "SSS" && p.pattern !== "BBB"));

  // every commodity can be both bought and sold within each quadrant
  for (let q = 0; q < QC.quadrantNames.length; q++) {
    const here = ordinary.filter((p) => quadrantOf(p.sectorId) === q);
    for (let i = 0; i < COMMODITIES.length; i++) {
      check(tag + `quadrant ${q} has a seller of ${COMMODITIES[i].name}`, here.some((p) => p.pattern[i] === "S"));
      check(tag + `quadrant ${q} has a buyer of ${COMMODITIES[i].name}`, here.some((p) => p.pattern[i] === "B"));
    }
  }

  // determinism
  check(tag + "same seed gives the same galaxy", JSON.stringify(generateGalaxy(seed)) === JSON.stringify(galaxy));
}
check(
  "different seeds give different galaxies",
  JSON.stringify(generateGalaxy(1).lanes) !== JSON.stringify(generateGalaxy(2).lanes)
);

// ----------------------------------------------------------------- the maths

const CAP = QC.capacity;

for (const c of COMMODITIES) {
  check(`${c.name}: price falls as stock rises`,
    market.unitPrice(c.base, 0, CAP) > market.unitPrice(c.base, CAP / 2, CAP) &&
      market.unitPrice(c.base, CAP / 2, CAP) > market.unitPrice(c.base, CAP, CAP));
  check(`${c.name}: empty shelves cost 1.4x base`, approx(market.unitPrice(c.base, 0, CAP), c.base * 1.4, 1e-9));
  check(`${c.name}: full shelves cost 0.6x base`, approx(market.unitPrice(c.base, CAP, CAP), c.base * 0.6, 1e-9));
}

// The quantity cost must equal the integral of the price curve.
function integral(base: number, from: number, to: number): number {
  const slices = 20000;
  const width = (to - from) / slices;
  let sum = 0;
  for (let i = 0; i < slices; i++) sum += market.unitPrice(base, from + (i + 0.5) * width, CAP) * width;
  return sum;
}
for (const base of [20, 60, 150]) {
  for (const stock of [400, 1500, 2600]) {
    for (const qty of [1, 7, 20, 100]) {
      const cost = market.buyCost(base, stock, CAP, qty);
      const proceeds = market.sellProceeds(base, stock, CAP, qty);
      const wantCost = QC.portSellMargin * integral(base, stock - qty, stock);
      const wantProceeds = QC.portBuyMargin * integral(base, stock, stock + qty);
      check(`buyCost base ${base} stock ${stock} qty ${qty}`, cost >= wantCost - 1e-6 && cost <= wantCost + 1, `${cost} vs ${wantCost.toFixed(2)}`);
      check(`sellProceeds base ${base} stock ${stock} qty ${qty}`, proceeds <= wantProceeds + 1e-6 && proceeds >= wantProceeds - 1, `${proceeds} vs ${wantProceeds.toFixed(2)}`);
    }
  }
}

// Buying and selling straight back at the same place always loses money.
for (const base of [20, 60, 150]) {
  for (const qty of [1, 5, 20, 100]) {
    const stock = 3000; // a starbase: capacity 6000, half full
    const cost = market.buyCost(base, stock, QC.starbaseCapacity, qty);
    const back = market.sellProceeds(base, stock - qty, QC.starbaseCapacity, qty);
    check(`round trip base ${base} qty ${qty} loses money`, back < cost, `${cost} -> ${back}`);
    if (qty >= 20) {
      const ratio = back / cost;
      check(`round trip base ${base} qty ${qty} keeps about 89%`, ratio > 0.85 && ratio < 0.92, ratio.toFixed(3));
    }
  }
}

// A good trade route pays: buy where it is plentiful, sell where it is scarce.
{
  const base = COMMODITIES[2].base;
  const sellerStock = market.targetStock("S", CAP);
  const buyerStock = market.targetStock("B", CAP);
  const cost = market.buyCost(base, sellerStock, CAP, 20);
  const proceeds = market.sellProceeds(base, buyerStock, CAP, 20);
  const margin = proceeds / cost - 1;
  check("a seller-to-buyer run is profitable", proceeds > cost, `${cost} -> ${proceeds}`);
  check("...by a healthy but not absurd margin", margin > 0.3 && margin < 0.9, `${(margin * 100).toFixed(0)}%`);
}

// Regeneration.
{
  check("no days: stock unchanged", market.regenerate(500, 2550, 0) === 500);
  check("one day closes 10% of the gap", market.regenerate(1000, 2000, 1) === 1100);
  check("from above the target it comes down", market.regenerate(3000, 2000, 1) === 2900);
  check("two months: essentially at the target", Math.abs(market.regenerate(0, 2550, 60) - 2550) <= 6);
  check("never overshoots", market.regenerate(100, 2550, 5) < 2550);
}

// Roles and limits.
check("S ports sell, B ports buy, N ports do both",
  market.portSells("SBB", 0) && !market.portBuys("SBB", 0) && market.portBuys("SBB", 1) && !market.portSells("SBB", 1) &&
    market.portSells("NNN", 2) && market.portBuys("NNN", 2));
{
  const base = 60;
  const q = market.maxAffordable(base, 2000, CAP, 5000, 100);
  check("maxAffordable respects credits", market.buyCost(base, 2000, CAP, q) <= 5000 && (q === 100 || market.buyCost(base, 2000, CAP, q + 1) > 5000), String(q));
  check("maxAffordable respects the limit", market.maxAffordable(base, 2000, CAP, 1e9, 20) === 20);
  check("maxAffordable respects stock", market.maxAffordable(base, 5, CAP, 1e9, 20) === 5);
  check("maxAffordable with no money is 0", market.maxAffordable(base, 2000, CAP, 1, 20) === 0);
}

// ---------------------------------------------------------------- path-finding

{
  const galaxy = generateGalaxy(42);
  const adj = adjacencyFromLanes(galaxy.lanes);
  let longest = 0;
  let pathsOk = true;
  for (const target of [2, 25, 50, 51, 77, 101, 130, 151, 180, 200]) {
    const path = shortestPath(adj, 1, target, () => true);
    if (!path) {
      pathsOk = false;
      continue;
    }
    longest = Math.max(longest, path.length);
    let previous = 1;
    for (const step of path) {
      if (!adj.get(previous)?.includes(step)) pathsOk = false;
      previous = step;
    }
    if (path[path.length - 1] !== target) pathsOk = false;
  }
  check("every route exists, is contiguous and ends at the target", pathsOk);
  check("no route is absurdly long", longest <= 60, String(longest));

  const home = adj.get(1) ?? [];
  const onlyHome = shortestPath(adj, 1, home[0], (id) => id === 1);
  check("a neighbour is reachable knowing only the start", onlyHome !== null && onlyHome.length === 1);
  const farAway = shortestPath(adj, 1, 200, (id) => id === 1);
  check("a far sector is NOT reachable through unvisited space", farAway === null);
  check("route to where you already are is empty", shortestPath(adj, 1, 1, () => true)?.length === 0);
}

// ------------------------------------------------------------- Space Pirates

{
  const rng = mulberry32(2024);
  const samples = 3000;

  // The chance of an encounter: by quadrant, raised (by at most half) by cargo value.
  check("Alpha has the lowest pirate chance", approx(combat.encounterChance(0, 0), 0.04, 1e-9));
  check("Delta has the highest pirate chance", approx(combat.encounterChance(3, 0), 0.2, 1e-9));
  check("danger rises with the quadrant",
    combat.encounterChance(0, 0) < combat.encounterChance(1, 0) &&
      combat.encounterChance(1, 0) < combat.encounterChance(2, 0) &&
      combat.encounterChance(2, 0) < combat.encounterChance(3, 0));
  check("rich cargo attracts pirates", combat.encounterChance(3, 5000) > combat.encounterChance(3, 0));
  check("...but by no more than half again", approx(combat.encounterChance(3, 1e9), 0.3, 1e-9));

  // Pirates: level, and attack and hull within +-20% of the formula.
  for (let q = 0; q < 4; q++) {
    const level = q + 1;
    const attackMid = QC.pirates.attackBase + QC.pirates.attackPerLevel * level;
    const hullMid = QC.pirates.hullBase + QC.pirates.hullPerLevel * level;
    let inRange = true;
    for (let i = 0; i < samples; i++) {
      const p = combat.makePirate(q, rng);
      if (p.level !== level || p.hull !== p.maxHull) inRange = false;
      if (p.attack < attackMid * 0.8 - 1 || p.attack > attackMid * 1.2 + 1) inRange = false;
      if (p.hull < hullMid * 0.8 - 1 || p.hull > hullMid * 1.2 + 1) inRange = false;
    }
    check(`level ${level} pirates stay within their ranges`, inRange);
  }

  // Damage bounds.
  let boundsOk = true;
  for (let i = 0; i < samples; i++) {
    const one = combat.laserDamage(1, rng);
    const ten = combat.laserDamage(10, rng);
    if (one < 4 || one > 7 || ten < 40 || ten > 70) boundsOk = false;
    const strike = combat.pirateStrike(10, 0, rng);
    if (strike < 6 || strike > 12) boundsOk = false;
    if (combat.pirateStrike(6, 10, rng) < 1) boundsOk = false; // shields never reduce a hit below 1
  }
  check("laser and pirate damage stay within their ranges", boundsOk);

  // Tribute, bounty, death.
  check("no tribute can be paid under 100 credits", combat.tributeFor(99) === null);
  check("tribute is at least 100", combat.tributeFor(100) === 100 && combat.tributeFor(1000) === 100);
  check("tribute is 10% of larger sums", combat.tributeFor(5000) === 500 && combat.tributeFor(1000000) === 100000);
  let bountyOk = true;
  for (let i = 0; i < samples; i++) {
    const b1 = combat.bountyFor(1, rng);
    const b4 = combat.bountyFor(4, rng);
    if (b1 < 150 || b1 > 300 || b4 < 600 || b4 > 1200) bountyOk = false;
  }
  check("bounties scale with the pirate's level", bountyOk);
  check("a quarter of your credits are lost on death", combat.creditsLostOnDeath(1000) === 250);

  // Frequencies of the chance-based outcomes.
  const big = 20000;
  let salvaged = 0;
  let salvageOk = true;
  let fled = 0;
  let accepted = 0;
  for (let i = 0; i < big; i++) {
    const s = combat.salvageRoll(rng);
    if (s) {
      salvaged++;
      if (s.qty < 5 || s.qty > 15 || s.commodity < 0 || s.commodity > 2) salvageOk = false;
    }
    if (combat.fleeSucceeds(rng)) fled++;
    if (combat.tributeAccepted(rng)) accepted++;
  }
  check("salvage turns up about 25% of the time", salvaged / big > 0.22 && salvaged / big < 0.28, String(salvaged / big));
  check("salvage is 5-15 units of a real commodity", salvageOk);
  check("fleeing works about 40% of the time", fled / big > 0.37 && fled / big < 0.43, String(fled / big));
  check("tribute is accepted about 85% of the time", accepted / big > 0.82 && accepted / big < 0.88, String(accepted / big));

  // Balance: win rates of fights to the death, by loadout and pirate level.
  const winRate = (lasers: number, shields: number, hull: number, q: number): number => {
    let wins = 0;
    for (let i = 0; i < samples; i++) {
      if (combat.simulateFight(lasers, shields, hull, combat.makePirate(q, rng), rng).won) wins++;
    }
    return wins / samples;
  };
  const loadouts: Array<[string, number, number, number]> = [
    ["starting ship (lasers 2, hull 100)", 2, 0, 100],
    ["lasers 5", 5, 0, 100],
    ["lasers 5, shields 4, hull 150", 5, 4, 150],
    ["lasers 8, shields 7, hull 200", 8, 7, 200],
    ["maxed (lasers 10, shields 10, hull 225)", 10, 10, 225],
  ];
  console.log("\nPirate win rates (fight to the death, no fleeing or paying):");
  console.log("                                          Alpha  Beta  Gamma  Delta");
  const table = new Map<string, number[]>();
  for (const [name, lasers, shields, hull] of loadouts) {
    const rates = [0, 1, 2, 3].map((q) => winRate(lasers, shields, hull, q));
    table.set(name, rates);
    console.log(`  ${name.padEnd(40)} ${rates.map((r) => (r * 100).toFixed(0).padStart(4) + "%").join(" ")}`);
  }
  const starting = table.get(loadouts[0][0]) as number[];
  const maxed = table.get(loadouts[4][0]) as number[];
  check("the starting ship usually beats an Alpha pirate", starting[0] >= 0.85, String(starting[0]));
  check("the starting ship is no match for a Delta pirate", starting[3] <= 0.1, String(starting[3]));
  check("the starting ship finds Beta a real risk", starting[1] > 0.2 && starting[1] < 0.9, String(starting[1]));
  check("a maxed ship beats even a Delta pirate", maxed[3] >= 0.95, String(maxed[3]));
  check("pirates get harder with each quadrant", starting[0] >= starting[1] - 0.02 && starting[1] >= starting[2] - 0.02 && starting[2] >= starting[3] - 0.02);
  check("better lasers win more often", (table.get(loadouts[1][0]) as number[])[1] > starting[1] + 0.2);
}

// ------------------------------------------------------------------- Planets

{
  for (const seed of SEEDS) {
    const tag = `seed ${seed}: `;
    const list = planets.generatePlanets(seed);
    const total = QC.planets.perQuadrant * QC.quadrantNames.length;
    check(tag + `${total} planets`, list.length === total, String(list.length));
    check(tag + "planets are in distinct sectors", new Set(list.map((p) => p.sectorId)).size === list.length);
    check(
      tag + "no planet is at a starbase",
      list.every((p) => !(QC.starbaseSectors as readonly number[]).includes(p.sectorId))
    );
    check(tag + "richness within range", list.every((p) => p.richness >= QC.planets.richnessMin && p.richness <= QC.planets.richnessMax));
    check(tag + "planets come back sorted", list.every((p, i) => i === 0 || list[i - 1].sectorId < p.sectorId));
    for (let q = 0; q < QC.quadrantNames.length; q++) {
      const here = list.filter((p) => quadrantOf(p.sectorId) === q);
      check(tag + `quadrant ${q} has ${QC.planets.perQuadrant} planets`, here.length === QC.planets.perQuadrant, String(here.length));
      for (let kind = 0; kind < 3; kind++) {
        check(tag + `quadrant ${q} has at least 3 ${QC.planets.typeNames[kind]}s`, here.filter((p) => p.kind === kind).length >= 3);
      }
    }
    check(tag + "same seed gives the same planets", JSON.stringify(planets.generatePlanets(seed)) === JSON.stringify(list));
  }
  check(
    "different galaxy seeds give different planets",
    JSON.stringify(planets.generatePlanets(1)) !== JSON.stringify(planets.generatePlanets(2))
  );

  // Production.
  check("a level-1 Ice World at richness 100 makes 30 Fuel Cells a day", planets.dailyOutput(0, 1, 100) === 30);
  check("a level-1 Metal World makes 10 Alloys", planets.dailyOutput(1, 1, 100) === 10);
  check("a level-1 Industrial World makes 4 Tech Parts", planets.dailyOutput(2, 1, 100) === 4);
  check("richness scales the yield", planets.dailyOutput(0, 1, 120) === 36 && planets.dailyOutput(0, 1, 80) === 24);
  check("level scales the yield", planets.dailyOutput(1, 5, 100) === 50);
  for (let kind = 0; kind < 3; kind++) {
    const value = planets.dailyOutput(kind, 1, 100) * COMMODITIES[kind].base;
    check(`${QC.planets.typeNames[kind]}: a level-1 colony makes about 600 credits a day`, value === 600, String(value));
    check(`${QC.planets.typeNames[kind]}: the claim pays for itself within 3 weeks`, QC.planets.claimCost / value < 21);
  }

  // Stockpile.
  check("storage is 500 a level", planets.storageCap(1) === 500 && planets.storageCap(5) === 2500);
  check("no days, no production", planets.stockAfter(10, 0, 1, 100, 0) === 10);
  check("three days of production add up", planets.stockAfter(10, 0, 1, 100, 3) === 100);
  check("the stockpile stops at the cap", planets.stockAfter(400, 0, 1, 100, 100) === 500);
  check("an unowned planet (level 0) makes nothing", planets.stockAfter(0, 0, 0, 100, 50) === 0);
  check("a clock running backwards changes nothing", planets.stockAfter(10, 0, 1, 100, -3) === 10);

  // Upgrades.
  check("level 1 -> 2 costs 4,000", planets.levelUpCost(1) === 4000);
  check("level 4 -> 5 costs 16,000", planets.levelUpCost(4) === 16000);
  check("level 5 cannot be upgraded", planets.levelUpCost(5) === null);
}

// -------------------------------------------------- Stage 3b: raids and defense

{
  check("Alpha colonies are raided on 2% of days", approx(planets.raidChance(0, 0), 0.02, 1e-9));
  check("Delta colonies are raided on 12% of days", approx(planets.raidChance(3, 0), 0.12, 1e-9));
  check(
    "each defense level removes 20% of the chance",
    approx(planets.raidChance(3, 1), 0.096, 1e-9) && approx(planets.raidChance(3, 2), 0.072, 1e-9)
  );
  check("defense 5 is immune", approx(planets.raidChance(3, 5), 0, 1e-12));
  check("the raid chance never goes negative", planets.raidChance(3, 9) === 0);
  check(
    "defense costs 1,500 x (level + 1), then stops",
    planets.defenseCost(0) === 1500 && planets.defenseCost(1) === 3000 && planets.defenseCost(4) === 7500 && planets.defenseCost(5) === null
  );

  const never = (): number => 0.999999; // never below the chance: no raids
  const always = (): number => 0; //       always below it: a raid every day

  {
    const r = planets.replayDays(10, 0, 1, 100, 3, 0, 3, never);
    check("with no raids, replay is plain production", r.stock === 100 && r.raids === 0 && r.lost === 0, JSON.stringify(r));
  }
  {
    // 30 units a day, a raid each day takes half: 30->15, 45->23, 53->27.
    const r = planets.replayDays(0, 0, 1, 100, 0, 0, 3, always);
    check("a raid each day halves the stockpile each time", r.stock === 27 && r.raids === 3 && r.lost === 63, JSON.stringify(r));
  }
  {
    const r = planets.replayDays(0, 0, 1, 100, 3, 5, 10, always);
    check("defense 5 is never raided, even with the worst luck", r.raids === 0 && r.stock === 300, JSON.stringify(r));
  }
  check("an unowned planet is left alone", planets.replayDays(5, 0, 0, 100, 3, 0, 50, always).stock === 5);
  check("no days, nothing changes", planets.replayDays(5, 0, 1, 100, 3, 0, 0, always).stock === 5);
  {
    const r = planets.replayDays(0, 0, 1, 100, 0, 0, 1000, always);
    check("a long absence rolls only the last 14 days", r.raids === 14 && r.stock >= 0 && r.stock <= 500, JSON.stringify(r));
  }

  // Fuzz: the invariants hold for any colony and any luck.
  {
    const rng = mulberry32(31337);
    let ok = true;
    for (let i = 0; i < 4000; i++) {
      const level = 1 + Math.floor(rng() * 5);
      const defense = Math.floor(rng() * 6);
      const quadrant = Math.floor(rng() * 4);
      const days = Math.floor(rng() * 40);
      const start = Math.floor(rng() * planets.storageCap(level));
      const r = planets.replayDays(start, Math.floor(rng() * 3), level, 80 + Math.floor(rng() * 41), quadrant, defense, days, rng);
      if (r.stock < 0 || r.stock > planets.storageCap(level)) ok = false;
      if (r.raids > Math.min(days, 14) || r.lost < 0) ok = false;
      if (defense === 5 && r.raids !== 0) ok = false;
    }
    check("replay always leaves a valid stockpile and a sensible report", ok);
  }

  // Frequencies: a Delta colony over a fortnight, with and without defense.
  {
    const rng = mulberry32(99);
    const mean = (defense: number): number => {
      let total = 0;
      for (let i = 0; i < 5000; i++) total += planets.replayDays(0, 0, 3, 100, 3, defense, 14, rng).raids;
      return total / 5000;
    };
    const bare = mean(0);
    const guarded = mean(3);
    check("undefended Delta colonies are raided about 1.7 times a fortnight", bare > 1.5 && bare < 1.86, bare.toFixed(2));
    check("defense 3 cuts that to about 0.7", guarded > 0.55 && guarded < 0.85, guarded.toFixed(2));
    check("more defense, fewer raids", guarded < bare);
  }
}

// ------------------------------------------- Stage 4: galactic events and seasons

{
  const tag = "events: ";
  const seed = 424242;
  const DAYS = 20000;

  check(
    tag + "the same day always gives the same event",
    JSON.stringify(events.eventStartingOn(seed, 20000)) === JSON.stringify(events.eventStartingOn(seed, 20000))
  );

  let started = 0;
  let shapeOk = true;
  const byKind = new Map<string, number>();
  const byQuadrant = [0, 0, 0, 0];
  for (let day = 1; day <= DAYS; day++) {
    const e = events.eventStartingOn(seed, day);
    if (!e) continue;
    started++;
    byKind.set(e.kind, (byKind.get(e.kind) ?? 0) + 1);
    byQuadrant[e.quadrant]++;
    const kind = QC.events.kinds.find((k) => k.id === e.kind);
    if (!kind || e.days < kind.minDays || e.days > kind.maxDays) shapeOk = false;
    const priced = e.kind === "shortage" || e.kind === "glut";
    if (priced ? e.commodity === null || e.commodity < 0 || e.commodity > 2 : e.commodity !== null) shapeOk = false;
    if (e.startDay !== day || e.quadrant < 0 || e.quadrant > 3) shapeOk = false;
  }
  check(tag + "about 60% of days start an event", started / DAYS > 0.57 && started / DAYS < 0.63, (started / DAYS).toFixed(3));
  check(tag + "every event has a valid shape (kind, length, quadrant, commodity)", shapeOk);
  const totalWeight = QC.events.kinds.reduce((sum, k) => sum + k.weight, 0);
  for (const k of QC.events.kinds) {
    const share = (byKind.get(k.id) ?? 0) / started;
    check(tag + `${k.id} turns up about as often as its weight says`, Math.abs(share - k.weight / totalWeight) < 0.02, share.toFixed(3));
  }
  for (let q = 0; q < 4; q++) {
    check(tag + `quadrant ${q} gets about a quarter of the events`, Math.abs(byQuadrant[q] / started - 0.25) < 0.02, (byQuadrant[q] / started).toFixed(3));
  }
  {
    const history = (s: number): string =>
      JSON.stringify(Array.from({ length: 200 }, (_, i) => events.eventStartingOn(s, i + 1)));
    check(tag + "different galaxies get different histories", history(1) !== history(2));
  }

  // What is in force on a day matches a brute-force look at recent starts.
  {
    let activeOk = true;
    let maxActive = 0;
    for (let day = 100; day <= 3100; day++) {
      const active = events.activeEvents(seed, day);
      maxActive = Math.max(maxActive, active.length);
      const expected: events.GalacticEvent[] = [];
      for (let d = day - 10; d <= day; d++) {
        const e = events.eventStartingOn(seed, d);
        if (e && events.endDay(e) >= day) expected.push(e);
      }
      if (JSON.stringify(expected) !== JSON.stringify(active)) activeOk = false;
      for (const e of active) if (e.startDay > day || events.endDay(e) < day) activeOk = false;
    }
    check(tag + "the active list is exactly the events still running", activeOk);
    check(tag + "never more than four events at once", maxActive <= 4, String(maxActive));

    let recentOk = true;
    for (let day = 100; day <= 600; day++) {
      const recent = events.recentEvents(seed, day, 4);
      if (recent.length > 4) recentOk = false;
      for (let i = 0; i < recent.length; i++) {
        if (events.endDay(recent[i]) >= day) recentOk = false;
        if (i > 0 && events.endDay(recent[i - 1]) < events.endDay(recent[i])) recentOk = false;
      }
    }
    check(tag + "recent events have ended and come most recent first", recentOk);
  }

  // The effects.
  const shortage: events.GalacticEvent = { startDay: 10, kind: "shortage", quadrant: 1, commodity: 1, days: 3 };
  const glut: events.GalacticEvent = { startDay: 10, kind: "glut", quadrant: 1, commodity: 2, days: 3 };
  const boom: events.GalacticEvent = { startDay: 10, kind: "boom", quadrant: 1, commodity: null, days: 3 };
  const slump: events.GalacticEvent = { startDay: 10, kind: "slump", quadrant: 2, commodity: null, days: 3 };
  const blockade: events.GalacticEvent = { startDay: 10, kind: "blockade", quadrant: 2, commodity: null, days: 2 };
  const surge: events.GalacticEvent = { startDay: 10, kind: "surge", quadrant: 3, commodity: null, days: 3 };
  const sweep: events.GalacticEvent = { startDay: 10, kind: "sweep", quadrant: 3, commodity: null, days: 3 };

  check(tag + "no events, no price change", events.priceMultiplier([], 1, 1) === 1);
  check(tag + "a shortage raises only that commodity, only there",
    approx(events.priceMultiplier([shortage], 1, 1), 1.3, 1e-9) &&
      events.priceMultiplier([shortage], 1, 0) === 1 &&
      events.priceMultiplier([shortage], 0, 1) === 1);
  check(tag + "a glut cuts that commodity's price", approx(events.priceMultiplier([glut], 1, 2), 0.75, 1e-9));
  check(tag + "a boom raises every commodity in its quadrant",
    [0, 1, 2].every((c) => approx(events.priceMultiplier([boom], 1, c), 1.12, 1e-9)) && events.priceMultiplier([boom], 0, 0) === 1);
  check(tag + "a slump cuts them", approx(events.priceMultiplier([slump], 2, 0), 0.88, 1e-9));
  check(tag + "events stack", approx(events.priceMultiplier([shortage, boom], 1, 1), 1.3 * 1.12, 1e-9));
  check(tag + "blockades and pirate events leave prices alone", events.priceMultiplier([blockade, surge, sweep], 2, 1) === 1);

  check(tag + "a blockade makes entering that quadrant cost 2 turns", events.jumpTurnCost([blockade], 1, 2) === 2);
  check(tag + "...but not moving about inside it, or leaving it",
    events.jumpTurnCost([blockade], 2, 2) === 1 && events.jumpTurnCost([blockade], 2, 1) === 1);
  check(tag + "...and not entering other quadrants", events.jumpTurnCost([blockade], 0, 1) === 1);
  check(tag + "no blockade, 1 turn", events.jumpTurnCost([], 0, 1) === 1);

  check(tag + "a pirate surge raises the encounter chance", approx(events.encounterMultiplier([surge], 3), 1.6, 1e-9));
  check(tag + "a patrol sweep lowers it", approx(events.encounterMultiplier([sweep], 3), 0.4, 1e-9));
  check(tag + "both together multiply", approx(events.encounterMultiplier([surge, sweep], 3), 0.64, 1e-9));
  check(tag + "other quadrants are unaffected", events.encounterMultiplier([surge], 0) === 1);

  {
    const text = events.describeEvent(shortage, 11);
    check(tag + "the news names the quadrant, the goods and the time left",
      text.includes("Beta Quadrant") && text.includes("Alloys") && text.includes("2 days left"), text);
    check(tag + "an ended event says how long ago", events.describeEvent(shortage, 13).includes("ended 1 day ago"));
  }
}

{
  const tag = "seasons: ";
  check(tag + "the epoch day is a Monday", new Date(QC.seasons.epochDay * 86400000).getUTCDay() === 1);
  check(tag + "the first season runs days 4 to 31",
    seasons.seasonOf(4) === 0 && seasons.seasonOf(31) === 0 && seasons.seasonOf(32) === 1 && seasons.seasonOf(3) === -1);
  check(tag + "a season is 28 days", seasons.seasonEndDay(5) - seasons.seasonStartDay(5) + 1 === 28);
  check(tag + "days left counts today", seasons.daysLeft(4) === 28 && seasons.daysLeft(31) === 1 && seasons.daysLeft(32) === 28);
  {
    let mondays = true;
    for (let s = 650; s < 760; s++) {
      if (new Date(seasons.seasonStartDay(s) * 86400000).getUTCDay() !== 1) mondays = false;
    }
    check(tag + "every season starts on a Monday", mondays);
  }
  {
    let consistent = true;
    for (let day = 19000; day < 21000; day++) {
      const s = seasons.seasonOf(day);
      if (day < seasons.seasonStartDay(s) || day > seasons.seasonEndDay(s)) consistent = false;
    }
    check(tag + "every day falls inside its own season", consistent);
  }

  check(tag + "no scores, no winners", seasons.rankSeason([]).length === 0);
  {
    const r = seasons.rankSeason([
      { userId: 1, gain: 100 },
      { userId: 2, gain: 500 },
      { userId: 3, gain: 300 },
      { userId: 4, gain: 50 },
    ]);
    check(tag + "the top three win, best first, with the prizes",
      r.length === 3 &&
        r[0].userId === 2 && r[0].place === 1 && r[0].prize === 10000 &&
        r[1].userId === 3 && r[1].place === 2 && r[1].prize === 5000 &&
        r[2].userId === 1 && r[2].place === 3 && r[2].prize === 2500, JSON.stringify(r));
  }
  {
    const r = seasons.rankSeason([
      { userId: 5, gain: 100 },
      { userId: 2, gain: 100 },
    ]);
    check(tag + "a tie goes to the earlier account", r[0].userId === 2 && r[1].userId === 5);
  }
  check(tag + "zero and negative gains win nothing", seasons.rankSeason([{ userId: 1, gain: 0 }, { userId: 2, gain: -50 }]).length === 0);
  check(tag + "fewer than three winners is fine", seasons.rankSeason([{ userId: 9, gain: 10 }]).length === 1);
}

console.log(`\n${checks} checks, ${failures} failed.`);
if (failures > 0) process.exitCode = 1;
else console.log("All Quadrant Conflict pure-logic checks passed.");
