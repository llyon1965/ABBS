// NUKEM! - the database layer (design doc NUKEM_DESIGN.md sections 3 and 6).
// Owns its own tables (see getDb() in db.ts) and is the only code that touches
// them. Every change runs in one transaction and re-reads what it depends on, so
// two rulers acting at once cannot slip under a limit or corrupt a nation.
//
// THE SAFEGUARDS live here, not in the screens (so no screen can forget them):
//   S1 nobody is eliminated: a nation never falls below the floor; reaching it
//      is a KNOCKOUT that restarts the victim (keeping their seat);
//   S2 a knocked-out nation has a 48-hour shield;  S3 a new ruler a 3-day one;
//   S4 a ruler away over 5 days is out of reach;
//   S5 at most 3 hostile actions and 40% of its people lost per nation per day;
//   S6 unowned nations cannot be attacked;
//   S7 a campaign ends at 10 knockouts: Hall of Fame, then a new campaign;
//   S8 victims get a private record of what was done to them.
//
// A move is a sequence of phases kept IN THE DATABASE (so a dropped connection
// can neither repeat nor skip a step, and an attack's costs are paid at once):
//   0 idle  1 budget  2 purchases  3 implement  4 attack  -> back to 0.

import { getDb } from "../db";
import * as engine from "./engine";
import { RULES } from "./engine";

const db = getDb();

db.exec(`
  CREATE TABLE IF NOT EXISTS nk_countries (
    slot INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    bloc INTEGER NOT NULL,
    ruler_id INTEGER,
    population INTEGER NOT NULL,
    morale REAL NOT NULL,
    money INTEGER NOT NULL,
    moves INTEGER NOT NULL,
    moves_day INTEGER NOT NULL DEFAULT 0,
    tax INTEGER NOT NULL,
    missiles INTEGER NOT NULL DEFAULT 0,
    plutonium INTEGER NOT NULL DEFAULT 0,
    electronics INTEGER NOT NULL DEFAULT 0,
    delivery INTEGER NOT NULL DEFAULT 0,
    spies INTEGER NOT NULL DEFAULT 0,
    sabasnoops INTEGER NOT NULL DEFAULT 0,
    technicians INTEGER NOT NULL DEFAULT 0,
    reactors INTEGER NOT NULL DEFAULT 0,
    virus INTEGER NOT NULL DEFAULT 0,
    virus_pending INTEGER NOT NULL DEFAULT 0,
    interceptors INTEGER NOT NULL DEFAULT 0,
    traps INTEGER NOT NULL DEFAULT 0,
    knockouts INTEGER NOT NULL DEFAULT 0,
    phase INTEGER NOT NULL DEFAULT 0,
    impl_done INTEGER NOT NULL DEFAULT 0,
    dbud INTEGER NOT NULL DEFAULT 0,
    pbud INTEGER NOT NULL DEFAULT 0,
    last_played INTEGER NOT NULL DEFAULT 0,
    shield_until INTEGER NOT NULL DEFAULT 0,
    hostile_day INTEGER NOT NULL DEFAULT 0,
    hostile_today INTEGER NOT NULL DEFAULT 0,
    lost_today INTEGER NOT NULL DEFAULT 0,
    loss_cap INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS nk_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL DEFAULT (datetime('now')),
    attacker_user INTEGER NOT NULL,
    attacker_country TEXT NOT NULL,
    target_user INTEGER NOT NULL,
    target_country TEXT NOT NULL,
    kind TEXT NOT NULL,
    amount INTEGER NOT NULL DEFAULT 0,
    seen INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_nk_log_target ON nk_log (target_user, seen);
  CREATE TABLE IF NOT EXISTS nk_news (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL DEFAULT (datetime('now')),
    text TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS nk_fame (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL DEFAULT (datetime('now')),
    campaign INTEGER NOT NULL,
    country TEXT NOT NULL,
    handle TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS nk_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

const nowSec = (): number => Math.floor(Date.now() / 1000);
const today = (): number => Math.floor(Date.now() / 86400000);

/** The number columns of a `Country`, in the order they are saved. */
const COUNTRY_COLS = [
  "population",
  "morale",
  "money",
  "moves",
  "tax",
  "missiles",
  "plutonium",
  "electronics",
  "delivery",
  "spies",
  "sabasnoops",
  "technicians",
  "reactors",
  "virus",
  "interceptors",
  "traps",
  "knockouts",
  "dbud",
  "pbud",
] as const;

interface Row {
  slot: number;
  name: string;
  bloc: number;
  ruler_id: number | null;
  handle: string | null;
  population: number;
  morale: number;
  money: number;
  moves: number;
  moves_day: number;
  tax: number;
  missiles: number;
  plutonium: number;
  electronics: number;
  delivery: number;
  spies: number;
  sabasnoops: number;
  technicians: number;
  reactors: number;
  virus: number;
  virus_pending: number;
  interceptors: number;
  traps: number;
  knockouts: number;
  phase: number;
  impl_done: number;
  dbud: number;
  pbud: number;
  last_played: number;
  shield_until: number;
  hostile_day: number;
  hostile_today: number;
  lost_today: number;
  loss_cap: number;
}

const SELECT = "SELECT c.*, u.handle AS handle FROM nk_countries c LEFT JOIN users u ON u.id = c.ruler_id";

const rowBySlot = (slot: number): Row | undefined =>
  db.prepare(`${SELECT} WHERE c.slot = ?`).get(slot) as Row | undefined;

const rowOfRuler = (userId: number): Row | undefined =>
  db.prepare(`${SELECT} WHERE c.ruler_id = ?`).get(userId) as Row | undefined;

function toCountry(r: Row): engine.Country {
  return {
    population: r.population,
    morale: r.morale,
    money: r.money,
    moves: r.moves,
    tax: r.tax,
    missiles: r.missiles,
    plutonium: r.plutonium,
    electronics: r.electronics,
    delivery: r.delivery,
    spies: r.spies,
    sabasnoops: r.sabasnoops,
    technicians: r.technicians,
    reactors: r.reactors,
    virus: r.virus,
    interceptors: r.interceptors,
    traps: r.traps,
    knockouts: r.knockouts,
    dbud: r.dbud,
    pbud: r.pbud,
  };
}

/** Saves a nation's numbers, plus any extra columns (names are our own constants). */
function save(slot: number, c: engine.Country, extra: Record<string, number> = {}): void {
  const cols: string[] = [...COUNTRY_COLS, ...Object.keys(extra)];
  const values: number[] = [...COUNTRY_COLS.map((k) => c[k]), ...Object.values(extra)];
  db.prepare(`UPDATE nk_countries SET ${cols.map((k) => `${k} = ?`).join(", ")} WHERE slot = ?`).run(...values, slot);
}

function facts(r: Row): engine.TargetFacts {
  return {
    ruled: r.ruler_id !== null,
    population: r.population,
    shieldUntil: r.shield_until,
    lastPlayed: r.last_played,
    hostileDay: r.hostile_day,
    hostileToday: r.hostile_today,
    lostToday: r.lost_today,
    lossCap: r.loss_cap,
  };
}

function addNews(text: string): void {
  db.prepare("INSERT INTO nk_news (text) VALUES (?)").run(text);
  db.prepare("DELETE FROM nk_news WHERE id <= (SELECT MAX(id) FROM nk_news) - 200").run();
}

function logHostile(me: Row, target: Row, kind: string, amount: number): void {
  if (target.ruler_id === null || me.ruler_id === null) return;
  db.prepare(
    "INSERT INTO nk_log (attacker_user, attacker_country, target_user, target_country, kind, amount) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(me.ruler_id, me.name, target.ruler_id, target.name, kind, amount);
}

function campaignNumber(): number {
  const r = db.prepare("SELECT value FROM nk_meta WHERE key = 'campaign'").get() as { value: string } | undefined;
  return r ? parseInt(r.value, 10) : 1;
}

/** Creates the twenty nations on first use. */
function ensureWorld(): void {
  const n = (db.prepare("SELECT COUNT(*) AS n FROM nk_countries").get() as { n: number }).n;
  if (n > 0) return;
  db.transaction(() => {
    const fresh = engine.freshCountry();
    const insert = db.prepare(
      "INSERT INTO nk_countries (slot, name, bloc, population, morale, money, moves, tax) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    );
    engine.NATIONS.forEach((nation, i) =>
      insert.run(i + 1, nation.name, nation.bloc, fresh.population, fresh.morale, fresh.money, fresh.moves, fresh.tax)
    );
    db.prepare("INSERT OR IGNORE INTO nk_meta (key, value) VALUES ('campaign', '1')").run();
  })();
}
ensureWorld();

/** Gives a nation a fresh start (keeping its ruler and, unless asked, its knockouts). */
function resetNation(slot: number, keepKnockouts: boolean, extra: Record<string, number> = {}, moves?: number): void {
  const old = rowBySlot(slot) as Row;
  const fresh = engine.freshCountry();
  fresh.knockouts = keepKnockouts ? old.knockouts : 0;
  fresh.moves = moves ?? Math.min(old.moves, RULES.movesPerDay);
  save(slot, fresh, {
    phase: 0,
    impl_done: 0,
    virus_pending: 0,
    hostile_today: 0,
    lost_today: 0,
    ...extra,
  });
}

// ---------------------------------------------------------------------- seats

export type SeatStatus = "unclaimed" | "reclaimable" | "dormant" | "shielded" | "active";

export interface Seat {
  slot: number;
  name: string;
  bloc: number;
  rulerId: number | null;
  rulerHandle: string | null;
  population: number;
  knockouts: number;
  status: SeatStatus;
}

function seatStatus(r: Row, now: number): SeatStatus {
  if (r.ruler_id === null) return "unclaimed";
  const away = now - r.last_played;
  if (away > RULES.reclaimDays * 86400) return "reclaimable";
  if (away > RULES.dormantDays * 86400) return "dormant";
  if (r.shield_until > now) return "shielded";
  return "active";
}

export function listSeats(): Seat[] {
  const now = nowSec();
  const rows = db.prepare(`${SELECT} ORDER BY c.slot`).all() as Row[];
  return rows.map((r) => ({
    slot: r.slot,
    name: r.name,
    bloc: r.bloc,
    rulerId: r.ruler_id,
    rulerHandle: r.handle,
    population: r.population,
    knockouts: r.knockouts,
    status: seatStatus(r, now),
  }));
}

export interface Ruler {
  slot: number;
  name: string;
  bloc: number;
  country: engine.Country;
  /** 0 idle, 1 budget, 2 purchases, 3 implement, 4 attack. */
  phase: number;
  implDone: number;
  virusPending: boolean;
  shieldUntil: number;
}

function toRuler(r: Row): Ruler {
  return {
    slot: r.slot,
    name: r.name,
    bloc: r.bloc,
    country: toCountry(r),
    phase: r.phase,
    implDone: r.impl_done,
    virusPending: r.virus_pending === 1,
    shieldUntil: r.shield_until,
  };
}

/** The member's nation (or null), with the day's moves restored on a new day. */
export function getRuler(userId: number): Ruler | null {
  return db.transaction((): Ruler | null => {
    const r = rowOfRuler(userId);
    if (!r) return null;
    if (r.moves_day !== today()) {
      db.prepare("UPDATE nk_countries SET moves = ?, moves_day = ? WHERE slot = ?").run(RULES.movesPerDay, today(), r.slot);
    }
    db.prepare("UPDATE nk_countries SET last_played = ? WHERE slot = ?").run(nowSec(), r.slot);
    return toRuler(rowOfRuler(userId) as Row);
  })();
}

export type SeizeResult = { ok: true; ruler: Ruler } | { ok: false; reason: string };

/** A member takes an unclaimed nation, or one whose ruler has been away over 30 days. */
export function seize(userId: number, slot: number): SeizeResult {
  return db.transaction((): SeizeResult => {
    if (rowOfRuler(userId)) return { ok: false, reason: "You already rule a nation." };
    const r = rowBySlot(slot);
    if (!r) return { ok: false, reason: "There is no such nation." };
    const now = nowSec();
    if (r.ruler_id !== null && now - r.last_played <= RULES.reclaimDays * 86400) {
      return { ok: false, reason: "That nation already has a ruler." };
    }
    db.prepare("UPDATE nk_countries SET ruler_id = ? WHERE slot = ?").run(userId, slot);
    resetNation(
      slot,
      false,
      {
        moves_day: today(),
        last_played: now,
        shield_until: now + RULES.newcomerShieldDays * 86400,
      },
      RULES.movesPerDay
    );
    addNews(`${r.name} has a new ruler.`);
    return { ok: true, ruler: toRuler(rowOfRuler(userId) as Row) };
  })();
}

// ------------------------------------------------------------------- the move

export type StepOk = { ok: true; lines: string[]; ruler: Ruler };
export type StepResult = StepOk | { ok: false; reason: string };

const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

/** The member's row, locked to a phase (null = any), with last-played refreshed. */
function active(userId: number, phase: number | null): Row | string {
  const r = rowOfRuler(userId);
  if (!r) return "You do not rule a nation.";
  if (phase !== null && r.phase !== phase) return "That is not possible at this point in your move.";
  db.prepare("UPDATE nk_countries SET last_played = ? WHERE slot = ?").run(nowSec(), r.slot);
  return r;
}

const done = (userId: number, lines: string[] = []): StepOk => ({
  ok: true,
  lines,
  ruler: toRuler(rowOfRuler(userId) as Row),
});

/** Revolution check (morale under 1): the people revolt. */
function revolutionIfDue(slot: number, lines: string[]): void {
  const r = rowBySlot(slot) as Row;
  const c = toCountry(r);
  if (!engine.revolutionDue(c)) return;
  const rev = engine.applyRevolution(c, Math.random);
  save(slot, rev.country);
  lines.push(...rev.lines);
  addNews(`Riots plague ${r.name}.`);
}

/** Begins a move: uses up one of the day's moves. */
export function startMove(userId: number): StepResult {
  return db.transaction((): StepResult => {
    const r = active(userId, 0);
    if (typeof r === "string") return fail(r);
    const day = today();
    // A new day restores the moves (getRuler does it too, but a move may be started first).
    const available = r.moves_day === day ? r.moves : RULES.movesPerDay;
    if (available < 1) return fail("You are out of moves for today.");
    db.prepare(
      "UPDATE nk_countries SET moves = ?, moves_day = ?, phase = 1, impl_done = 0, dbud = 0, pbud = 0 WHERE slot = ?"
    ).run(available - 1, day, r.slot);
    const lines: string[] = [];
    revolutionIfDue(r.slot, lines);
    return done(userId, lines);
  })();
}

/** The tax rate, social programs and the defense/propaganda split. */
export function submitBudget(userId: number, plan: engine.BudgetPlan): StepResult {
  return db.transaction((): StepResult => {
    const r = active(userId, 1);
    if (typeof r === "string") return fail(r);
    const res = engine.applyBudget(toCountry(r), plan);
    if (!res.ok) return fail(res.reason);
    save(r.slot, res.country, { phase: res.country.dbud > 0 ? 2 : 3, impl_done: 0 });
    const lines = [...res.lines];
    revolutionIfDue(r.slot, lines);
    return done(userId, lines);
  })();
}

export function buyItem(userId: number, key: engine.ItemKey, qty: number): StepResult {
  return db.transaction((): StepResult => {
    const r = active(userId, 2);
    if (typeof r === "string") return fail(r);
    const res = engine.buyItem(toCountry(r), key, qty);
    if (!res.ok) return fail(res.reason);
    save(r.slot, res.country);
    return done(userId);
  })();
}

export function finishPurchases(userId: number): StepResult {
  return db.transaction((): StepResult => {
    const r = active(userId, 2);
    if (typeof r === "string") return fail(r);
    db.prepare("UPDATE nk_countries SET phase = 3, impl_done = 0 WHERE slot = ?").run(r.slot);
    return done(userId);
  })();
}

/** A counted implement action: two are allowed a move, then the attack phase begins. */
function counted(slot: number): void {
  db.prepare(
    "UPDATE nk_countries SET impl_done = impl_done + 1, phase = CASE WHEN impl_done + 1 >= 2 THEN 4 ELSE 3 END WHERE slot = ?"
  ).run(slot);
}

export function skipImplement(userId: number): StepResult {
  return db.transaction((): StepResult => {
    const r = active(userId, 3);
    if (typeof r === "string") return fail(r);
    db.prepare("UPDATE nk_countries SET phase = 4 WHERE slot = ?").run(r.slot);
    return done(userId);
  })();
}

export function implementAssemble(userId: number, n: number): StepResult {
  return db.transaction((): StepResult => {
    const r = active(userId, 3);
    if (typeof r === "string") return fail(r);
    const res = engine.assemble(toCountry(r), n);
    if (!res.ok) return fail(res.reason);
    save(r.slot, res.country);
    counted(r.slot);
    return done(userId, [`${n} missile${n === 1 ? "" : "s"} assembled.`]);
  })();
}

export function implementReactors(userId: number, mode: "normal" | "broke"): StepResult {
  return db.transaction((): StepResult => {
    const r = active(userId, 3);
    if (typeof r === "string") return fail(r);
    if (r.reactors < 1) return fail("You have no reactors.");
    const res = engine.startReactors(toCountry(r), mode, Math.random);
    save(r.slot, res.country);
    counted(r.slot);
    return done(userId, res.lines);
  })();
}

export function implementConvert(userId: number, n: number): StepResult {
  return db.transaction((): StepResult => {
    const r = active(userId, 3);
    if (typeof r === "string") return fail(r);
    const res = engine.convert(toCountry(r), n);
    if (!res.ok) return fail(res.reason);
    save(r.slot, res.country);
    counted(r.slot);
    return done(userId, [`${n} missile${n === 1 ? "" : "s"} converted to interceptors.`]);
  })();
}

export function implementClearTraps(userId: number): StepResult {
  return db.transaction((): StepResult => {
    const r = active(userId, 3);
    if (typeof r === "string") return fail(r);
    const res = engine.clearTraps(toCountry(r));
    if (!res.ok) return fail(res.reason);
    save(r.slot, res.country);
    counted(r.slot);
    return done(userId, res.lines);
  })();
}

export interface SpyReport {
  lines: string[];
}

/** Spies on any nation (information only; allowed on unclaimed ones too). */
export function implementSpy(userId: number, slot: number): StepResult & { report?: SpyReport } {
  return db.transaction((): StepResult & { report?: SpyReport } => {
    const r = active(userId, 3);
    if (typeof r === "string") return fail(r);
    if (r.spies < 1) return fail("You have no spies!");
    const t = rowBySlot(slot);
    if (!t || t.slot === r.slot) return fail("Choose another nation.");

    const lines: string[] = [`${t.name}${t.handle ? " (ruled by " + t.handle + ")" : " (unclaimed)"}`];
    const values: Record<string, number> = {
      population: t.population,
      missiles: t.missiles,
      interceptors: t.interceptors,
      sabasnoops: t.sabasnoops,
      reactors: t.reactors,
      technicians: t.technicians,
      spies: t.spies,
      money: t.money,
    };
    for (const k of engine.spyReveals(r.spies)) lines.push(`  ${k}: ${values[k]}`);

    const caught = engine.spiesCaught(r.spies, Math.random);
    const me = toCountry(r);
    if (caught > 0) {
      me.spies = Math.max(0, me.spies - caught);
      lines.push("SPY CAPTURED!!!", `${caught} ${caught === 1 ? "was" : "were"} killed!`);
      if (t.ruler_id !== null) {
        addNews(`${t.name} caught a spy from ${r.name}.`);
        logHostile(r, t, "spy", caught);
      }
    }
    save(r.slot, me);
    counted(r.slot);
    return { ...done(userId, lines), report: { lines } };
  })();
}

// ------------------------------------------------------------ hostile actions

export interface HostileResult {
  ok: true;
  lines: string[];
  knockout: boolean;
  campaignWon: boolean;
  ruler: Ruler;
}

interface Prepared {
  me: Row;
  target: Row;
  day: number;
  counters: engine.DayCounters;
  cap: number;
}

/** Checks the common conditions of a hostile act against nation `slot`. */
function prepareHostile(userId: number, slot: number, phase: number | null): Prepared | string {
  const me = active(userId, phase);
  if (typeof me === "string") return me;
  const target = rowBySlot(slot);
  if (!target || target.slot === me.slot) return "Choose another nation.";
  const day = today();
  const why = engine.eligibility(facts(target), nowSec(), day);
  if (why) return why;
  return { me, target, day, counters: engine.dayCounters(facts(target), day), cap: engine.capLeft(facts(target), day) };
}

/** Records a hostile act: counts it against the target's day, and ends the attacker's own shield. */
function commitHostile(p: Prepared, lost: number): void {
  db.prepare(
    "UPDATE nk_countries SET hostile_day = ?, hostile_today = ?, lost_today = ?, loss_cap = ? WHERE slot = ?"
  ).run(p.day, p.counters.hostileToday + 1, p.counters.lostToday + lost, p.counters.lossCap, p.target.slot);
  db.prepare("UPDATE nk_countries SET shield_until = 0 WHERE slot = ? AND shield_until > 0").run(p.me.slot);
}

/** The target has reached the floor: a KNOCKOUT. Returns true if it wins the campaign. */
function knockOut(me: Row, target: Row, lines: string[]): boolean {
  resetNation(target.slot, true, { shield_until: nowSec() + RULES.knockoutShieldHours * 3600 });
  db.prepare("UPDATE nk_countries SET knockouts = knockouts + 1, morale = morale + 1 WHERE slot = ?").run(me.slot);
  addNews(`${me.name} knocked out ${target.name}!`);
  logHostile(me, target, "knockout", 0);
  lines.push(
    "",
    `*** KNOCKOUT! ${target.name} is brought to its knees and starts again. ***`,
    `Knockouts this campaign: ${me.knockouts + 1} of ${RULES.knockoutsToWin}.`
  );
  if (me.knockouts + 1 >= RULES.knockoutsToWin) {
    endCampaign(me, lines);
    return true;
  }
  return false;
}

/** Ten knockouts: the Hall of Fame, then a new campaign (every nation fresh, every ruler keeps their seat). */
function endCampaign(winner: Row, lines: string[]): void {
  const n = campaignNumber();
  db.prepare("INSERT INTO nk_fame (campaign, country, handle) VALUES (?, ?, ?)").run(n, winner.name, winner.handle ?? "?");
  addNews(`${winner.name} wins campaign ${n}! A new campaign begins.`);
  const fresh = engine.freshCountry();
  db.prepare(
    "UPDATE nk_countries SET population = ?, morale = ?, money = ?, moves = ?, tax = ?, missiles = 0, plutonium = 0, " +
      "electronics = 0, delivery = 0, spies = 0, sabasnoops = 0, technicians = 0, reactors = 0, virus = 0, virus_pending = 0, " +
      "interceptors = 0, traps = 0, knockouts = 0, phase = 0, impl_done = 0, dbud = 0, pbud = 0, hostile_today = 0, " +
      "lost_today = 0, shield_until = CASE WHEN ruler_id IS NULL THEN 0 ELSE ? END"
  ).run(fresh.population, fresh.morale, fresh.money, fresh.moves, fresh.tax, nowSec() + RULES.campaignShieldHours * 3600);
  db.prepare("INSERT INTO nk_meta (key, value) VALUES ('campaign', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    String(n + 1)
  );
  lines.push("", `*** ${winner.name.toUpperCase()} WINS CAMPAIGN ${n}! You are in the Hall of Fame. ***`, "A NEW CAMPAIGN BEGINS: every nation starts afresh.");
}

const hostileOk = (userId: number, lines: string[], knockout: boolean, campaignWon: boolean): HostileResult => ({
  ok: true,
  lines,
  knockout,
  campaignWon,
  ruler: toRuler(rowOfRuler(userId) as Row),
});

/** Launches `n` missiles at nation `slot`. */
export function launchMissiles(userId: number, slot: number, n: number): HostileResult | { ok: false; reason: string } {
  return db.transaction((): HostileResult | { ok: false; reason: string } => {
    const p = prepareHostile(userId, slot, 4);
    if (typeof p === "string") return fail(p);
    const { me, target } = p;
    if (!Number.isInteger(n) || n < 1 || n > me.missiles) return fail("You do not have that many missiles.");

    const res = engine.volley(n, { population: target.population, interceptors: target.interceptors, traps: target.traps }, p.cap, me.population, Math.random);
    db.prepare("UPDATE nk_countries SET population = ?, interceptors = ?, traps = ? WHERE slot = ?").run(
      res.target.population,
      res.target.interceptors,
      res.target.traps,
      target.slot
    );
    db.prepare("UPDATE nk_countries SET missiles = missiles - ?, population = population - ? WHERE slot = ?").run(
      res.launched,
      res.selfCasualties,
      me.slot
    );
    commitHostile(p, res.casualties);
    const lines = [...res.lines];
    if (res.launched > 0) addNews(`${me.name} declares war on ${target.name}.`);
    logHostile(me, target, "missiles", res.casualties);
    lines.push(`${res.casualties} million casualties in all.`);

    let won = false;
    const reached = res.target.population <= RULES.floor && res.casualties > 0;
    if (reached) won = knockOut(me, rowBySlot(target.slot) as Row, lines);
    return hostileOk(userId, lines, reached, won);
  })();
}

/** Spends propaganda money to win people over from nation `slot`. */
export function propaganda(userId: number, slot: number, points: number): HostileResult | { ok: false; reason: string } {
  return db.transaction((): HostileResult | { ok: false; reason: string } => {
    const p = prepareHostile(userId, slot, 4);
    if (typeof p === "string") return fail(p);
    const { me, target } = p;
    if (!Number.isInteger(points) || points < 1 || points > RULES.maxPropaganda) {
      return fail(`Spend from 1 to ${RULES.maxPropaganda}.`);
    }
    if (points > me.pbud) return fail("You do not have that much propaganda money.");

    const won = engine.propagandaRoll(points, Math.random);
    const moved = Math.min(won, p.cap);
    db.prepare("UPDATE nk_countries SET population = population - ? WHERE slot = ?").run(moved, target.slot);
    db.prepare("UPDATE nk_countries SET population = population + ?, pbud = pbud - ? WHERE slot = ?").run(moved, points, me.slot);
    commitHostile(p, moved);
    const lines = [`You persuaded ${moved} million to immigrate.`];
    if (moved > 0) {
      addNews(`${me.name} seized ${moved} million from ${target.name}.`);
      logHostile(me, target, "propaganda", moved);
    }
    const after = rowBySlot(target.slot) as Row;
    let campaignWon = false;
    const reached = moved > 0 && after.population <= RULES.floor;
    if (reached) campaignWon = knockOut(me, after, lines);
    return hostileOk(userId, lines, reached, campaignWon);
  })();
}

/** Sends spies to booby-trap some of nation `slot`'s missiles. */
export function sabotage(userId: number, slot: number, spies: number): HostileResult | { ok: false; reason: string } {
  return db.transaction((): HostileResult | { ok: false; reason: string } => {
    const p = prepareHostile(userId, slot, 4);
    if (typeof p === "string") return fail(p);
    const { me, target } = p;
    if (!Number.isInteger(spies) || spies < 1 || spies > me.spies) return fail("You do not have that many spies.");
    if (target.missiles < 1) return fail("They have no missiles to sabotage.");

    const res = engine.sabotageRoll(spies, Math.random);
    const traps = Math.min(target.missiles, target.traps + res.trapped);
    db.prepare("UPDATE nk_countries SET traps = ? WHERE slot = ?").run(traps, target.slot);
    db.prepare("UPDATE nk_countries SET spies = spies - ? WHERE slot = ?").run(res.lost, me.slot);
    commitHostile(p, 0);
    const lines: string[] = [];
    if (res.lost > 0) {
      lines.push(`${res.lost} spy${res.lost === 1 ? " was" : "ies were"} caught and killed!`);
      addNews(`${me.name} tried sabotaging ${target.name}.`);
    }
    lines.push(`You booby-trapped ${res.trapped} of their missiles!`);
    if (res.trapped > 0) logHostile(me, target, "sabotage", res.trapped);
    return hostileOk(userId, lines, false, false);
  })();
}

/** Ends a move: current events, the virus's bite, and the money carried over. */
export function finishMove(userId: number): { ok: true; lines: string[]; virusPending: boolean; ruler: Ruler } | { ok: false; reason: string } {
  return db.transaction((): { ok: true; lines: string[]; virusPending: boolean; ruler: Ruler } | { ok: false; reason: string } => {
    const r = active(userId, 4);
    if (typeof r === "string") return fail(r);
    let c = toCountry(r);
    const lines: string[] = [];

    const event = engine.rollEvent(Math.random);
    if (event !== null) {
      const applied = engine.applyEvent(c, event);
      c = applied.country;
      lines.push(`CURRENT EVENTS: ${applied.text}`);
    }
    let pending = r.virus_pending === 1;
    if (!pending) {
      const v = engine.virusTick(c);
      c = v.country;
      lines.push(...v.lines);
      pending = v.offer;
    }
    c = engine.closeMove(c);
    save(r.slot, c, { phase: 0, impl_done: 0, virus_pending: pending ? 1 : 0 });
    return { ok: true, lines, virusPending: pending, ruler: toRuler(rowOfRuler(userId) as Row) };
  })();
}

/** At the end of a virus the ruler may give it to another nation (or keep it to themselves). */
export function giveVirus(userId: number, slot: number): HostileResult | { ok: false; reason: string } {
  return db.transaction((): HostileResult | { ok: false; reason: string } => {
    const me = active(userId, null);
    if (typeof me === "string") return fail(me);
    if (me.virus_pending !== 1) return fail("You have no virus to give.");
    const clear = (): void => {
      db.prepare("UPDATE nk_countries SET virus = 0, virus_pending = 0 WHERE slot = ?").run(me.slot);
    };
    if (slot === 0) {
      clear();
      return hostileOk(userId, ["You keep the virus to yourself."], false, false);
    }
    const p = prepareHostile(userId, slot, null);
    if (typeof p === "string") return fail(p);
    clear();
    db.prepare("UPDATE nk_countries SET virus = CASE WHEN virus > 0 THEN virus ELSE ? END WHERE slot = ?").run(RULES.virusMoves, p.target.slot);
    commitHostile(p, 0);
    addNews(`${p.target.name} has cooties!`);
    logHostile(me, p.target, "virus", 0);
    return hostileOk(userId, [`${p.target.name} now has cooties! (yuck!)`], false, false);
  })();
}

// ------------------------------------------------------------- targets and logs

export interface Target extends Seat {
  /** Why it cannot be attacked now, or null. */
  blocked: string | null;
}

/** Every nation but the member's own, with the reason it can't be attacked (if any). */
export function listTargets(userId: number): Target[] {
  const mine = rowOfRuler(userId);
  const now = nowSec();
  const day = today();
  const rows = db.prepare(`${SELECT} ORDER BY c.slot`).all() as Row[];
  return rows
    .filter((r) => !mine || r.slot !== mine.slot)
    .map((r) => ({
      slot: r.slot,
      name: r.name,
      bloc: r.bloc,
      rulerId: r.ruler_id,
      rulerHandle: r.handle,
      population: r.population,
      knockouts: r.knockouts,
      status: seatStatus(r, now),
      blocked: engine.eligibility(facts(r), now, day),
    }));
}

export interface LogLine {
  at: string;
  attackerCountry: string;
  attackerHandle: string;
  kind: string;
  amount: number;
}

const LOG_SELECT =
  "SELECT l.at AS at, l.attacker_country AS attackerCountry, u.handle AS attackerHandle, l.kind AS kind, l.amount AS amount " +
  "FROM nk_log l JOIN users u ON u.id = l.attacker_user WHERE l.target_user = ?";

/** What was done to this ruler while they were away (and marks it told). */
export function takeUnseenLog(userId: number): LogLine[] {
  return db.transaction((): LogLine[] => {
    const rows = db.prepare(`${LOG_SELECT} AND l.seen = 0 ORDER BY l.id`).all(userId) as LogLine[];
    if (rows.length > 0) db.prepare("UPDATE nk_log SET seen = 1 WHERE target_user = ? AND seen = 0").run(userId);
    return rows;
  })();
}

export function recentLog(userId: number, limit: number): LogLine[] {
  return db.prepare(`${LOG_SELECT} ORDER BY l.id DESC LIMIT ?`).all(userId, limit) as LogLine[];
}

export interface NewsLine {
  at: string;
  text: string;
}

export function recentNews(limit: number): NewsLine[] {
  return db.prepare("SELECT at, text FROM nk_news ORDER BY id DESC LIMIT ?").all(limit) as NewsLine[];
}

export interface Champion {
  at: string;
  campaign: number;
  country: string;
  handle: string;
}

export function hallOfFame(limit: number): Champion[] {
  return db.prepare("SELECT at, campaign, country, handle FROM nk_fame ORDER BY id DESC LIMIT ?").all(limit) as Champion[];
}

export function currentCampaign(): number {
  return campaignNumber();
}
