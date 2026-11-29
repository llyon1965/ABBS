// All American Wrestling - self-check of the pure engine (run: npm run
// wr-check). No database and no server: it exercises the move table and the
// bout against the design document and exits non-zero if anything is wrong.
// It cannot test the database layer (the safeguards) or the screens; those are
// covered by the manual test list.

import { mulberry32 } from "../quadrant/universe";
import * as engine from "./engine";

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

function fighter(over: Partial<engine.Fighter> = {}): engine.Fighter {
  return {
    name: "X",
    strength: 5,
    agility: 5,
    skill: 5,
    execution: 5,
    flexibility: 5,
    weight: 200,
    endurance: 50,
    ...over,
  };
}

const rng = mulberry32(777);

// ------------------------------------------------------------------ wrestlers
{
  let ok = true;
  for (let i = 0; i < 5000; i++) {
    const a = engine.rollAbilities(rng);
    for (const v of [a.strength, a.agility, a.skill, a.execution, a.flexibility]) if (v < 1 || v > 10) ok = false;
    if (a.endurance < 1 || a.endurance > 100) ok = false;
    if (a.height < 60 || a.height > 83) ok = false;
    if (a.weight < a.height * 3 + 1 || a.weight > a.height * 3 + 100) ok = false;
  }
  check("new wrestlers' abilities stay within their ranges", ok);

  const seen = new Set<number>();
  for (let i = 0; i < 3000; i++) seen.add(engine.rollAbilities(rng).strength);
  check("every strength from 1 to 10 turns up", seen.size === 10);
}

{
  const valid = ["Iron Mike", "Hulk-O'Brien!", "A.J. Styles", "Big Bob 2"];
  for (const n of valid) check(`name accepted: ${n}`, engine.validWrestlerName(engine.normalizeName(n)));
  const invalid = ["ab", "x".repeat(25), "Bad<Name>", "   ", "!!!", "Émile", "semi;colon", "a/b/c"];
  for (const n of invalid) check(`name refused: ${n}`, !engine.validWrestlerName(engine.normalizeName(n)));
  check("spaces are collapsed and trimmed", engine.normalizeName("  Big    Bob ") === "Big Bob");
  check("24 characters is allowed", engine.validWrestlerName("x".repeat(24)));
}

// ----------------------------------------------------------------- the moves
{
  // The formulas, transcribed from the original and checked on a sample pair.
  const a = fighter({ name: "A", strength: 5, agility: 6, skill: 7, execution: 8, flexibility: 4, weight: 200 });
  const d = fighter({ name: "D", strength: 3, agility: 2, skill: 9, execution: 1, flexibility: 6, weight: 150 });
  const expected: Array<[engine.MoveId, number, number]> = [
    ["punch", 13, 11],
    ["kick", 13, 4],
    ["suplex", 15, 8],
    ["bodySlam", 200, 150],
    ["airplaneSpin", 11, 12],
    ["sideBreaker", 10, 8],
    ["shoulderBreaker", 13, 12],
    ["brainBuster", 16, 8],
    ["bulldog", 11, 12],
    ["reverseSuplex", 14, 12],
    ["pileDriver", 5, 6],
    ["atomicDrop", 5, 2],
    ["backBodyDrop", 15, 12],
    ["backBreaker", 10, 8],
    ["snapSuplex", 11, 12],
    ["dropkick", 8, 2],
    ["elbow", 16, 11],
    ["clothesline", 15, 4],
    ["headbutt", 7, 2],
    ["flyingElbow", 15, 4],
    ["flyingKnee", 11, 4],
    ["bite", 7, 2],
    ["strangle", 7, 2],
    ["salt", 13, 11],
    ["chair", 8, 2],
    ["cobraTwist", 13, 12],
    ["camelClutch", 13, 4],
    ["sleeperHold", 13, 8],
    ["figureFour", 5, 6],
  ];
  check("the table has every move checked here", expected.length === Object.keys(engine.MOVES).length, `${expected.length} vs ${Object.keys(engine.MOVES).length}`);
  for (const [id, wantA, wantB] of expected) {
    const m = engine.MOVES[id];
    check(`${id}: attack ${wantA}, defence ${wantB}`, m.attack(a, d) === wantA && m.defense(a, d) === wantB, `${m.attack(a, d)}/${m.defense(a, d)}`);
  }

  // Damage ranges (lo, hi), sampled; deterministic ones have lo === hi.
  const ranges: Array<[engine.MoveId, number, number]> = [
    ["punch", 5, 9],
    ["kick", 5, 9],
    ["suplex", 5, 14],
    ["bodySlam", 20, 20],
    ["airplaneSpin", 5, 5],
    ["sideBreaker", 5, 9],
    ["shoulderBreaker", 5, 9],
    ["brainBuster", 5, 14],
    ["bulldog", 5, 14],
    ["reverseSuplex", 5, 19],
    ["pileDriver", 5, 19],
    ["atomicDrop", 20, 20],
    ["backBodyDrop", 5, 14],
    ["backBreaker", 10, 10],
    ["snapSuplex", 13, 13],
    ["dropkick", 20, 20],
    ["elbow", 10, 10],
    ["clothesline", 12, 12],
    ["headbutt", 5, 5],
    ["flyingElbow", 5, 14],
    ["flyingKnee", 10, 10],
    ["bite", 13, 13],
    ["strangle", 10, 10],
    ["salt", 12, 12],
    ["chair", 18, 18],
  ];
  for (const [id, lo, hi] of ranges) {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < 4000; i++) {
      const dmg = engine.MOVES[id].damage(a, d, rng);
      min = Math.min(min, dmg);
      max = Math.max(max, dmg);
    }
    check(`${id}: damage runs ${lo} to ${hi}`, min === lo && max === hi, `${min}-${max}`);
  }

  // The computer's flying knee used the PLAYER's strength in the original;
  // it must use the ATTACKER's own.
  check(
    "damage comes from the attacker's own strength (original bug fixed)",
    engine.MOVES.flyingKnee.damage(fighter({ strength: 9 }), fighter({ strength: 1 }), rng) === 18
  );

  check("only the four finishing holds are fatal", Object.entries(engine.MOVES).filter(([, m]) => m.fatal).length === 4);
  check("only the dropkick and the elbow skip the random roll",
    Object.entries(engine.MOVES).filter(([, m]) => !m.roll).map(([id]) => id).sort().join() === "dropkick,elbow");
}

// ------------------------------------------------------------- resolving moves
{
  const strong = fighter({ strength: 10, agility: 10, skill: 10, execution: 10, flexibility: 10 });
  const weak = fighter({ strength: 1, agility: 1, skill: 1, execution: 1, flexibility: 1 });

  check("a no-roll move is decided by the numbers alone (dropkick succeeds)", engine.resolveMove(engine.MOVES.dropkick, strong, weak, 50, rng).success);
  check("...and fails the other way round", !engine.resolveMove(engine.MOVES.dropkick, weak, strong, 50, rng).success);

  let ok = true;
  const steady = (): number => 0.5; // a fixed roll: no luck involved
  for (let i = 0; i < 300; i++) {
    const r = engine.resolveMove(engine.MOVES.cobraTwist, strong, weak, 37, steady);
    if (!r.success || r.damage !== 37) ok = false;
  }
  check("a finishing hold takes the defender's whole condition", ok);
  check("...but never a negative amount", engine.resolveMove(engine.MOVES.cobraTwist, strong, weak, -12, steady).damage === 0);

  // Even odds: attack equal to defence, both with a random 1-20, is 52.5%.
  const a = fighter({ strength: 5, execution: 5 });
  const d = fighter({ agility: 5, skill: 5 });
  let wins = 0;
  const N = 20000;
  for (let i = 0; i < N; i++) if (engine.resolveMove(engine.MOVES.punch, a, d, 50, rng).success) wins++;
  check("equal attack and defence succeed about 52.5% of the time", approx(wins / N, 0.525, 0.03), (wins / N).toFixed(3));
}

// -------------------------------------------------------------------- menus
{
  const me = fighter({ name: "ME" });
  const foe = fighter({ name: "FOE" });

  const bout = new engine.Bout(me, foe, 3, rng);
  check("the main menu has six choices", bout.menu().options.length === 6 && bout.atMainMenu);
  check("an invalid key changes nothing", bout.choose("9").lines[0] === "INVALID!" && bout.atMainMenu);

  bout.choose("1");
  check("grab leads to the lift/throw menu", bout.menu().options.length === 2 && !bout.atMainMenu);
  bout.choose("1");
  const lift = bout.menu().options;
  check("the lift menu has seven moves and the member's finisher", lift.length === 8 && lift[7].key === "8" && lift[7].label === engine.FINISHERS[2], lift[7]?.label);

  const bout2 = new engine.Bout(me, foe, 1, rng);
  bout2.choose("1");
  bout2.choose("2");
  check("throwing against the ropes offers four moves", bout2.menu().options.length === 4);

  const bout3 = new engine.Bout(me, foe, 1, rng);
  bout3.choose("4");
  check("illegal moves offer four choices", bout3.menu().options.length === 4);
  const bout4 = new engine.Bout(me, foe, 1, rng);
  bout4.choose("5");
  check("the ropes offer two moves", bout4.menu().options.length === 2);

  const weakFoe = new engine.Bout(me, fighter({ name: "FOE", endurance: 5 }), 1, rng);
  check("an exhausted opponent brings up the four finishing holds",
    weakFoe.menu().options.length === 4 && weakFoe.menu().title.includes("FINISHING"));
}

// ------------------------------------------------------- a finishing hold wins
{
  const strong = fighter({ name: "ME", strength: 10, agility: 10, skill: 10, execution: 10, flexibility: 10, endurance: 100 });
  const exhausted = fighter({ name: "FOE", strength: 1, agility: 1, skill: 1, execution: 1, flexibility: 1, endurance: 5 });

  const wins = new engine.Bout(strong, exhausted, 1, () => 0); // every pin holds
  const r1 = wins.choose("1");
  check("a successful finishing hold followed by a pin wins the bout", r1.done === "me" && r1.lines.some((l) => l.includes("WINS THE MATCH")), r1.lines.join(" | "));

  const breaks = new engine.Bout(strong, exhausted, 1, () => 0.99); // every pin is broken
  const r2 = breaks.choose("1");
  check("a broken pin lets the bout go on (and gives 5 condition back)",
    r2.done === null && r2.lines.some((l) => l.includes("BREAKS THE PIN")) && breaks.foeCondition > 0);
}

// ------------------------------------------------------------- whole bouts
function playRandom(me: engine.Fighter, foe: engine.Fighter, finisher: number): { outcome: "me" | "foe"; rounds: number } | null {
  const bout = new engine.Bout(me, foe, finisher, rng);
  for (let i = 0; i < 5000; i++) {
    const options = bout.menu().options;
    const r = bout.choose(options[Math.floor(rng() * options.length)].key);
    if (r.done) return { outcome: r.done, rounds: bout.rounds };
  }
  return null;
}

{
  let allFinish = true;
  let longest = 0;
  const outcomes = { me: 0, foe: 0 };
  for (let i = 0; i < 1500; i++) {
    const a = engine.rollAbilities(rng);
    const b = engine.rollAbilities(rng);
    const me = fighter({ ...a, name: "ME", endurance: a.endurance });
    const foe = fighter({ ...b, name: "FOE", endurance: b.endurance });
    const result = playRandom(me, foe, 1 + Math.floor(rng() * 6));
    if (!result) {
      allFinish = false;
      continue;
    }
    longest = Math.max(longest, result.rounds);
    outcomes[result.outcome]++;
  }
  check("every bout between random wrestlers finishes", allFinish);
  check("no bout runs past the round limit", longest <= engine.MAX_ROUNDS, String(longest));
  check("both wrestlers win some of the time", outcomes.me > 100 && outcomes.foe > 100, JSON.stringify(outcomes));
}

{
  const winRate = (me: engine.Fighter, foe: engine.Fighter): number => {
    let wins = 0;
    const N = 600;
    for (let i = 0; i < N; i++) if (playRandom(me, foe, 1)?.outcome === "me") wins++;
    return wins / N;
  };
  const strong = fighter({ name: "STRONG", strength: 10, agility: 10, skill: 10, execution: 10, flexibility: 10, weight: 300, endurance: 100 });
  const weak = fighter({ name: "WEAK", strength: 1, agility: 1, skill: 1, execution: 1, flexibility: 1, weight: 100, endurance: 100 });
  const even = fighter({ name: "EVEN", endurance: 50 });
  const evenToo = fighter({ name: "EVEN2", endurance: 50 });

  const up = winRate(strong, weak);
  const down = winRate(weak, strong);
  const level = winRate(even, evenToo);
  check("a much stronger wrestler nearly always wins", up >= 0.9, up.toFixed(2));
  check("a much weaker one nearly always loses", down <= 0.1, down.toFixed(2));
  check("equal wrestlers are roughly an even match", level > 0.25 && level < 0.75, level.toFixed(2));
}

// ----------------------------------------------------------------- divisions
{
  const p = engine.promote;
  check("net +10 in division 1 moves up to 2", p(10, 0, 1).division === 2 && p(10, 0, 1).promotions === 1);
  check("net +9 is not enough", p(9, 0, 1).division === 1 && p(9, 0, 1).promotions === 0);
  check("net +25 climbs two divisions (10, then 20)", p(25, 0, 1).division === 3 && p(25, 0, 1).promotions === 2);
  check("losses count against net wins", p(30, 10, 2).division === 3);
  check("division 11 is the top, however many wins", p(900, 0, 1).division === 11 && p(900, 0, 11).promotions === 0);
  check("a division-11 wrestler is champion at net +110", engine.isChampion(11, 110, 0) && engine.isChampion(11, 130, 20));
  check("...but not at +109, or below division 11", !engine.isChampion(11, 109, 0) && !engine.isChampion(10, 200, 0));
}

console.log(`\n${checks} checks, ${failures} failed.`);
if (failures > 0) process.exitCode = 1;
else console.log("All Wrestling pure-logic checks passed.");
