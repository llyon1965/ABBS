// Ported from GAMES_128_9.bas lines 58000-58400 ("Wordstar"), which the
// original marks as "aa bbs-ized by Nick Smith". A word-scramble contest
// with a CHAMPION that persists between callers and between sessions:
//   * The current champion has chosen a word, and everyone else sees it
//     scrambled. Unscramble it (three guesses) to become the new champion.
//   * The new champion then picks the next word (4-15 letters), it is
//     scrambled, and the game waits for the next caller.
//   * The champion cannot play their own word.
//
// This is the port's first SHARED-STATE game: one row in the database
// (`wordstar`, see db.ts), shared by every caller. That raises a problem the
// single-player games never had: while you are thinking, someone else can
// solve the same word. So the current word is re-read on every guess, and
// becoming champion is a single compare-and-set (claimWordstar) that only
// succeeds if the word is still the one you solved - whoever's update lands
// first wins, the other is told so.
//
// Deliberate differences from the original:
//   * INFINITE LOOP. The original scrambles by removing random letters
//     (lines 58240-58330) and, if the result equals the word, tries again
//     for ever (line 58330). A word like "AAAA" or "LLLLL" has only one
//     arrangement, so it can never be scrambled - the loop never ended. On a
//     shared server that would freeze everyone. A word must use at least two
//     different letters, and the retry is capped.
//   * New words may only be letters A-Z (the original took any characters,
//     including spaces and control codes, which are then shown to every
//     other caller).
//   * The "instructions" were a text file on the original's disk
//     (<-WS.RULES) that is not part of the archive; brief rules are written
//     here instead.
//   * Guesses are re-checked against the LIVE word (see above), and a
//     champion who is displaced mid-game is told.
//   * Any word a champion sets is visible to everyone; there is no
//     profanity filter (the original had none either for this game). A
//     sysop can reset the shared row directly: UPDATE wordstar ...
//
// One quirk of the original is kept as-is: solving the word but then
// pressing return instead of choosing a new word simply gives up the title
// without penalty (line 58180).

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";
import { claimWordstar, getWordstar } from "../db";

export const NAME = "Wordstar";
export const DESCRIPTION = "Unscramble the champion's word to take the title - and set the next one.";

const MIN_WORD = 4;
const MAX_WORD = 15;
const MAX_GUESSES = 3;

const rand = (n: number): number => Math.floor(Math.random() * n);

/** Shuffles the letters; never returns the word itself (needs 2+ distinct
 *  letters, checked by the caller). */
function scramble(word: string): string {
  for (let attempt = 0; attempt < 1000; attempt++) {
    const letters = word.split("");
    for (let i = letters.length - 1; i > 0; i--) {
      const j = rand(i + 1);
      [letters[i], letters[j]] = [letters[j], letters[i]];
    }
    const shuffled = letters.join("");
    if (shuffled !== word) return shuffled;
  }
  // Practically unreachable for a word with 2+ distinct letters; rotate.
  return word.slice(1) + word[0];
}

export async function run(io: GameIO): Promise<void> {
  const me = io.playerName.toUpperCase();

  io.println();
  io.println("aa bbs-ized by Nick Smith");
  if (await io.readYesNo("\r\nWant instructions (y/n)? ")) {
    io.println();
    io.println("The champion picks a word and it is scrambled.");
    io.println("Unscramble it (you get three guesses) and");
    io.println("YOU become the champion and pick the next");
    io.println("word, 4 to 15 letters long.  The word is");
    io.println("shared by everyone who calls, so it stays");
    io.println("until somebody solves it.  The champion");
    io.println("cannot play their own word.  A blank line");
    io.println("ends your turn.");
  }

  let state = getWordstar();
  io.println();
  io.println(paint(ROLE.heading, `The current champion is ${state.champion}`));
  io.println(`The old word was ${state.old_word}`);
  io.println("We need a new champion!");
  io.println(`Can you unscramble ${paint(ROLE.key, state.scrambled)}`);

  if (state.champion.toUpperCase() === me) {
    io.println();
    io.println("Hey! That's your word!");
    return;
  }

  const target = state.word;
  let wrong = 0;
  for (;;) {
    const guess = (await io.readLine("\r\n> ")).trim().toUpperCase();
    if (guess === "") return;

    // Re-read: somebody may have solved it while we were thinking.
    state = getWordstar();
    if (state.word !== target) {
      io.println();
      io.println(paint(ROLE.warn, "Somebody else just solved it!"));
      io.println(`The new champion is ${state.champion}.`);
      return;
    }

    if (guess === target) break;

    wrong++;
    if (wrong >= MAX_GUESSES) {
      io.println();
      io.println(paint(ROLE.bad, "Wrong...The champion remains undefeated!"));
      return;
    }
    io.println();
    io.println("Incorrect ... try again.  Blank line to end!");
  }

  io.println();
  io.println(paint(ROLE.good, "Congratulations!  That is correct!"));
  io.println("As the new WORDSTAR champion");
  io.println("you must select the next word.");

  let next = "";
  for (;;) {
    const raw = (await io.readLine("\r\n> ")).trim().toUpperCase();
    if (raw === "") return;
    if (!/^[A-Z]+$/.test(raw)) {
      io.println();
      io.println("The word may only use the letters A to Z.");
      continue;
    }
    if (raw.length < MIN_WORD || raw.length > MAX_WORD) {
      io.println();
      io.println(`New word must be at least ${MIN_WORD}`);
      io.println(`but no more than ${MAX_WORD} characters long!`);
      continue;
    }
    if (new Set(raw).size < 2) {
      io.println();
      io.println("The word needs at least two different letters");
      io.println("so that it can be scrambled.");
      continue;
    }
    io.println();
    io.println(`New word is ${raw}`);
    if (await io.readYesNo("Are you sure (Y/N)? ")) {
      next = raw;
      break;
    }
  }

  io.println();
  io.println("Scrambling...");
  const scrambled = scramble(next);
  if (claimWordstar(target, next, me, scrambled)) {
    io.println();
    io.println(`New word is ${scrambled}`);
    io.println(paint(ROLE.good, `You are now the champion, ${me}!`));
  } else {
    io.println();
    io.println(paint(ROLE.warn, "Sorry - somebody else solved it and took the"));
    io.println("title a moment before you.");
  }
}
