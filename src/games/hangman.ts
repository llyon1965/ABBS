// Ported from GAMES_128_9.bas lines 56000-56320 ("Hangman"), which the
// original marks "conversion by Nick Smith". The computer picks a secret
// word; the caller guesses letters one at a time. Each wrong letter adds a
// body part to the hanged man - head, arms, legs, feet, hands, hair, ears -
// and the eighth wrong guess hangs you. Guess every letter to win.
//
// The original read its words from disk files (<-HANGWORDS1, 2, ...) that
// are not part of the archive, so this port carries its own word list
// (below). Words are lower-case letters only, as the original required
// (lines 56045-56060 discard any other character).
//
// Deliberate differences from the original:
//   * The picture used C128 cursor-movement and graphics characters; it is
//     redrawn in plain ASCII, with the parts added in the same order.
//   * Losing revealed nothing but "the hangman hung you high"; the word is
//     now shown (a kindness, not a rule change).
//   * The original read a single keypress; here a guess is one letter typed
//     and entered. A blank line aborts (the original's "c/r aborts").
//   * Guessing a letter you already tried is harmless ("bad memory - eh?")
//     and a non-letter is refused without penalty, as before.

import { GameIO } from "./engine";
import { gauge, paint, ROLE } from "../screen";

export const NAME = "Hangman";
export const DESCRIPTION = "Guess the hidden word one letter at a time before the hangman gets you.";

const MAX_WRONG = 8;
const PARTS = ["head", "arms", "legs", "feet", "hands", "hair", "ears"];

const WORDS = [
  "computer", "keyboard", "monitor", "printer", "software", "hardware", "program", "modem",
  "network", "internet", "database", "terminal", "graphics", "machine", "circuit", "battery",
  "antenna", "railroad", "airplane", "elephant", "giraffe", "crocodile", "dolphin", "penguin",
  "kangaroo", "butterfly", "dinosaur", "octopus", "squirrel", "hedgehog", "mountain", "volcano",
  "waterfall", "desert", "island", "glacier", "harbor", "meadow", "canyon", "forest",
  "library", "hospital", "museum", "theater", "stadium", "kitchen", "bakery", "factory",
  "village", "castle", "pyramid", "lighthouse", "bridge", "tunnel", "highway", "station",
  "chocolate", "sandwich", "spaghetti", "pancake", "pineapple", "strawberry", "blueberry",
  "cucumber", "broccoli", "pumpkin", "mushroom", "avocado", "coconut", "cinnamon", "vanilla",
  "adventure", "mystery", "fantasy", "history", "science", "geography", "language", "grammar",
  "alphabet", "sentence", "paragraph", "dictionary", "notebook", "pencil", "eraser", "calendar",
  "telephone", "telescope", "microscope", "compass", "thermometer", "magnet", "rocket", "planet",
  "galaxy", "asteroid", "gravity", "eclipse", "satellite", "astronaut", "universe", "meteor",
  "guitar", "trumpet", "violin", "saxophone", "orchestra", "melody", "harmony", "rhythm",
  "football", "baseball", "swimming", "wrestling", "marathon", "trophy", "champion", "referee",
  "lightning", "thunder", "blizzard", "hurricane", "rainbow", "sunshine", "snowflake", "breeze",
  "treasure", "pirate", "dragon", "wizard", "knight", "princess", "monster", "journey",
  "friendship", "courage", "freedom", "wisdom", "patience", "honesty", "kindness", "curiosity",
];

/** The hanged man, built up part by part (stage 0-7). */
function picture(stage: number): string[] {
  const has = (n: number): boolean => stage >= n;
  const lines = [
    " +------+",
    " |      |",
    has(6) ? " |    !!!!!" : " |",
    has(1) ? " |     ---" : " |",
    has(1) ? (has(7) ? " |   @(. .)@" : " |    (. .)") : " |",
    has(1) ? " |     ---" : " |",
    has(2) ? (has(5) ? " |   o/|\\o" : " |    /|\\") : " |",
    has(3) ? " |     / \\" : " |",
    has(4) ? " |    _/ \\_" : " |",
    "_|_",
  ];
  return lines;
}

export async function run(io: GameIO): Promise<void> {
  const word = WORDS[Math.floor(Math.random() * WORDS.length)];
  const found: boolean[] = word.split("").map(() => false);
  const used: string[] = [];
  let wrong = 0;

  io.println();
  io.println(paint(ROLE.heading, "              hangman"));

  for (;;) {
    if (used.length > 0) {
      io.println();
      io.println(`Letters used... ${used.join(" ")}`);
    }
    io.println();
    for (const line of picture(wrong)) io.println(line);
    io.println();
    io.println(paint(ROLE.key, word.split("").map((c, i) => (found[i] ? c : "-")).join(" ")));
    io.println(`Tries left ${gauge(MAX_WRONG - wrong, MAX_WRONG)} ${MAX_WRONG - wrong}/${MAX_WRONG}`);

    const raw = (await io.readLine("\r\nNext guess? (return aborts) ")).trim().toLowerCase();
    if (raw === "") return;
    if (raw.length !== 1 || raw < "a" || raw > "z") {
      io.println();
      io.println("Must be a letter!");
      continue;
    }

    if (used.includes(raw)) {
      io.println();
      io.println("Bad memory - eh?");
      continue;
    }
    used.push(raw);

    if (word.includes(raw)) {
      word.split("").forEach((c, i) => {
        if (c === raw) found[i] = true;
      });
      io.println();
      io.println(paint(ROLE.good, `Yes, there's a ${raw}`));
      if (found.every(Boolean)) {
        io.println();
        io.println(paint(ROLE.good, `You got it... ${word}`));
        return;
      }
      continue;
    }

    wrong++;
    if (wrong >= MAX_WRONG) {
      io.println();
      for (const line of picture(7)) io.println(line);
      io.println();
      io.println(paint(ROLE.bad, "The hangman hung you high!!!"));
      io.println(`The word was ${word}.`);
      return;
    }
    io.println();
    io.println(paint(ROLE.bad, `Sorry, add the ${PARTS[wrong - 1]}`));
  }
}
