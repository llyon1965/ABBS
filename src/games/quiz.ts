// Ported from GAMES_128_5.bas lines 20030-21200 ("Quiz"). A multiple-choice
// quiz: each question shows four choices (A-D), you answer with a letter,
// and at the end you are told how many you got right and the percentage.
// The original was data-driven (a DATA block of 7 items per question - the
// text, a blank line, four choices and the answer letter - ending in "ZZ",
// with the question count worked out by counting them); here the questions
// are the QUESTIONS array below, and adding one is just adding an entry.
//
// The questions are the original's: period in-jokes about the All American
// BBS and Commodore computers.
//
// Deliberate differences from the original:
//   * "TRY AGAIN" CRASHED. The retry restarted at line 20030 without
//     resetting the question counter QT or the score LO, so the second time
//     round QT became 80/7 = 11.4 (it kept counting from 10), the score kept
//     accumulating, and the READ ran off the end of the DATA into an "OUT OF
//     DATA ERROR". Every play starts fresh.
//   * A wrong answer just said "You missed it."; it now also shows the
//     correct letter.
//   * TWO QUESTIONS CHANGED. Original question 8 ("Who is the worst
//     programmer?" with the answer "all of the above", naming three real
//     people) is replaced by "What does BBS stand for?"; and the joke wrong
//     answer to question 9 ("12 of the finest women in the U.S.") now reads
//     "12 of the finest bakers in the U.S.". Both original texts are noted
//     below beside the replacements, so they can be put back.
//   * The original's "Good!" / "You missed it." pauses (a one-second delay
//     loop) and its 22-column word-wrapping routine are dropped.
//   * A blank line quits, as everywhere else. (The original also quit on any
//     answer longer than 3 characters; anything else that isn't A-D just
//     re-asks with the original's message.)
//
// The original restricted the quiz to a minimum security level; this port
// gates the whole games area instead.

import { GameIO } from "./engine";
import { gauge, paint, ROLE } from "../screen";

export const NAME = "Quiz";
export const DESCRIPTION = "A multiple-choice quiz about the BBS, computers and a little history.";

interface Question {
  text: string;
  choices: [string, string, string, string];
  answer: "A" | "B" | "C" | "D";
}

const QUESTIONS: Question[] = [
  {
    text: "What is the best source for Commodore software?",
    choices: ["Write your own", "Friends", "Discount store", "All American BBS"],
    answer: "D",
  },
  {
    text: "What BBS is the best ever?",
    choices: ["All American", "6485", "Color 64", "Crash-Net"],
    answer: "A",
  },
  {
    text: "Who wrote the Star-Spangled Banner?",
    choices: ["Francis Scott Key", "Betsy Ross", "Jimmy Carter", "Paul Revere"],
    answer: "A",
  },
  {
    text: "Who is the most fantastic computer programmer?",
    choices: ["Ken Pletzer", "Ivory Joe", "Nick Smith", "Ronald Reagan"],
    answer: "C",
  },
  {
    text: "Which Eagle Nest resident recently won tickets to the 1983 World Series?",
    choices: ["Robert Carter", "Billy Bob", "Jimmy Carter", "John Doe"],
    answer: "A",
  },
  {
    text: "Which of the following is considered dangerous:",
    choices: [
      "Pirating software",
      "Making phone calls without paying for them",
      "Calling Nick Smith bad names",
      "All of the above",
    ],
    answer: "D",
  },
  {
    text: "Which computer is the best?",
    choices: ["Commodore Amiga", "Commodore 128", "Commodore 64", "All of the above"],
    answer: "D",
  },
  // Original question 8: "Who is the worst programmer?" - A. Ken Pletzer,
  // B. Ivory Joe, C. Greg Pfountz, D. All of the above (answer D). Replaced.
  {
    text: "What does BBS stand for?",
    choices: ["Bulletin Board System", "Big Blue Screen", "Basic Boot Sector", "Bad Boys Society"],
    answer: "A",
  },
  // Original choice A of question 9: "12 of the finest women in the U.S."
  {
    text: "What is a baker's dozen?",
    choices: ["12 of the finest bakers in the U.S.", "13", "The computer is dumb", "Only kids know"],
    answer: "B",
  },
  {
    text: "4+10=",
    choices: ["13", "14", "4", "11"],
    answer: "B",
  },
];

const LETTERS = ["A", "B", "C", "D"];

export async function run(io: GameIO): Promise<void> {
  for (;;) {
    io.println();
    io.println(paint(ROLE.heading, `A ${QUESTIONS.length} QUESTION QUIZ`));

    let correct = 0;
    for (let n = 0; n < QUESTIONS.length; n++) {
      const q = QUESTIONS[n];
      io.println();
      io.println(`${n + 1}. ${q.text}`);
      io.println();
      q.choices.forEach((choice, i) => io.println(` ${LETTERS[i]}. ${choice}`));

      for (;;) {
        const raw = (await io.readLine("> ")).trim().toUpperCase();
        if (raw === "") return;
        if (!LETTERS.includes(raw)) {
          io.println();
          io.println("Answer can only be A, B, C, or D.");
          continue;
        }
        io.println();
        if (raw === q.answer) {
          io.println(paint(ROLE.good, "Good!"));
          correct++;
        } else {
          io.println(paint(ROLE.bad, `You missed it.  The answer was ${q.answer}.`));
        }
        break;
      }
    }

    const percent = Math.floor((correct / QUESTIONS.length) * 100);
    io.println();
    io.println("That's all");
    io.println();
    io.println(`You got ${correct} out of ${QUESTIONS.length}`);
    io.println(`correct which is ${percent}%.`);
    io.println(gauge(correct, QUESTIONS.length));

    if (!(await io.readYesNo("\r\nTry again? (Y/N) "))) return;
  }
}
