// All American Wrestling - the move engine and the bout (design doc
// WRESTLING_DESIGN.md sections 3-5). PURE: no database, no I/O, no clock; every
// random draw comes from an injected generator so the self-check can run
// thousands of bouts.
//
// Ported from GAMES_128_11.bas (lines 50000-58140). Reading the source shows
// that every "opponent" move is the player's move with the two wrestlers' roles
// swapped, so ONE table of moves serves both sides. A move has an attack value
// A and a defence value B (each raised by a random 1-20 unless the move says
// otherwise); it succeeds when A >= B and then takes its damage off the
// defender's condition.

export type Rng = () => number;

export const DIVISION_MAX = 11;
/** Net wins (wins - losses) at which a division-11 wrestler becomes champion. */
export const CHAMPION_NET = 110;
/** A bout that somehow reaches this many of the player's actions is decided
 *  on condition (the original had no limit). */
export const MAX_ROUNDS = 150;

const pick = (rng: Rng, n: number): number => Math.floor(rng() * n);

// ---------------------------------------------------------------- wrestlers

export interface Abilities {
  strength: number;
  agility: number;
  skill: number;
  execution: number;
  flexibility: number;
  /** Starting condition, in percent (may exceed 100 after promotions). */
  endurance: number;
  /** Inches. */
  height: number;
  /** Pounds. */
  weight: number;
}

/** The random roll of a new wrestler (lines 51020-51025). */
export function rollAbilities(rng: Rng): Abilities {
  const strength = 1 + pick(rng, 10);
  const agility = 1 + pick(rng, 10);
  const skill = 1 + pick(rng, 10);
  const execution = 1 + pick(rng, 10);
  const flexibility = 1 + pick(rng, 10);
  const endurance = 1 + pick(rng, 100);
  const height = 60 + pick(rng, 24);
  const weight = height * 3 + 1 + pick(rng, 100);
  return { strength, agility, skill, execution, flexibility, endurance, height, weight };
}

/** Collapses runs of spaces and trims the ends. */
export function normalizeName(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/** A wrestler's name: 3-24 characters of letters, digits, spaces and . ' - ! only. */
export function validWrestlerName(name: string): boolean {
  return (
    name.length >= 3 &&
    name.length <= 24 &&
    /^[A-Za-z0-9 .'!-]+$/.test(name) &&
    (name.match(/[A-Za-z0-9]/g) ?? []).length >= 2
  );
}

export const FINISHERS = [
  "Reverse suplex",
  "Piledriver",
  "Atomic drop",
  "Back body drop",
  "Back breaker",
  "Snap suplex",
] as const;

const FINISHER_MOVES = ["reverseSuplex", "pileDriver", "atomicDrop", "backBodyDrop", "backBreaker", "snapSuplex"] as const;

export interface DivisionResult {
  division: number;
  /** How many divisions the wrestler has just climbed. */
  promotions: number;
}

/** Promotion (lines 53925 and 54025, made robust): a wrestler whose net wins
 *  reach 10 x its division moves up a division (each time), to a top of 11. */
export function promote(wins: number, losses: number, division: number): DivisionResult {
  let d = division;
  let promotions = 0;
  while (d < DIVISION_MAX && wins - losses >= d * 10) {
    d += 1;
    promotions += 1;
  }
  return { division: d, promotions };
}

/** Is this record a champion's (division 11 and net wins of 110)? */
export function isChampion(division: number, wins: number, losses: number): boolean {
  return division >= DIVISION_MAX && wins - losses >= CHAMPION_NET;
}

// -------------------------------------------------------------------- moves

/** What a move needs to know about a wrestler. */
export interface Fighter {
  name: string;
  strength: number;
  agility: number;
  skill: number;
  execution: number;
  flexibility: number;
  weight: number;
  endurance: number;
}

type Stat = (a: Fighter, d: Fighter) => number;

export interface MoveDef {
  label: string;
  /** "{attacker}{verb}{defender}{tail}" is the line printed for the attempt. */
  verb: string;
  tail: string;
  hit: string;
  miss: string;
  attack: Stat;
  defense: Stat;
  damage: (a: Fighter, d: Fighter, rng: Rng) => number;
  /** Add a random 1-20 to both sides first (all but the dropkick and elbow). */
  roll: boolean;
  /** A finishing hold: on success it takes ALL the defender's condition. */
  fatal: boolean;
}

const GOOD = "AND SUCCEEDS!";
const BAD = "AND FAILS!";
const REF_OK = "THE REF'S BACK IS TURNED!";
const REF_BAD = "THE REF CATCHES YOU IN THE ACT!";

function move(def: Partial<MoveDef> & Pick<MoveDef, "label" | "verb" | "attack" | "defense">): MoveDef {
  return {
    tail: "!",
    hit: GOOD,
    miss: BAD,
    damage: () => 0,
    roll: true,
    fatal: false,
    ...def,
  };
}

export const MOVES = {
  // ---- the basics ----
  punch: move({
    label: "Punch",
    verb: " PUNCHES AT ",
    tail: "...",
    hit: "AND HITS!",
    miss: "AND MISSES!",
    attack: (a) => a.strength + a.execution,
    defense: (_a, d) => d.agility + d.skill,
    damage: (a, _d, rng) => pick(rng, 5) + a.strength,
  }),
  kick: move({
    label: "Kick",
    verb: " KICKS AT ",
    hit: "AND HITS!",
    miss: "AND MISSES!",
    attack: (a) => a.agility + a.skill,
    defense: (_a, d) => d.agility * 2,
    damage: (a, _d, rng) => pick(rng, 5) + a.strength,
  }),
  // ---- after a lift ----
  suplex: move({
    label: "Suplex",
    verb: " TRIES A SUPLEX ON ",
    attack: (a) => a.skill + a.execution,
    defense: (_a, d) => d.flexibility + d.agility,
    damage: (a, _d, rng) => pick(rng, 10) + a.strength,
  }),
  bodySlam: move({
    label: "Body slam",
    verb: " TRIES A BODY SLAM ON ",
    attack: (a) => a.weight,
    defense: (_a, d) => d.weight,
    damage: (a) => Math.floor(a.weight / 10),
  }),
  airplaneSpin: move({
    label: "Airplane spin",
    verb: " TRIES THE AIRPLANE SPIN ON ",
    attack: (a) => a.strength + a.agility,
    defense: (_a, d) => d.flexibility * 2,
    damage: (a) => a.strength,
  }),
  sideBreaker: move({
    label: "Side breaker",
    verb: " TRIES A SIDE BREAKER ON ",
    attack: (a) => a.strength * 2,
    defense: (_a, d) => d.flexibility + d.agility,
    damage: (a, _d, rng) => pick(rng, 5) + a.strength,
  }),
  shoulderBreaker: move({
    label: "Shoulder breaker",
    verb: " TRIES A SHOULDER BREAKER ON ",
    attack: (a) => a.execution + a.strength,
    defense: (_a, d) => d.flexibility * 2,
    damage: (a, _d, rng) => pick(rng, 5) + a.strength,
  }),
  brainBuster: move({
    label: "Brain buster",
    verb: " TRIES A BRAIN BUSTER ON ",
    attack: (a) => a.execution * 2,
    defense: (_a, d) => d.flexibility + d.agility,
    damage: (a, _d, rng) => pick(rng, 10) + a.strength,
  }),
  bulldog: move({
    label: "Bulldog",
    verb: " TRIES THE BULLDOG ON ",
    attack: (a) => a.agility + a.strength,
    defense: (_a, d) => d.flexibility * 2,
    damage: (a, _d, rng) => pick(rng, 10) + a.strength,
  }),
  // ---- the member's chosen finisher (offered after a lift) ----
  reverseSuplex: move({
    label: "Reverse suplex",
    verb: " TRIES A REVERSE SUPLEX ON ",
    attack: (a) => a.execution + a.agility,
    defense: (_a, d) => d.flexibility * 2,
    damage: (a, _d, rng) => pick(rng, 15) + a.strength,
  }),
  pileDriver: move({
    label: "Piledriver",
    verb: " TRIES A PILE DRIVER ON ",
    attack: (a) => a.strength,
    defense: (_a, d) => d.flexibility,
    damage: (a, _d, rng) => pick(rng, 15) + a.strength,
  }),
  atomicDrop: move({
    label: "Atomic drop",
    verb: " ATTEMPTS AN ATOMIC DROP ON ",
    attack: (a) => a.strength,
    defense: (_a, d) => d.agility,
    damage: (a) => Math.floor(a.weight / 10),
  }),
  backBodyDrop: move({
    // The original had the success and failure texts swapped (line 51902).
    label: "Back body drop",
    verb: " TRIES A BACK-BODY DROP ON ",
    attack: (a) => a.execution + a.skill,
    defense: (_a, d) => d.flexibility * 2,
    damage: (a, _d, rng) => pick(rng, 10) + a.strength,
  }),
  backBreaker: move({
    label: "Back breaker",
    verb: " TRIES A BACKBREAKER ON ",
    attack: (a) => a.strength * 2,
    defense: (_a, d) => d.agility + d.flexibility,
    damage: (a) => a.strength * 2,
  }),
  snapSuplex: move({
    // The original's failure text went to the wrong variable (line 51920).
    label: "Snap suplex",
    verb: " TRIES A SNAP SUPLEX ON ",
    attack: (a) => a.agility + a.strength,
    defense: (_a, d) => d.flexibility * 2,
    damage: (a) => a.strength + a.execution,
  }),
  // ---- thrown against the ropes ----
  dropkick: move({
    label: "Dropkick",
    verb: " TRIES TO DROPKICK ",
    hit: "AND CONNECTS!",
    miss: "AND MISSES!",
    attack: (a) => a.execution,
    defense: (_a, d) => d.agility,
    damage: (a) => Math.floor(a.weight / 10),
    roll: false,
  }),
  elbow: move({
    label: "Elbow",
    verb: " TRIES TO ELBOW ",
    hit: "AND CONNECTS!",
    miss: "AND MISSES!",
    attack: (a) => a.execution * 2,
    defense: (_a, d) => d.agility + d.skill,
    damage: (a) => a.strength * 2,
    roll: false,
  }),
  clothesline: move({
    label: "Clothesline",
    verb: " TRIES TO CLOTHESLINE ",
    hit: "AND CONNECTS!",
    miss: "AND MISSES!",
    attack: (a) => a.skill + a.execution,
    defense: (_a, d) => d.agility * 2,
    damage: (a) => a.strength + a.skill,
  }),
  headbutt: move({
    label: "Headbutt",
    verb: " TRIES TO HEADBUTT ",
    hit: "AND CONNECTS!",
    miss: "AND MISSES!",
    attack: (a) => a.skill,
    defense: (_a, d) => d.agility,
    damage: (a) => a.strength,
  }),
  // ---- off the ropes ----
  flyingElbow: move({
    // The original's failure text went to the wrong variable (line 51863).
    label: "Flying elbow",
    verb: " LEAPS OFF THE ROPES WITH HIS ELBOW AIMED FOR ",
    hit: "AND CONNECTS!",
    miss: "AND MISSES!",
    attack: (a) => a.execution + a.skill,
    defense: (_a, d) => d.agility * 2,
    damage: (a, _d, rng) => pick(rng, 10) + a.strength,
  }),
  flyingKnee: move({
    // The computer's version used the PLAYER's strength for damage (line 51998).
    label: "Flying knee",
    verb: " LEAPS OFF THE ROPES WITH HIS KNEE AIMED FOR ",
    hit: "AND CONNECTS!",
    miss: "AND MISSES!",
    attack: (a) => a.agility + a.strength,
    defense: (_a, d) => d.agility * 2,
    damage: (a) => a.strength * 2,
  }),
  // ---- illegal moves (the referee's back must be turned) ----
  bite: move({
    label: "Bite",
    verb: " TRYS TO BITE ",
    hit: REF_OK,
    miss: `${REF_BAD} TOO BAD.`,
    attack: (a) => a.skill,
    defense: (_a, d) => d.agility,
    damage: (a) => a.strength + a.execution,
  }),
  strangle: move({
    label: "Strangle",
    verb: " TRYS TO STRANGLE ",
    hit: REF_OK,
    miss: REF_BAD,
    attack: (a) => a.skill,
    defense: (_a, d) => d.agility,
    damage: (a) => a.strength * 2,
  }),
  salt: move({
    label: "Salt",
    verb: " TRYS TO THROW SALT IN ",
    tail: "'S EYES!",
    hit: REF_OK,
    miss: REF_BAD,
    attack: (a) => a.agility + a.skill,
    defense: (_a, d) => d.agility + d.skill,
    damage: (a) => a.agility * 2,
  }),
  chair: move({
    label: "Outside interference",
    verb: " THROWS A CHAIR AT ",
    hit: REF_OK,
    miss: `${REF_BAD} NICE TRY.`,
    attack: (a) => a.execution,
    defense: (_a, d) => d.agility,
    damage: (a) => a.agility * 3,
  }),
  // ---- finishing holds, for an opponent who is nearly done ----
  cobraTwist: move({
    label: "Cobra twist",
    verb: " ATTEMPS THE COBRA TWIST ON ",
    attack: (a) => a.strength + a.execution,
    defense: (_a, d) => d.flexibility * 2,
    fatal: true,
  }),
  camelClutch: move({
    label: "Camel clutch",
    verb: " ATTEMPS THE CAMEL CLUTCH ON ",
    attack: (a) => a.strength + a.execution,
    defense: (_a, d) => d.agility * 2,
    fatal: true,
  }),
  sleeperHold: move({
    label: "Sleeper hold",
    verb: " TRIES THE SLEEPER HOLD ON ",
    attack: (a) => a.strength + a.execution,
    defense: (_a, d) => d.flexibility + d.agility,
    fatal: true,
  }),
  figureFour: move({
    label: "Figure four",
    verb: " TRIES THE FIGURE FOUR ON ",
    attack: (a) => a.strength,
    defense: (_a, d) => d.flexibility,
    fatal: true,
  }),
} satisfies Record<string, MoveDef>;

export type MoveId = keyof typeof MOVES;

/**
 * Plays out one attempt: applies the random 1-20 to each side if the move
 * takes one, and on success returns the damage (a finishing hold takes the
 * defender's whole remaining condition).
 */
export function resolveMove(
  m: MoveDef,
  attacker: Fighter,
  defender: Fighter,
  defenderCondition: number,
  rng: Rng
): { success: boolean; damage: number } {
  let attack = m.attack(attacker, defender);
  let defense = m.defense(attacker, defender);
  if (m.roll) {
    attack += 1 + pick(rng, 20);
    defense += 1 + pick(rng, 20);
  }
  if (attack < defense) return { success: false, damage: 0 };
  return { success: true, damage: m.fatal ? Math.max(0, defenderCondition) : m.damage(attacker, defender, rng) };
}

// ------------------------------------------------------------------- a bout

export type Outcome = "me" | "foe" | null;

export interface MenuOption {
  key: string;
  label: string;
}

export interface Menu {
  title: string;
  options: MenuOption[];
}

type Stage = "main" | "grab" | "lift" | "throw" | "illegal" | "ropes" | "weak";

const LIFT_MOVES: MoveId[] = ["suplex", "bodySlam", "airplaneSpin", "sideBreaker", "shoulderBreaker", "brainBuster", "bulldog"];
const THROW_MOVES: MoveId[] = ["dropkick", "elbow", "clothesline", "headbutt"];
const ILLEGAL_MOVES: MoveId[] = ["bite", "strangle", "salt", "chair"];
const ROPE_MOVES: MoveId[] = ["flyingElbow", "flyingKnee"];
const WEAK_MOVES: MoveId[] = ["cobraTwist", "camelClutch", "sleeperHold", "figureFour"];

/**
 * One bout between "me" (the challenger, who makes every choice) and "foe"
 * (the computer, playing a stored wrestler). Drive it with menu() and
 * choose(): menu() says what to offer, choose() applies the pick and returns
 * the lines to print and whether the bout is over.
 */
export class Bout {
  myCondition: number;
  foeCondition: number;
  rounds = 0;
  private stage: Stage = "main";
  private outcome: Outcome = null;

  constructor(
    private readonly me: Fighter,
    private readonly foe: Fighter,
    private readonly finisher: number,
    private readonly rng: Rng
  ) {
    this.myCondition = me.endurance;
    this.foeCondition = foe.endurance;
  }

  get over(): Outcome {
    return this.outcome;
  }

  /** True at the top-level menu (not part-way through choosing a move). */
  get atMainMenu(): boolean {
    return this.stage === "main";
  }

  intro(): string[] {
    return [
      `${this.me.name} MEETS ${this.foe.name} AT`,
      "THE MIDDLE OF THE RING...",
      `${this.me.name} CATCHES ${this.foe.name}`,
      "BY SURPRISE!",
    ];
  }

  private effectiveStage(): Stage {
    return this.stage === "main" && this.foeCondition < 10 ? "weak" : this.stage;
  }

  private labels(ids: MoveId[]): MenuOption[] {
    return ids.map((id, i) => ({ key: String(i + 1), label: MOVES[id].label }));
  }

  /** What to offer the player right now. */
  menu(): Menu {
    switch (this.effectiveStage()) {
      case "weak":
        return { title: "YOUR OPPONENT IS EXTREMELY WEAK! SELECT FINISHING MOVE", options: this.labels(WEAK_MOVES) };
      case "grab":
        return {
          title: "GRAB",
          options: [
            { key: "1", label: "Lift" },
            { key: "2", label: "Throw against the ropes" },
          ],
        };
      case "lift": {
        const fin = FINISHERS[Math.min(Math.max(this.finisher, 1), 6) - 1];
        return { title: "LIFT", options: [...this.labels(LIFT_MOVES), { key: "8", label: fin }] };
      }
      case "throw":
        return { title: "THROWN AGAINST THE ROPES", options: this.labels(THROW_MOVES) };
      case "illegal":
        return { title: "ILLEGAL MOVE", options: this.labels(ILLEGAL_MOVES) };
      case "ropes":
        return { title: "OFF THE ROPES", options: this.labels(ROPE_MOVES) };
      default:
        return {
          title: "YOUR MOVE",
          options: [
            { key: "1", label: "Grab" },
            { key: "2", label: "Punch" },
            { key: "3", label: "Kick" },
            { key: "4", label: "Illegal move" },
            { key: "5", label: "Ropes" },
            { key: "6", label: "Rest" },
          ],
        };
    }
  }

  /** Applies the player's choice. Choosing a sub-menu just moves on; choosing
   *  a move plays it, then the computer's turn, then any pins. */
  choose(key: string): { lines: string[]; done: Outcome } {
    const lines: string[] = [];
    if (this.outcome) return { lines, done: this.outcome };
    const stage = this.effectiveStage();
    if (!this.menu().options.some((o) => o.key === key)) return { lines: ["INVALID!"], done: null };

    let leaf: MoveId | "rest" | null = null;
    if (stage === "main") {
      if (key === "1") {
        this.stage = "grab";
        lines.push(`${this.me.name} LOCKS ARMS WITH ${this.foe.name}..`);
      } else if (key === "2") leaf = "punch";
      else if (key === "3") leaf = "kick";
      else if (key === "4") this.stage = "illegal";
      else if (key === "5") {
        this.stage = "ropes";
        lines.push(`${this.me.name} CLIMBS THE ROPES...`);
      } else leaf = "rest";
    } else if (stage === "grab") {
      if (key === "1") {
        this.stage = "lift";
        lines.push(`${this.me.name} LIFTS HIS OPPONENT...`);
      } else {
        this.stage = "throw";
        lines.push(`${this.me.name} THROWS ${this.foe.name} AGAINST THE ROPES...`);
      }
    } else if (stage === "lift") {
      leaf =
        key === "8"
          ? FINISHER_MOVES[Math.min(Math.max(this.finisher, 1), 6) - 1]
          : LIFT_MOVES[parseInt(key, 10) - 1];
    } else if (stage === "throw") leaf = THROW_MOVES[parseInt(key, 10) - 1];
    else if (stage === "illegal") leaf = ILLEGAL_MOVES[parseInt(key, 10) - 1];
    else if (stage === "ropes") leaf = ROPE_MOVES[parseInt(key, 10) - 1];
    else leaf = WEAK_MOVES[parseInt(key, 10) - 1];

    if (leaf === null) return { lines, done: null };

    this.stage = "main";
    this.rounds += 1;
    if (leaf === "rest") {
      this.myCondition += 1 + pick(this.rng, 10);
      lines.push("RESTED!");
    } else {
      this.perform(MOVES[leaf], true, lines);
    }
    this.afterPlayerAction(lines);
    return { lines, done: this.outcome };
  }

  /** One attempt by me (byMe) or by the computer, with its result and damage. */
  private perform(m: MoveDef, byMe: boolean, lines: string[]): void {
    const attacker = byMe ? this.me : this.foe;
    const defender = byMe ? this.foe : this.me;
    lines.push(`${attacker.name}${m.verb}${defender.name}${m.tail}`);
    const r = resolveMove(m, attacker, defender, byMe ? this.foeCondition : this.myCondition, this.rng);
    if (!r.success) {
      lines.push(m.miss);
      return;
    }
    lines.push(m.hit);
    if (byMe) this.foeCondition -= r.damage;
    else this.myCondition -= r.damage;
  }

  /** The count. Returns true if the pin holds; if not, the pinned wrestler
   *  recovers 5 and the bout goes on. */
  private pin(pinnerIsMe: boolean, lines: string[], force: boolean): boolean {
    const pinner = pinnerIsMe ? this.me : this.foe;
    const victim = pinnerIsMe ? this.foe : this.me;
    lines.push(`${pinner.name} PINS ${victim.name}!`, "THE REF BEGINS TO COUNT!", "1...", "2...");
    if (force || this.rng() < 0.5) {
      lines.push("3...", `${pinner.name} WINS THE MATCH!`);
      return true;
    }
    lines.push(`${victim.name} BREAKS THE PIN!`);
    if (pinnerIsMe) this.foeCondition += 5;
    else this.myCondition += 5;
    return false;
  }

  private afterPlayerAction(lines: string[]): void {
    // Is the computer's wrestler down? (Line 53001.)
    for (let tries = 0; this.foeCondition <= 0; tries++) {
      if (this.pin(true, lines, tries >= 100)) {
        this.outcome = "me";
        return;
      }
    }

    if (this.rounds >= MAX_ROUNDS) {
      lines.push("THE BOUT GOES THE DISTANCE - THE JUDGES DECIDE...");
      this.outcome = this.myCondition > this.foeCondition ? "me" : "foe";
      lines.push(`${(this.outcome === "me" ? this.me : this.foe).name} WINS THE MATCH!`);
      return;
    }

    // The computer's turn (lines 53002-53210).
    if (this.myCondition < 10) {
      this.perform(MOVES[WEAK_MOVES[pick(this.rng, 4)]], false, lines);
    } else if (this.foeCondition < 5) {
      lines.push(`${this.foe.name} RESTS!`);
      this.foeCondition += 1 + pick(this.rng, 10);
    } else {
      this.computerAction(lines);
    }

    // Am I down? (Line 52100.)
    for (let tries = 0; this.myCondition <= 0; tries++) {
      if (this.pin(false, lines, tries >= 100)) {
        this.outcome = "foe";
        return;
      }
    }
  }

  private computerAction(lines: string[]): void {
    lines.push(`NOW ${this.foe.name} HAS THE UPPER HAND!`);
    const roll = 1 + pick(this.rng, 4);
    if (roll === 1) this.perform(MOVES.punch, false, lines);
    else if (roll === 2) this.perform(MOVES.kick, false, lines);
    else if (roll === 3) {
      lines.push(`${this.foe.name} LOCKS ARMS WITH ${this.me.name}..`);
      if (pick(this.rng, 2) === 0) {
        lines.push(`${this.foe.name} LIFTS HIS OPPONENT!`);
        this.perform(MOVES[LIFT_MOVES[pick(this.rng, 7)]], false, lines);
      } else {
        lines.push(`${this.foe.name} THROWS ${this.me.name} AGAINST THE ROPES!`);
        this.perform(MOVES[THROW_MOVES[pick(this.rng, 4)]], false, lines);
      }
    } else {
      lines.push(`${this.foe.name} CLIMBS THE ROPES...`);
      this.perform(MOVES[ROPE_MOVES[pick(this.rng, 2)]], false, lines);
    }
  }
}
