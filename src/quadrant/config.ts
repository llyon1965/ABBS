// Quadrant Conflict - every tunable number lives here (design doc section 1:
// "one tuning object"), so play-testing adjustments never touch game logic.

export const COMMODITIES = [
  { name: "Fuel Cells", base: 20 },
  { name: "Alloys", base: 60 },
  { name: "Tech Parts", base: 150 },
] as const;

export const QC = {
  // ---- the galaxy ----
  quadrantNames: ["Alpha", "Beta", "Gamma", "Delta"],
  sectorsPerQuadrant: 50,
  /** One starbase per quadrant (the first sector of each). */
  starbaseSectors: [1, 51, 101, 151],
  minLanes: 2,
  maxLanes: 5,
  /** Extra lanes added inside each quadrant beyond the connecting chain. */
  extraLanesPerQuadrant: 35,
  /** Lanes joining each pair of adjacent quadrants (a random 2 or 3). */
  gatewaysMin: 2,
  gatewaysMax: 3,
  /** Chance that an ordinary (non-starbase) sector has a trading port. */
  portChance: 0.6,

  // ---- markets ----
  /** Stock capacity per commodity at an ordinary port / a starbase. */
  capacity: 3000,
  starbaseCapacity: 6000,
  /** Price at stock s is base * (priceHigh - priceSlope * s / capacity). */
  priceHigh: 1.4,
  priceSlope: 0.8,
  /** The port sells to you at price * this, and buys from you at price * that. */
  portSellMargin: 1.06,
  portBuyMargin: 0.94,
  /** Where stock drifts to, as a fraction of capacity, by port role. */
  sellTarget: 0.85,
  buyTarget: 0.15,
  neutralTarget: 0.5,
  /** Fraction of the gap to the target that REMAINS after one day. */
  regenRetain: 0.9,
  /** Random +- spread applied to a port's opening stock. */
  openingSpread: 0.1,

  // ---- turns ----
  turnsPerDay: 80,

  // ---- the player ----
  start: { sector: 1, credits: 1000, holds: 20, hull: 100, lasers: 2 },
  holds: { step: 10, max: 100, costPerTenHolds: 1500 },
  rankingsShown: 10,

  // ---- Planets (Stage 3; design doc section 11b) ----
  planets: {
    perQuadrant: 10,
    /** A planet's type is the index of the commodity it produces. */
    typeNames: ["Ice World", "Metal World", "Industrial World"],
    /** Richness, in percent (80 = 0.80 x). */
    richnessMin: 80,
    richnessMax: 120,
    maxOwned: 3,
    claimCost: 5000,
    /** Upgrading from level L costs this x L. */
    upgradeCostPerLevel: 4000,
    maxLevel: 5,
    /** Units a level-1 colony makes per day, by commodity (each ~600 credits). */
    baseUnitsPerDay: [30, 10, 4],
    storagePerLevel: 500,
    /** Stage 3b: pirate raids and planet defense. */
    defenseMax: 5,
    defenseCostPerLevel: 1500,
    /** Chance per day that pirates raid a colony, by quadrant, before defense. */
    raidChanceByQuadrant: [0.02, 0.05, 0.08, 0.12],
    /** Each defense level removes this fraction of the raid chance (5 levels = immune). */
    raidDefenseReduction: 0.2,
    /** A raid takes this fraction of the stockpile. */
    raidLossFraction: 0.5,
    /** Only this many of the most recent days are rolled for raids. */
    raidLookbackDays: 14,
  },

  // ---- Space Pirates (Stage 2; design doc section 6) ----
  pirates: {
    /** Chance of an encounter per jump INTO a sector of each quadrant. */
    chanceByQuadrant: [0.04, 0.09, 0.14, 0.2],
    /** Pirate level = quadrant + 1. */
    levelNames: ["Scavenger", "Raider", "Corsair", "Warlord"],
    dangerNames: ["low", "moderate", "high", "extreme"],
    attackBase: 6,
    attackPerLevel: 4,
    hullBase: 40,
    hullPerLevel: 30,
    /** Each pirate's attack and hull vary by up to this fraction. */
    variance: 0.2,
    /** Rich cargo attracts pirates: chance x (1 + min(lureMax, cargoValue / lureCargoValue)). */
    lureCargoValue: 20000,
    lureMax: 0.5,
    fleeChance: 0.4,
    tributeFraction: 0.1,
    tributeMin: 100,
    tributeAccept: 0.85,
    bountyBase: 150,
    salvageChance: 0.25,
    salvageMin: 5,
    salvageMax: 15,
    /** Fraction of your credits lost when your ship is destroyed. */
    deathCreditLoss: 0.25,
  },

  // ---- Galactic events (Stage 4; design doc section 11d) ----
  events: {
    /** Chance that a NEW event starts on any given UTC day. */
    startChancePerDay: 0.6,
    /** The kinds, how likely each is to be the one that starts, and how many
     *  days it lasts (a whole number from minDays to maxDays). */
    kinds: [
      { id: "shortage", weight: 2, minDays: 2, maxDays: 4 },
      { id: "glut", weight: 2, minDays: 2, maxDays: 4 },
      { id: "boom", weight: 1, minDays: 2, maxDays: 4 },
      { id: "slump", weight: 1, minDays: 2, maxDays: 4 },
      { id: "blockade", weight: 1, minDays: 2, maxDays: 2 },
      { id: "surge", weight: 1, minDays: 3, maxDays: 3 },
      { id: "sweep", weight: 1, minDays: 3, maxDays: 3 },
    ],
    shortageMultiplier: 1.3,
    glutMultiplier: 0.75,
    boomMultiplier: 1.12,
    slumpMultiplier: 0.88,
    /** A jump INTO a blockaded quadrant (from another) costs this many turns. */
    blockadeTurnCost: 2,
    surgeEncounterMultiplier: 1.6,
    sweepEncounterMultiplier: 0.4,
  },

  // ---- Seasons (Stage 4) ----
  seasons: {
    days: 28,
    /** Day number 4 (1970-01-05) was a Monday, so seasons start on Mondays. */
    epochDay: 4,
    /** In-game credit prizes for first, second and third place. */
    prizes: [10000, 5000, 2500],
    /** How many past seasons the Hall of Champions shows. */
    hallShown: 3,
  },

  // ---- Starbase services ----
  upgrades: {
    lasers: { max: 10, costPer: 1200 },
    shields: { max: 10, costPer: 900 },
    armour: { step: 25, max: 5, costPer: 1000 },
    repairPerPoint: 8,
  },
} as const;

/** The six port patterns for ordinary ports: S = sells (you buy from it),
 *  B = buys (you sell to it); one letter per commodity, in COMMODITIES order.
 *  Starbases are "NNN" (neutral: buys and sells everything). */
export const PORT_PATTERNS = ["SBB", "BSB", "BBS", "SSB", "SBS", "BSS"] as const;
export const STARBASE_PATTERN = "NNN";
