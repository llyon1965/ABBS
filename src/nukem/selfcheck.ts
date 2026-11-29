// NUKEM! - self-check of the pure rules (run: npm run nk-check). No database and
// no server: it exercises the economy, the purchases, the missile, sabotage and
// propaganda maths, the random events and - above all - the SAFEGUARDS (the
// eligibility rules, the daily caps and the floor under every population). It
// exits non-zero if anything is wrong. It cannot test the database layer (the
// shields being set, the knockout and campaign flow) or the screens; those are in
// the manual test list.

import { mulberry32 } from "../quadrant/universe";
import * as e from "./engine";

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
const constant =
  (v: number): e.Rng =>
  () =>
    v;
const rng = mulberry32(1234);

// ---------------------------------------------------------------- the world
{
  check("twenty nations", e.NATIONS.length === 20);
  check("every nation has its own name", new Set(e.NATIONS.map((n) => n.name)).size === 20);
  check("five nations to each of four blocs",
    [0, 1, 2, 3].every((b) => e.NATIONS.filter((n) => n.bloc === b).length === 5) && e.BLOCS.length === 4);
  const real = ["America", "England", "Germany", "Canada", "Italy", "Russia", "Poland", "Cuba", "China", "Australia", "Sweden", "Israel", "Japan", "Africa", "Iran", "Egypt", "Iraq", "Libya", "Lebanon"];
  check("no real nation is used", e.NATIONS.every((n) => !real.some((r) => n.name.includes(r))));

  const f = e.freshCountry();
  check("a fresh nation: 75 million people, $25 million, fair tax, morale 16, 6 moves",
    f.population === 75 && f.money === 25 && f.tax === 2 && f.morale === 16 && f.moves === 6);
  check("...and nothing else", f.missiles + f.plutonium + f.electronics + f.delivery + f.spies + f.sabasnoops + f.technicians + f.reactors + f.virus + f.interceptors + f.traps + f.knockouts === 0);

  check("the safeguard numbers are the approved ones",
    e.RULES.floor === 15 && e.RULES.knockoutShieldHours === 48 && e.RULES.newcomerShieldDays === 3 &&
      e.RULES.dormantDays === 5 && e.RULES.hostilePerDay === 3 && e.RULES.lossShareCap === 0.4 && e.RULES.knockoutsToWin === 10);
}

// -------------------------------------------------------------- the economy
{
  check("tax income is population x rate / 9", e.taxIncome(75, 1) === 8 && e.taxIncome(75, 2) === 16 && e.taxIncome(75, 3) === 25 && e.taxIncome(75, 4) === 33);
  check("tax morale: low +1, fair 0, high -1, squeeze -2", [1, 2, 3, 4].map(e.taxMorale).join() === "1,0,-1,-2");
  check("the social minimum is 10% of the people, limited by the money", e.minimumSocial(75, 100) === 7 && e.minimumSocial(75, 5) === 5);

  const c = e.freshCountry();
  const ok = e.applyBudget(c, { tax: 2, social: 7, defense: 20 });
  check("a normal budget: money 41, social 7, defense 20, propaganda 14", ok.ok && ok.country.dbud === 20 && ok.country.pbud === 14 && ok.country.money === 0 && ok.country.morale === 16, JSON.stringify(ok));

  const morale = (plan: e.BudgetPlan): number => {
    const r = e.applyBudget(c, plan);
    return r.ok ? r.country.morale : NaN;
  };
  check("social programs of nothing cost 2 morale", morale({ tax: 2, social: 0, defense: 0 }) === 14);
  check("under 90% of the minimum costs 1 morale", morale({ tax: 2, social: 4, defense: 0 }) === 15);
  check("over the minimum adds a tenth of the excess", morale({ tax: 2, social: 17, defense: 0 }) === 17);
  check("a squeeze tax costs 2 morale, a low one gains 1", morale({ tax: 4, social: 7, defense: 0 }) === 14 && morale({ tax: 1, social: 7, defense: 0 }) === 17);

  check("more social spending than money is refused", !e.applyBudget(c, { tax: 2, social: 100, defense: 0 }).ok);
  check("more defense than is left is refused", !e.applyBudget(c, { tax: 2, social: 7, defense: 35 }).ok);
  check("a tax rate must be 1-4", !e.applyBudget(c, { tax: 5, social: 7, defense: 0 }).ok && !e.applyBudget(c, { tax: 0, social: 7, defense: 0 }).ok);
  check("amounts must be whole and not negative", !e.applyBudget(c, { tax: 2, social: 7.5, defense: 0 }).ok && !e.applyBudget(c, { tax: 2, social: -1, defense: 0 }).ok);
  check("the budget never creates money", (() => {
    const r = e.applyBudget(c, { tax: 3, social: 9, defense: 11 });
    return r.ok && r.country.dbud + r.country.pbud + 9 === 25 + e.taxIncome(75, 3);
  })());

  check("morale under 1 means revolution", e.revolutionDue({ ...c, morale: 0.9 }) && !e.revolutionDue({ ...c, morale: 1 }));
  const rev = e.applyRevolution({ ...c, morale: 0, missiles: 5, electronics: 4, interceptors: 3, delivery: 2, reactors: 1, plutonium: 9, spies: 3, tax: 4 }, constant(0));
  check("a revolution wipes the arsenal and restores order",
    rev.country.missiles === 0 && rev.country.electronics === 0 && rev.country.interceptors === 0 && rev.country.delivery === 0 &&
      rev.country.reactors === 0 && rev.country.tax === 2 && rev.country.morale === 13);
  check("...but plutonium and spies survive", rev.country.plutonium === 9 && rev.country.spies === 3);
  check("...and the people never fall below the floor", rev.country.population === e.RULES.floor);
  check("the people can also be left alone by luck", e.applyRevolution(c, constant(0.99)).country.population === 75);

  check("the states of the union", [0.5, 5, 10, 20, 30].map(e.moraleBand).join() === "PANIC!!!,Red,Yellow,Green,Blue!");
}

// ---------------------------------------------------------------- purchases
{
  const c = { ...e.freshCountry(), dbud: 100 };
  const r = e.buyItem(c, "plutonium", 10);
  check("buying plutonium costs 7 each", r.ok && r.country.plutonium === 10 && r.country.dbud === 30);
  check("the seven prices", e.ITEMS.map((i) => i.cost).join() === "7,4,3,30,5,8,10");
  check("each purchase adds to the right store",
    e.ITEMS.every((item) => {
      const b = e.buyItem(c, item.key, 1);
      return b.ok && b.country[item.field] === 1 && b.country.dbud === 100 - item.cost;
    }));
  check("maxBuy is the budget divided by the price", e.maxBuy(c, "reactor") === 3 && e.maxBuy(c, "plutonium") === 14);
  check("buying more than the budget allows is refused", !e.buyItem(c, "reactor", 4).ok && !e.buyItem(c, "reactor", 0).ok && !e.buyItem(c, "reactor", 1.5).ok);

  const arms = { ...e.freshCountry(), plutonium: 5, electronics: 4, delivery: 6, technicians: 3 };
  check("missiles are limited by the scarcest part", e.assembleLimit(arms) === 3);
  const built = e.assemble(arms, 3);
  check("assembling uses the parts but not the technicians",
    built.ok && built.country.missiles === 3 && built.country.plutonium === 2 && built.country.electronics === 1 && built.country.delivery === 3 && built.country.technicians === 3);
  check("you cannot assemble more than the limit", !e.assemble(arms, 4).ok && !e.assemble(arms, 0).ok);
}

// ----------------------------------------------------------------- the implement phase
{
  const base = { ...e.freshCountry(), reactors: 2, plutonium: 5 };
  check("a normal startup can fail", e.startReactors(base, "normal", constant(0)).country.plutonium === 5);
  check("...and otherwise gives 1 lb per reactor", e.startReactors(base, "normal", constant(0.99)).country.plutonium === 7);

  const boom = e.startReactors(base, "broke", constant(0));
  check("going for broke can explode a reactor (killing people)", boom.country.reactors === 1 && boom.country.population === 74, `${boom.country.reactors}/${boom.country.population}`);
  check("...or give the normal 1 lb", e.startReactors(base, "broke", constant(0.5)).country.plutonium === 7);
  check("...or 5 lbs a reactor", e.startReactors(base, "broke", constant(0.99)).country.plutonium === 15);
  check("an explosion cannot drop the people below the floor",
    e.startReactors({ ...base, population: 15 }, "broke", constant(0)).country.population === 15);

  const N = 20000;
  let failed = 0;
  let exploded = 0;
  let jackpot = 0;
  for (let i = 0; i < N; i++) {
    if (e.startReactors(base, "normal", rng).country.plutonium === 5) failed++;
    const b = e.startReactors(base, "broke", rng);
    if (b.country.reactors === 1) exploded++;
    else if (b.country.plutonium === 15) jackpot++;
  }
  check("a normal startup fails about a fifth of the time", approx(failed / N, 0.2, 0.02), (failed / N).toFixed(3));
  check("going for broke explodes a quarter of the time", approx(exploded / N, 0.25, 0.02), (exploded / N).toFixed(3));
  check("...and hits the jackpot a quarter of the time", approx(jackpot / N, 0.25, 0.02), (jackpot / N).toFixed(3));

  const conv = e.convert({ ...e.freshCountry(), missiles: 5, traps: 3 }, 2);
  check("converting missiles makes interceptors and removes traps", conv.ok && conv.country.missiles === 3 && conv.country.interceptors === 2 && conv.country.traps === 1);
  check("conversion never leaves negative traps", (() => { const r = e.convert({ ...e.freshCountry(), missiles: 5, traps: 1 }, 4); return r.ok && r.country.traps === 0; })());
  check("you cannot convert more missiles than you have", !e.convert({ ...e.freshCountry(), missiles: 2 }, 3).ok);

  check("clearing traps needs a technician", !e.clearTraps({ ...e.freshCountry(), traps: 2, sabasnoops: 2 }).ok);
  const clear = e.clearTraps({ ...e.freshCountry(), technicians: 1, traps: 3, sabasnoops: 2 });
  check("each sabasnoop removes one trap", clear.ok && clear.country.traps === 1 && clear.country.sabasnoops === 0 && clear.lines.includes("Out of sabasnoops!"));
  const clean = e.clearTraps({ ...e.freshCountry(), technicians: 1, traps: 0, sabasnoops: 2 });
  check("with no traps it just says all clear (and keeps the sabasnoops)", clean.ok && clean.country.sabasnoops === 2 && clean.lines[0].startsWith("All clear"));

  check("the more spies, the more a mission reveals (and never nothing)",
    [0, 1, 2, 8, 9, 12].map((n) => e.spyReveals(n).length).join() === "0,1,2,8,8,8" && e.spyReveals(1)[0] === "population");
  let caught = 0;
  let sane = true;
  for (let i = 0; i < N; i++) {
    const k = e.spiesCaught(5, rng);
    if (k > 0) caught++;
    if (k < 0 || k > 5) sane = false;
  }
  check("spies are caught about 19% of the time", approx(caught / N, 0.19, 0.02), (caught / N).toFixed(3));
  check("...losing between one and all of them", sane);
}

// ------------------------------------------------------------ the safeguards
{
  const NOW = 1_700_000_000;
  const DAY = 19675;
  const base: e.TargetFacts = { ruled: true, population: 75, shieldUntil: 0, lastPlayed: NOW, hostileDay: DAY, hostileToday: 0, lostToday: 0, lossCap: 30 };
  const why = (over: Partial<e.TargetFacts>): string | null => e.eligibility({ ...base, ...over }, NOW, DAY);

  check("an ordinary active nation can be attacked", why({}) === null);
  check("S6: a nation with no ruler cannot", (why({ ruled: false }) ?? "").includes("no ruler"));
  check("S2/S3: a shielded nation cannot", (why({ shieldUntil: NOW + 10 }) ?? "").includes("shield"));
  check("...but an expired shield does not protect", why({ shieldUntil: NOW - 1 }) === null && why({ shieldUntil: NOW }) === null);
  check("S4: a ruler away over 5 days is out of reach", (why({ lastPlayed: NOW - 5 * 86400 - 1 }) ?? "").includes("away"));
  check("...exactly 5 days is still reachable", why({ lastPlayed: NOW - 5 * 86400 }) === null);
  check("S1: a nation at the floor has nothing left to take", (why({ population: 15 }) ?? "").includes("lowest") && (why({ population: 10 }) ?? "").includes("lowest"));
  check("S5: three hostile acts a day is the limit", why({ hostileToday: 2 }) === null && (why({ hostileToday: 3 }) ?? "").includes("enough for one day"));
  check("S5: the daily loss cap", (why({ lostToday: 30 }) ?? "").includes("punishment") && why({ lostToday: 29 }) === null);
  check("a new day clears the counters", why({ hostileDay: DAY - 1, hostileToday: 3, lostToday: 30 }) === null);

  check("the loss cap is 40% of the people at the start of the day", e.dayCounters({ ...base, hostileDay: DAY - 1 }, DAY).lossCap === 30 && e.dayCounters({ ...base, hostileDay: DAY - 1, population: 50 }, DAY).lossCap === 20);
  check("the same day keeps the counters", e.dayCounters({ ...base, hostileToday: 2, lostToday: 9 }, DAY).hostileToday === 2 && e.dayCounters({ ...base, hostileToday: 2, lostToday: 9 }, DAY).lostToday === 9);

  check("what a nation can still lose today", e.capLeft(base, DAY) === 30 && e.capLeft({ ...base, lostToday: 25 }, DAY) === 5);
  check("...never more than is above the floor", e.capLeft({ ...base, population: 20 }, DAY) === 5);
  check("...and a new day resets it", e.capLeft({ ...base, lostToday: 30, hostileDay: DAY - 1 }, DAY) === 30);
  check("...and is never negative", e.capLeft({ ...base, lostToday: 40 }, DAY) === 0 && e.capLeft({ ...base, population: 10 }, DAY) === 0);
}

// ----------------------------------------------------------------- missiles
{
  const target = (over: Partial<e.Defenses> = {}): e.Defenses => ({ population: 75, interceptors: 0, traps: 0, ...over });

  const plain = e.volley(3, target(), 100, 75, constant(0.5));
  check("with no defenses a missile does 7 here (two dice of 1-5 plus 2)", plain.casualties === 21 && plain.launched === 3 && plain.target.population === 54, JSON.stringify([plain.casualties, plain.launched]));

  const capped = e.volley(3, target(), 10, 75, constant(0.5));
  check("S5: damage stops at the daily cap, and unfired missiles stay in their silos",
    capped.casualties === 10 && capped.launched === 2 && capped.stoppedByCap && capped.target.population === 65);

  const floored = e.volley(5, target({ population: 18 }), 100, 75, constant(0.5));
  check("S1: a volley can never take a nation below the floor", floored.casualties === 3 && floored.target.population === 15 && floored.launched === 1);

  const caught = e.volley(2, target({ interceptors: 2 }), 100, 75, constant(0.1));
  check("an interceptor that works destroys the missile (and is used up)", caught.casualties === 0 && caught.target.interceptors === 0 && caught.launched === 2);
  const missed = e.volley(1, target({ interceptors: 1 }), 100, 75, constant(0.9));
  check("an interceptor that misses lets the missile through", missed.casualties === 11 && missed.target.interceptors === 0);

  const trap = e.volley(2, target({ traps: 1 }), 100, 75, constant(0.5));
  check("a booby trap blows up the ATTACKER's missile, once", trap.selfCasualties === 3 && trap.target.traps === 0 && trap.casualties === 7 && trap.launched === 2, JSON.stringify([trap.selfCasualties, trap.target.traps, trap.casualties]));
  const both = e.volley(1, target({ traps: 1, interceptors: 1 }), 100, 75, constant(0.5));
  check("a trap acts before an interceptor (which is not used up)", both.target.interceptors === 1 && both.target.traps === 0);
  check("a trap cannot take the attacker below the floor", e.volley(1, target({ traps: 1 }), 100, 16, constant(0.5)).selfCasualties === 1 && e.volley(1, target({ traps: 1 }), 100, 15, constant(0.5)).selfCasualties === 0);
  check("a target with no room left takes no damage and no missile is fired", (() => { const v = e.volley(3, target(), 0, 75, constant(0.5)); return v.launched === 0 && v.casualties === 0 && v.stoppedByCap; })());

  // Fuzz: the invariants hold for any luck.
  let invariants = true;
  for (let i = 0; i < 4000; i++) {
    const startPop = 16 + Math.floor(rng() * 85);
    const cap = Math.floor(rng() * 40);
    const n = 1 + Math.floor(rng() * 20);
    const t = target({ population: startPop, interceptors: Math.floor(rng() * 6), traps: Math.floor(rng() * 4) });
    const attacker = 15 + Math.floor(rng() * 85);
    const v = e.volley(n, t, cap, attacker, rng);
    if (v.casualties > cap) invariants = false;
    if (v.target.population < e.RULES.floor) invariants = false;
    if (v.casualties !== startPop - v.target.population) invariants = false;
    if (v.launched > n || v.launched < 0) invariants = false;
    if (v.selfCasualties < 0 || v.selfCasualties > attacker - e.RULES.floor) invariants = false;
    if (v.target.traps < 0 || v.target.interceptors < 0 || v.target.traps > t.traps || v.target.interceptors > t.interceptors) invariants = false;
  }
  check("fuzz: a volley never exceeds the cap, never goes under the floor, never invents damage", invariants);

  let total = 0;
  let lo = Infinity;
  let hi = -Infinity;
  const M = 20000;
  for (let i = 0; i < M; i++) {
    const v = e.volley(1, target(), 1000, 75, rng);
    total += v.casualties;
    lo = Math.min(lo, v.casualties);
    hi = Math.max(hi, v.casualties);
  }
  check("a missile kills 2 to 11 million, about 6.5 on average", lo === 2 && hi === 11 && approx(total / M, 6.5, 0.15), `${lo}-${hi} mean ${(total / M).toFixed(2)}`);

  let won = 0;
  let trapped = 0;
  for (let i = 0; i < M; i++) {
    won += e.propagandaRoll(1, rng);
    trapped += e.sabotageRoll(1, rng).trapped;
  }
  check("propaganda works 57% of the time", approx(won / M, 0.57, 0.02), (won / M).toFixed(3));
  check("a spy booby-traps a missile 60% of the time", approx(trapped / M, 0.6, 0.02), (trapped / M).toFixed(3));
  const sab = e.sabotageRoll(7, rng);
  check("every spy either traps a missile or is lost", sab.trapped + sab.lost === 7);
}

// ------------------------------------------------------------ random events
{
  const M = 20000;
  const seen = new Set<number>();
  let none = 0;
  for (let i = 0; i < M; i++) {
    const ev = e.rollEvent(rng);
    if (ev === null) none++;
    else seen.add(ev);
  }
  check("half of all moves have no event", approx(none / M, 0.5, 0.02), (none / M).toFixed(3));
  check("all ten events can happen (the original's tenth never could)", seen.size === 10 && [...seen].every((v) => v >= 1 && v <= 10));
  check("a high roll means no event, a low roll picks one", e.rollEvent(constant(0.9)) === null && e.rollEvent(constant(0.1)) === 2);

  const c = { ...e.freshCountry(), moves: 3, missiles: 2, pbud: 4 };
  check("event 1: a peace summit uses a turn (never below 0)", e.applyEvent(c, 1).country.moves === 2 && e.applyEvent({ ...c, moves: 0 }, 1).country.moves === 0);
  check("event 2: anti-nukers steal a missile (never below 0)", e.applyEvent(c, 2).country.missiles === 1 && e.applyEvent({ ...c, missiles: 0 }, 2).country.missiles === 0);
  check("event 3: morale soars (+2)", e.applyEvent(c, 3).country.morale === 18);
  check("event 4: a super-spy steals a missile for you", e.applyEvent(c, 4).country.missiles === 3);
  check("event 5: a virus strikes for 4 moves", e.applyEvent(c, 5).country.virus === 4);
  check("...but an infected nation just has a summit instead", e.applyEvent({ ...c, virus: 2 }, 5).country.virus === 2 && e.applyEvent({ ...c, virus: 2 }, 5).country.moves === 2);
  check("event 6: a recession costs 1 morale", e.applyEvent(c, 6).country.morale === 15);
  check("event 7: a super computer gives a move", e.applyEvent(c, 7).country.moves === 4);
  check("event 8: 10 million defect to you", e.applyEvent(c, 8).country.population === 85);
  check("event 9: the stock market adds 20 to the propaganda budget", e.applyEvent(c, 9).country.pbud === 24);
  check("event 10: UFOs take 10 million, but never below the floor", e.applyEvent(c, 10).country.population === 65 && e.applyEvent({ ...c, population: 20 }, 10).country.population === 15 && e.applyEvent({ ...c, population: 15 }, 10).country.population === 15);

  const v4 = e.virusTick({ ...e.freshCountry(), virus: 4 });
  check("a virus costs 1 million and 1 morale a move, and counts down", v4.country.virus === 3 && v4.country.population === 74 && v4.country.morale === 15 && !v4.offer);
  const v1 = e.virusTick({ ...e.freshCountry(), virus: 1 });
  check("on its last move it can be passed on", v1.offer && v1.country.virus === 1);
  check("no virus, nothing happens", !e.virusTick(e.freshCountry()).offer && e.virusTick(e.freshCountry()).lines.length === 0);
  check("a virus cannot take a nation under the floor", e.virusTick({ ...e.freshCountry(), virus: 4, population: 15 }).country.population === 15);

  const closed = e.closeMove({ ...e.freshCountry(), dbud: 5, pbud: 7, missiles: -3, moves: -1, sabasnoops: -2 });
  check("closing a move carries over what is left of both budgets", closed.money === 12 && closed.dbud === 0 && closed.pbud === 0);
  check("...and clears any negatives", closed.missiles === 0 && closed.moves === 0 && closed.sabasnoops === 0);
}

// ----------------------------------------------------- a whole move, fuzzed
{
  let ok = true;
  for (let i = 0; i < 3000; i++) {
    let c = e.freshCountry();
    const plan: e.BudgetPlan = { tax: 1 + Math.floor(rng() * 4), social: Math.floor(rng() * 20), defense: Math.floor(rng() * 40) };
    const b = e.applyBudget(c, plan);
    if (!b.ok) continue;
    c = b.country;
    for (let k = 0; k < 6; k++) {
      const item = e.ITEMS[Math.floor(rng() * e.ITEMS.length)];
      const r = e.buyItem(c, item.key, 1 + Math.floor(rng() * 4));
      if (r.ok) c = r.country;
    }
    const a = e.assemble(c, 1 + Math.floor(rng() * 3));
    if (a.ok) c = a.country;
    if (c.reactors > 0) c = e.startReactors(c, rng() < 0.5 ? "normal" : "broke", rng).country;
    const cv = e.convert(c, 1 + Math.floor(rng() * 2));
    if (cv.ok) c = cv.country;
    c = e.closeMove(c);
    for (const v of Object.values(c)) if (!(v >= 0) || !Number.isFinite(v)) ok = false;
    if (c.population < e.RULES.floor) ok = false;
  }
  check("fuzz: no sequence of budget, purchases and implement actions makes a number negative or drops the people under the floor", ok);
}

console.log(`\n${checks} checks, ${failures} failed.`);
if (failures > 0) process.exitCode = 1;
else console.log("All NUKEM! pure-logic checks passed.");
