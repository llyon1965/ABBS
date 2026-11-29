// NUKEM! - the rules (design doc NUKEM_DESIGN.md). PURE: no database, no I/O,
// no clock (times are passed in), every random draw from an injected generator
// so the self-check can run thousands of moves.
//
// Ported from GAMES_128_12.bas (lines 50000-54700). The economy, the purchases,
// the missile, sabotage and propaganda maths and the random events follow the
// original; the SAFEGUARDS (shields, dormancy, daily caps, a floor under every
// nation's population, knockouts instead of elimination) are what the user
// approved for this player-versus-player game.

export type Rng = () => number;
const pick = (rng: Rng, n: number): number => Math.floor(rng() * n);
/** Morale is fractional (the original added tenths); keep it free of float noise. */
const tenths = (x: number): number => Math.round(x * 10) / 10;

// -------------------------------------------------------------------- rules

export const RULES = {
  startPopulation: 75,
  startMoney: 25,
  startTax: 2,
  startMorale: 16,
  /** Moves a ruler gets each UTC day. */
  movesPerDay: 6,
  /** No nation's population ever falls below this (safeguard S1). */
  floor: 15,
  /** A knocked-out nation cannot be attacked for this long (S2). */
  knockoutShieldHours: 48,
  /** A new ruler cannot be attacked for this long (S3). */
  newcomerShieldDays: 3,
  /** A ruler away longer than this cannot be attacked (S4). */
  dormantDays: 5,
  /** A seat whose ruler has been away this long may be taken by someone else. */
  reclaimDays: 30,
  /** Hostile actions one nation may suffer a UTC day, from everybody (S5). */
  hostilePerDay: 3,
  /** The share of its people a nation may lose to other members in a UTC day (S5). */
  lossShareCap: 0.4,
  /** Knockouts that win a campaign (S7). */
  knockoutsToWin: 10,
  /** The shield every ruler gets when a new campaign begins. */
  campaignShieldHours: 24,
  /** Original odds. */
  interceptorKills: 0.65,
  spyTrapChance: 0.6,
  propagandaWorks: 0.57,
  spyCaught: 0.19,
  eventChance: 0.5,
  maxPropaganda: 10,
  virusMoves: 4,
} as const;

export const BLOCS = ["Atlantic League", "Eastern Accord", "Neutral Alliance", "Desert Coalition"] as const;

/** Twenty invented nations (the original used real ones), five to a bloc. */
export const NATIONS: Array<{ name: string; bloc: number }> = [
  { name: "Valdoria", bloc: 0 },
  { name: "Brennick", bloc: 0 },
  { name: "Corvane", bloc: 0 },
  { name: "Haldemar", bloc: 0 },
  { name: "Tarsolia", bloc: 0 },
  { name: "Zarkovia", bloc: 1 },
  { name: "Pelinor", bloc: 1 },
  { name: "Draskan", bloc: 1 },
  { name: "Morvhal", bloc: 1 },
  { name: "Quillan", bloc: 1 },
  { name: "Amberlyn", bloc: 2 },
  { name: "Ketterly", bloc: 2 },
  { name: "Norhaven", bloc: 2 },
  { name: "Silvara", bloc: 2 },
  { name: "Marenko", bloc: 2 },
  { name: "Khazral", bloc: 3 },
  { name: "Omrakesh", bloc: 3 },
  { name: "Zephyria", bloc: 3 },
  { name: "Qarathi", bloc: 3 },
  { name: "Sandmere", bloc: 3 },
];

// ------------------------------------------------------------------- a nation

export interface Country {
  /** Millions of people. */
  population: number;
  /** Moves left today. */
  moves: number;
  money: number;
  /** 1 low, 2 fair, 3 high, 4 squeeze. */
  tax: number;
  missiles: number;
  plutonium: number;
  electronics: number;
  delivery: number;
  spies: number;
  sabasnoops: number;
  technicians: number;
  reactors: number;
  /** Moves of super-virus left (0 = none). */
  virus: number;
  interceptors: number;
  morale: number;
  /** Booby-trapped missiles: each blows up an attacker's missile ONCE. */
  traps: number;
  /** Knockouts scored in this campaign. */
  knockouts: number;
  /** The defense and propaganda budgets while a move is in progress. */
  dbud: number;
  pbud: number;
}

export function freshCountry(): Country {
  return {
    population: RULES.startPopulation,
    moves: RULES.movesPerDay,
    money: RULES.startMoney,
    tax: RULES.startTax,
    missiles: 0,
    plutonium: 0,
    electronics: 0,
    delivery: 0,
    spies: 0,
    sabasnoops: 0,
    technicians: 0,
    reactors: 0,
    virus: 0,
    interceptors: 0,
    morale: RULES.startMorale,
    traps: 0,
    knockouts: 0,
    dbud: 0,
    pbud: 0,
  };
}

export const TAX_NAMES = ["", "Low", "Fair", "High", "Squeeze"] as const;

/** The "state of the union" shown in the status (lines 53530-53570). */
export function moraleBand(morale: number): string {
  if (morale < 1) return "PANIC!!!";
  if (morale < 6) return "Red";
  if (morale < 11) return "Yellow";
  if (morale < 21) return "Green";
  return "Blue!";
}

// ---------------------------------------------------------------- the economy

/** Tax income this move: population x rate / 9 (line 50450). */
export function taxIncome(population: number, rate: number): number {
  return Math.floor((population * rate) / 9);
}

/** The morale effect of a tax rate each move (low +1, fair 0, high -1, squeeze -2). */
export function taxMorale(rate: number): number {
  return [0, 1, 0, -1, -2][rate] ?? 0;
}

/** The minimum for social programs: 10% of the population (limited to the money). */
export function minimumSocial(population: number, money: number): number {
  return Math.min(Math.floor(population * 0.1), money);
}

export interface BudgetPlan {
  tax: number;
  social: number;
  defense: number;
}

export type BudgetResult = { ok: true; country: Country; lines: string[] } | { ok: false; reason: string };

/**
 * One move's tax, social programs and defense/propaganda split (lines
 * 50440-50650). Tax income is added at the chosen rate; social spending under
 * 90% of the minimum costs 1 morale, spending nothing costs 2, and spending
 * over the minimum adds a tenth of the excess; whatever the defense budget
 * leaves is the propaganda budget.
 */
export function applyBudget(c: Country, plan: BudgetPlan): BudgetResult {
  const whole = (n: number): boolean => Number.isInteger(n) && n >= 0;
  if (!Number.isInteger(plan.tax) || plan.tax < 1 || plan.tax > 4) return { ok: false, reason: "Choose a tax rate from 1 to 4." };
  if (!whole(plan.social) || !whole(plan.defense)) return { ok: false, reason: "Amounts must be whole numbers." };

  const next: Country = { ...c };
  next.tax = plan.tax;
  next.morale = tenths(next.morale + taxMorale(plan.tax));
  const income = taxIncome(c.population, plan.tax);
  let money = c.money + income;

  const minimum = minimumSocial(c.population, money);
  if (plan.social > money) return { ok: false, reason: "TOO MUCH!" };
  if (plan.social < 1) {
    next.morale = tenths(next.morale - 2);
  } else {
    if (plan.social > minimum) next.morale = tenths(next.morale + 0.1 * (plan.social - minimum));
    if (plan.social < minimum * 0.9) next.morale = tenths(next.morale - 1);
    money -= plan.social;
  }

  if (plan.defense > money) return { ok: false, reason: "TOO MUCH!" };
  next.dbud = plan.defense;
  money -= plan.defense;
  next.pbud = money;
  next.money = 0;
  return { ok: true, country: next, lines: [`Taxes bring in ${income} million.`] };
}

export function revolutionDue(c: Country): boolean {
  return c.morale < 1;
}

/** Morale under 1: the people revolt (lines 53580-53610). The population falls to
 *  a random share (never below the floor), the arms are lost, and order is restored. */
export function applyRevolution(c: Country, rng: Rng): { country: Country; lines: string[] } {
  const next: Country = { ...c };
  next.population = Math.max(RULES.floor, Math.min(c.population, pick(rng, c.population) + 1));
  next.tax = 2;
  next.morale = 13;
  next.missiles = 0;
  next.electronics = 0;
  next.interceptors = 0;
  next.delivery = 0;
  next.reactors = 0;
  return { country: next, lines: ["THE PEOPLE REVOLT! The government falls, and with it much of the arsenal."] };
}

// --------------------------------------------------------------- purchases

export const ITEMS = [
  { key: "plutonium", label: "Plutonium", cost: 7, field: "plutonium" },
  { key: "electronics", label: "Electronics", cost: 4, field: "electronics" },
  { key: "delivery", label: "Delivery systems", cost: 3, field: "delivery" },
  { key: "reactor", label: "Reactor", cost: 30, field: "reactors" },
  { key: "spy", label: "Train spy", cost: 5, field: "spies" },
  { key: "sabasnoop", label: "Sabasnoop", cost: 8, field: "sabasnoops" },
  { key: "technician", label: "Technician", cost: 10, field: "technicians" },
] as const;

export type ItemKey = (typeof ITEMS)[number]["key"];

export const itemOf = (key: string): (typeof ITEMS)[number] | undefined => ITEMS.find((i) => i.key === key);

export function maxBuy(c: Country, key: ItemKey): number {
  const item = itemOf(key);
  return item ? Math.floor(c.dbud / item.cost) : 0;
}

export function buyItem(c: Country, key: ItemKey, qty: number): { ok: true; country: Country } | { ok: false; reason: string } {
  const item = itemOf(key);
  if (!item) return { ok: false, reason: "No such item." };
  if (!Number.isInteger(qty) || qty < 1 || qty > maxBuy(c, key)) return { ok: false, reason: "You cannot afford that many." };
  const next: Country = { ...c };
  next.dbud -= qty * item.cost;
  next[item.field] += qty;
  return { ok: true, country: next };
}

// ---------------------------------------------------------- the implement phase

/** How many missiles can be assembled: one each of plutonium, electronics, a
 *  delivery system and a technician per missile (technicians are not used up). */
export function assembleLimit(c: Country): number {
  return Math.min(c.plutonium, c.electronics, c.delivery, c.technicians);
}

export function assemble(c: Country, n: number): { ok: true; country: Country } | { ok: false; reason: string } {
  if (!Number.isInteger(n) || n < 1 || n > assembleLimit(c)) return { ok: false, reason: "You cannot assemble that many." };
  return {
    ok: true,
    country: { ...c, missiles: c.missiles + n, plutonium: c.plutonium - n, electronics: c.electronics - n, delivery: c.delivery - n },
  };
}

/**
 * Starting the reactors (lines 51200-51350). NORMAL: a 1-in-5 chance of failing,
 * else 1 lb of plutonium per reactor. GO FOR BROKE: a quarter of the time a
 * reactor EXPLODES (killing up to a third of your own people and losing the
 * reactor), half the time the normal 1 lb, a quarter of the time 5 lbs.
 */
export function startReactors(c: Country, mode: "normal" | "broke", rng: Rng): { country: Country; lines: string[] } {
  const next: Country = { ...c };
  if (mode === "normal") {
    if (1 + pick(rng, 5) === 1) return { country: next, lines: ["The reactor failed! Try again!"] };
    next.plutonium += c.reactors;
    return { country: next, lines: ["Startup works. 1 lb. of plutonium per reactor."] };
  }
  const roll = 1 + pick(rng, 4);
  if (roll === 1) {
    const killed = Math.min(pick(rng, c.population / 3) + 1, Math.max(0, c.population - RULES.floor));
    next.population -= killed;
    next.reactors -= 1;
    return { country: next, lines: ["BOOM!!! A reactor explodes!!", `You lose ${killed} million people.`] };
  }
  if (roll === 4) {
    next.plutonium += 5 * c.reactors;
    return { country: next, lines: ["It worked! 5 lbs. of plutonium per reactor!!"] };
  }
  next.plutonium += c.reactors;
  return { country: next, lines: ["Normal output: 1 lb. of plutonium per reactor."] };
}

/** Converting missiles to interceptors also removes that many booby traps. */
export function convert(c: Country, n: number): { ok: true; country: Country } | { ok: false; reason: string } {
  if (!Number.isInteger(n) || n < 1 || n > c.missiles) return { ok: false, reason: "You do not have that many missiles." };
  return {
    ok: true,
    country: { ...c, missiles: c.missiles - n, interceptors: c.interceptors + n, traps: Math.max(0, c.traps - n) },
  };
}

/** Sabasnoops remove booby traps, one trap each (lines 51780-51850). */
export function clearTraps(c: Country): { ok: true; country: Country; lines: string[] } | { ok: false; reason: string } {
  if (c.technicians < 1) return { ok: false, reason: "You don't have any technicians!" };
  const next: Country = { ...c };
  const lines: string[] = [];
  if (next.traps < 1) return { ok: true, country: next, lines: ["All clear! No missiles sabotaged!"] };
  while (next.traps > 0 && next.sabasnoops > 0) {
    next.traps -= 1;
    next.sabasnoops -= 1;
    lines.push("Trap removed!");
  }
  lines.push(next.traps > 0 ? "Out of sabasnoops!" : "All clear! No missiles sabotaged!");
  return { ok: true, country: next, lines };
}

/** What a spying mission reveals: the more spies you have the more you learn
 *  (the original showed nothing at all with more than 9 - fixed). */
export const SPY_REVEALS = ["population", "missiles", "interceptors", "sabasnoops", "reactors", "technicians", "spies", "money"] as const;

export function spyReveals(spies: number): Array<(typeof SPY_REVEALS)[number]> {
  return SPY_REVEALS.slice(0, Math.max(0, Math.min(spies, SPY_REVEALS.length)));
}

/** Spies lost on a mission: a 19% chance of being caught, and then 1 to all of them. */
export function spiesCaught(spies: number, rng: Rng): number {
  if (rng() < 1 - RULES.spyCaught) return 0;
  return Math.min(spies, pick(rng, spies) + 1);
}

// ---------------------------------------------------------- hostile actions

/** What the rules need to know about a nation that is about to be attacked. */
export interface TargetFacts {
  ruled: boolean;
  population: number;
  /** Seconds since 1970: the shield ends at this time (0 = none). */
  shieldUntil: number;
  /** Seconds since 1970: when the ruler last played. */
  lastPlayed: number;
  /** The UTC day the counters below belong to. */
  hostileDay: number;
  hostileToday: number;
  lostToday: number;
  lossCap: number;
}

export interface DayCounters {
  hostileDay: number;
  hostileToday: number;
  lostToday: number;
  lossCap: number;
}

/** The nation's counters for `day`: a new day starts them again, with a loss cap of 40% of its people now. */
export function dayCounters(t: TargetFacts, day: number): DayCounters {
  if (t.hostileDay === day) {
    return { hostileDay: day, hostileToday: t.hostileToday, lostToday: t.lostToday, lossCap: t.lossCap };
  }
  return { hostileDay: day, hostileToday: 0, lostToday: 0, lossCap: Math.floor(t.population * RULES.lossShareCap) };
}

/** Why a nation cannot be attacked right now, or null if it can. */
export function eligibility(t: TargetFacts, nowSeconds: number, day: number): string | null {
  if (!t.ruled) return "That nation has no ruler: it cannot be attacked.";
  if (t.shieldUntil > nowSeconds) return "That nation is under a shield and cannot be attacked yet.";
  if (nowSeconds - t.lastPlayed > RULES.dormantDays * 86400) return "That nation's ruler has been away too long: it is out of reach.";
  if (t.population <= RULES.floor) return "That nation is already at its lowest: there is nothing left to take.";
  const c = dayCounters(t, day);
  if (c.hostileToday >= RULES.hostilePerDay) return "That nation has been attacked enough for one day.";
  if (c.lostToday >= c.lossCap) return "That nation has taken all the punishment it can in one day.";
  return null;
}

/** The most people the nation can still lose to other members today. */
export function capLeft(t: TargetFacts, day: number): number {
  const c = dayCounters(t, day);
  return Math.max(0, Math.min(c.lossCap - c.lostToday, t.population - RULES.floor));
}

export interface Defenses {
  population: number;
  interceptors: number;
  traps: number;
}

export interface VolleyResult {
  /** Missiles actually fired (the rest stay in their silos if the cap was reached). */
  launched: number;
  casualties: number;
  /** People the ATTACKER lost to booby-trapped missiles. */
  selfCasualties: number;
  target: Defenses;
  lines: string[];
  stoppedByCap: boolean;
}

/**
 * Launches `n` missiles, one at a time (lines 52080-52120, 53820-53880): a
 * booby-trapped target blows the missile up on its owner (the trap is then
 * used up - the original never used one up); otherwise an interceptor, if there
 * is one, stops it 65% of the time; otherwise it kills 2 to 11 million. Damage
 * is limited by `cap` (what the target may still lose today) and the floor.
 */
export function volley(n: number, target: Defenses, cap: number, attackerPopulation: number, rng: Rng): VolleyResult {
  const t: Defenses = { ...target };
  const lines: string[] = [];
  let remaining = Math.min(cap, t.population - RULES.floor);
  let casualties = 0;
  let selfCasualties = 0;
  let launched = 0;
  let attacker = attackerPopulation;
  let stopped = false;

  for (let i = 0; i < n; i++) {
    if (remaining <= 0) {
      stopped = true;
      lines.push("The target can take no more today: the rest of the missiles stay in their silos.");
      break;
    }
    launched += 1;
    if (t.traps > 0) {
      t.traps -= 1;
      const x = Math.min(1 + pick(rng, 5), Math.max(0, attacker - RULES.floor));
      attacker -= x;
      selfCasualties += x;
      lines.push(`Sabotage! Your own missile explodes on you, costing ${x} million casualties.`);
      continue;
    }
    if (t.interceptors > 0) {
      t.interceptors -= 1;
      if (rng() < RULES.interceptorKills) {
        lines.push("Interceptor! Missile destroyed.");
        continue;
      }
      lines.push("The interceptor missed!");
    }
    const damage = Math.floor(rng() * 5 + 1 + (rng() * 5 + 1));
    const hit = Math.min(damage, remaining);
    remaining -= hit;
    t.population -= hit;
    casualties += hit;
    lines.push(`Hit! ${hit} million casualties.`);
  }
  return { launched, casualties, selfCasualties, target: t, lines, stoppedByCap: stopped };
}

/** Propaganda: each point spent has a 57% chance to win a million people over. */
export function propagandaRoll(points: number, rng: Rng): number {
  let won = 0;
  for (let i = 0; i < points; i++) if (rng() <= RULES.propagandaWorks) won += 1;
  return won;
}

/** Sabotage: each spy has a 60% chance to booby-trap a missile and otherwise is caught and killed. */
export function sabotageRoll(spies: number, rng: Rng): { trapped: number; lost: number } {
  let trapped = 0;
  for (let i = 0; i < spies; i++) if (rng() < RULES.spyTrapChance) trapped += 1;
  return { trapped, lost: spies - trapped };
}

// ------------------------------------------------------------ random events

export const EVENT_COUNT = 10;

/** At the end of a move there is a 50% chance of a current event (lines 52710-52860).
 *  (The original's tenth event, the UFOs, could never happen: its dice stopped at 9.) */
export function rollEvent(rng: Rng): number | null {
  if (rng() >= RULES.eventChance) return null;
  return 1 + pick(rng, EVENT_COUNT);
}

export function applyEvent(c: Country, id: number): { country: Country; text: string } {
  const next: Country = { ...c };
  switch (id) {
    case 1:
      next.moves = Math.max(0, next.moves - 1);
      return { country: next, text: "Peace summit uses a turn." };
    case 2:
      next.missiles = Math.max(0, next.missiles - 1);
      return { country: next, text: "Anti-nukers steal a missile!" };
    case 3:
      next.morale = tenths(next.morale + 2);
      return { country: next, text: "Morale soars!" };
    case 4:
      next.missiles += 1;
      return { country: next, text: "A super-spy steals 1 missile for you!" };
    case 5:
      if (next.virus > 0) {
        next.moves = Math.max(0, next.moves - 1);
        return { country: next, text: "Peace summit uses a turn." };
      }
      next.virus = RULES.virusMoves;
      return { country: next, text: "A SUPER VIRUS STRIKES!!!" };
    case 6:
      next.morale = tenths(next.morale - 1);
      return { country: next, text: "Morale sags from a recession!" };
    case 7:
      next.moves += 1;
      return { country: next, text: "A super computer gets you 1 extra turn!" };
    case 8:
      next.population += 10;
      return { country: next, text: "10 million people defect to your side!" };
    case 9:
      next.pbud += 20;
      return { country: next, text: "The stock market soars! You get 20 million." };
    default: {
      const lost = Math.min(10, Math.max(0, next.population - RULES.floor));
      next.population -= lost;
      return { country: next, text: `${lost} million people are taken by UFOs!` };
    }
  }
}

/** One move's virus bite (lines 52900-52960): 1 million people and 1 morale a
 *  move for 4 moves. At the last move the ruler may pass it on (`offer`). */
export function virusTick(c: Country): { country: Country; lines: string[]; offer: boolean } {
  if (c.virus < 1) return { country: c, lines: [], offer: false };
  const next: Country = { ...c };
  next.morale = tenths(next.morale - 1);
  const lost = c.population > RULES.floor ? 1 : 0;
  next.population -= lost;
  const lines = [`You lose ${lost} million to the virus!`];
  if (c.virus === 1) return { country: next, lines, offer: true };
  next.virus = c.virus - 1;
  return { country: next, lines, offer: false };
}

/** The end of a move: the money carried over is what is left of the two budgets. */
export function closeMove(c: Country): Country {
  return {
    ...c,
    money: c.dbud + c.pbud,
    dbud: 0,
    pbud: 0,
    moves: Math.max(0, c.moves),
    missiles: Math.max(0, c.missiles),
    sabasnoops: Math.max(0, c.sabasnoops),
  };
}
