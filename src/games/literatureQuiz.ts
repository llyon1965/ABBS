// Ported from GAMES_128_4.bas lines 11300-11750 ("Literature Quiz"). A short
// four-question multiple-choice quiz on children's literature. Each
// question shows four numbered answers; the score decides the closing
// remark (all four right, two or three right, or under two).
//
// The original's answer parser (line 930 in this file) accepted any number,
// counting a number outside 1-4 as simply wrong; here an out-of-range number
// says "Try again..." (via GameIO.readChoice) and a blank line quits, as in
// the other games. The question and answer text is the original's.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Literature Quiz";
export const DESCRIPTION = "Four multiple-choice questions on children's literature.";

interface Question {
  ask: string[];
  choices: string[];
  answer: number;
  right: string;
  wrong: string;
}

const QUESTIONS: Question[] = [
  {
    ask: ["In Pinocchio, what was the name of", "the cat?"],
    choices: ["1)Tigger, 2)Cicero, 3)Figaro, 4)Guipetto"],
    answer: 3,
    right: "Very good! Here's another.",
    wrong: "Sorry...Figaro was his name.",
  },
  {
    ask: ["From whose garden did Bugs Bunny", "steal the carrots?"],
    choices: ["1)Mr. Nixon's, 2)Elmer Fudd's,", "3)Clem Judd's, 4)Stromboli's"],
    answer: 2,
    right: "Pretty good!",
    wrong: "Too bad...It was Elmer Fudd's garden.",
  },
  {
    ask: ["In the Wizard of Oz,", "what was Dorothy's dog named"],
    choices: ["1)Cicero, 2)Trixie, 3)King, 4)Toto"],
    answer: 4,
    right: "Yea! You're a real literature giant.",
    wrong: "Back to the books,...Toto was his name.",
  },
  {
    ask: ["Who was the fair maiden who ate the", "poison apple?"],
    choices: ["1)Sleeping Beauty, 2)Cinderella,", "3)Snow White, 4)Wendy"],
    answer: 3,
    right: "Good memory!",
    wrong: "Oh, come on now...It was Snow White.",
  },
];

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("Test your knowledge of children's");
  io.println("literature.");
  io.println();
  io.println("This is a multiple-choice quiz.");
  io.println("Type a 1,2,3, or 4 after the question");
  io.println("mark. OK?");
  io.println();
  io.println("Good luck!");

  let score = 0;
  for (const q of QUESTIONS) {
    io.println();
    for (const line of q.ask) io.println(line);
    io.println();
    for (const line of q.choices) io.println(line);
    const pick = await io.readChoice("> ", 1, 4);
    if (pick === null) return;
    io.println();
    if (pick === q.answer) {
      io.println(paint(ROLE.good, q.right));
      score++;
    } else {
      io.println(paint(ROLE.bad, q.wrong));
    }
  }

  io.println();
  if (score === 4) {
    io.println(paint(ROLE.good, "Wow! That's super! You really know your"));
    io.println("nursery.  Your next quiz will be on 2nd");
    io.println("century Chinese literature (ha, ha, ha)");
  } else if (score < 2) {
    io.println(paint(ROLE.bad, "Ugh.  That was definitely not too swift."));
    io.println("Back to nursery school for you,");
    io.println("my friend.");
  } else {
    io.println("Not bad, but you might spend a little");
    io.println("more time reading the nursery greats.");
  }
}
