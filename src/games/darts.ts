// Ported from GAMES_128_1.bas lines 8000-8190 ("Darts"). The caller and
// the computer alternate throws; first to 200 points wins.
//
// Each throw type has cumulative-probability thresholds, traced from lines
// 8070-8090 (F, G, K, O) and used by lines 8110-8150 as "roll P = RND(1);
// P >= F is a bullseye (40), else P >= G is 30, else P >= K is 20, else
// P >= O is 10, else a miss":
//   throw 1 "fast overarm"  F=.65 G=.55 K=.50 O=.50  -> bullseye or miss
//                            (K and O are equal, so 10 points never occurs)
//   throw 2 "controlled"    F=.99 G=.77 K=.43 O=.01  -> mostly 10/20/30
//   throw 3 "underarm"      F=.95 G=.75 K=.45 O=.05  -> anything
//
// Both sides always throw each round, and the win check (lines 8170-8180)
// only happens AFTER the computer's throw, player first - so if both reach
// 200 in the same round the player wins, exactly as in the original.
//
// Deliberate differences from the original:
//   * Line 8045 quits on a blank line OR a line over 1 character, and line
//     8046's VAL() turns a letter or "0" into 0, which the range check at
//     8050 lets through and which then falls into throw 1's setup by
//     accident. Here a blank line still quits, but anything other than
//     1, 2 or 3 just re-prompts ("1, 2, or 3!" was the original's own
//     message for an out-of-range number).
//   * The original addressed the player by the BBS handle (NM$); so does
//     this (GameIO.playerName).

import { GameIO } from "./engine";
import { gauge, paint, ROLE } from "../screen";

export const NAME = "Darts";
export const DESCRIPTION = "Throw darts against the computer - first to 200 points wins.";

const TARGET_SCORE = 200;

interface Thresholds {
  bullseye: number;
  thirty: number;
  twenty: number;
  ten: number;
}

const THROWS: Record<number, Thresholds> = {
  1: { bullseye: 0.65, thirty: 0.55, twenty: 0.5, ten: 0.5 },
  2: { bullseye: 0.99, thirty: 0.77, twenty: 0.43, ten: 0.01 },
  3: { bullseye: 0.95, thirty: 0.75, twenty: 0.45, ten: 0.05 },
};

function resolveThrow(type: number): { points: number; message: string } {
  const t = THROWS[type];
  const p = Math.random();
  if (p >= t.bullseye) return { points: 40, message: "Bullseye!!  40 points!" };
  if (p >= t.thirty) return { points: 30, message: "30-point zone!" };
  if (p >= t.twenty) return { points: 20, message: "20-point zone" };
  if (p >= t.ten) return { points: 10, message: "Whew!  10 points." };
  return { points: 0, message: "Missed the target!  Too bad." };
}

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("In this game, you throw darts");
  io.println("at a target against the computer.");
  io.println();
  io.println(`The objective is to get ${TARGET_SCORE} points.`);
  io.println();
  io.println("Throw  Description    Probable score");
  io.println(" 1     Fast overarm   Bullseye or miss");
  io.println(" 2     Controlled     10, 20, 30 points");
  io.println(" 3     Underarm       Anything");

  let playerScore = 0;
  let computerScore = 0;
  let round = 0;

  for (;;) {
    round++;
    io.println();
    io.println(paint(ROLE.heading, `Round ${round}`));

    // The player's throw.
    let type = 0;
    for (;;) {
      const raw = (await io.readLine(`\r\n${io.playerName}'s throw (1-3)> `)).trim();
      if (raw === "") {
        io.println();
        io.println("Thanks for playing!");
        return;
      }
      if (raw === "1" || raw === "2" || raw === "3") {
        type = parseInt(raw, 10);
        break;
      }
      io.println("1, 2, or 3!");
    }

    let result = resolveThrow(type);
    io.println();
    io.println(result.message);
    playerScore += result.points;
    io.println(`Your total score = ${playerScore}  ${gauge(playerScore, TARGET_SCORE, 10)}`);

    // The computer's throw.
    const computerType = 1 + Math.floor(Math.random() * 3);
    io.println();
    io.println(`Computer picked ${computerType}`);
    result = resolveThrow(computerType);
    io.println(result.message);
    computerScore += result.points;
    io.println(`Computer's total score = ${computerScore}  ${gauge(computerScore, TARGET_SCORE, 10)}`);

    if (playerScore >= TARGET_SCORE) {
      io.println();
      io.println(paint(ROLE.good, "You're a winner!"));
      io.println(`You scored ${playerScore}`);
      io.reportScore("darts", round); // throws it took (one each per round): fewer is better
      return;
    }
    if (computerScore >= TARGET_SCORE) {
      io.println();
      io.println(paint(ROLE.bad, "Computer won"));
      return;
    }
  }
}
