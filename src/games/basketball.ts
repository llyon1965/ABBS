// Ported from GAMES_128_4.bas lines 6430-8450 ("Basketball" - the classic
// Dartmouth college basketball game, here with the Chabot College team name).
// You are the Chabot captain and playmaker; the computer plays the opposing
// team ("Dartmouth" - the name the original itself used when no other member
// was chosen; the original let you pick another member's user ID to "play
// against", but that member never actually played - it was only a name on the
// scoreboard, so the opponent has always been the computer).
//
// Each time you have the ball you call a shot:
//   1 long (30 ft) jump shot   2 short (15 ft) jump shot   3 lay up   4 set shot
// or 0 to change the defense. BOTH TEAMS SHARE ONE DEFENSE:
//   6 press   6.5 man-to-man   7 zone   7.5 none
// A larger number makes shots easier to make for both sides (every shot's
// chance of going in is proportional to D). The game clock is a play counter:
// halftime at play 50, a two-minute warning at play 92, and from play 100 on
// the game ends with a 50% chance each time it is your turn (a tie goes into
// a two-minute overtime that restarts the counter at 93). Each outcome is a
// chain of separate random tests - "made it?", then "off target?", then
// "blocked?" and so on, each with its own fresh random number - exactly as in
// the original, so the odds below are chained, not cumulative bands.
//
// Facts kept from the original that look odd but are its rules:
//   * Long and short jump shots share one set of odds (line 6940 sends both
//     to the same code, as in the classic game).
//   * The opponent wins the opening tip 60% of the time (line 6620).
//   * Changing the defense uses up a play of the clock (the counter advances
//     before line 7420 looks at what you asked for).
//   * Against the press (defense 6) a rebound can lead to a stolen pass.
//
// Deliberate differences from the original:
//   * The starting defense had to be 6-7.5 but the "new defensive alignment"
//     prompt (line 7710) only checked the lower bound, so entering a huge
//     number made every shot for both teams go in. The upper limit of 7.5
//     is enforced in both places.
//   * The final message shows who won.
//   * A blank line quits, as everywhere else.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Basketball";
export const DESCRIPTION = "College basketball - call the shots for Chabot against the computer.";

const HOME = "Chabot";
const AWAY = "Dartmouth";

type Next = "player" | "opp" | "half" | "end" | "quit";
type Step = "again" | "opp" | "half" | "quit" | "followup";

const rand = (): number => Math.random();

class Match {
  private t = 0; // the play counter (T)
  private d = 6; // the shared defense (D)
  private scoreHome = 0; // S(1)
  private scoreAway = 0; // S(0)

  constructor(private readonly io: GameIO) {}

  private say(text = ""): void {
    this.io.println(text);
  }

  private showScore(): void {
    this.say();
    this.say(paint(ROLE.heading, `Score: ${HOME} ${this.scoreHome} to ${AWAY} ${this.scoreAway}`));
  }

  private homeScores(points = 2): void {
    this.scoreHome += points;
    this.showScore();
  }

  private awayScores(points = 2): void {
    this.scoreAway += points;
    this.showScore();
  }

  /** Two free throws (lines 8140-8240). */
  private freeThrows(forHome: boolean): void {
    let made = 0;
    if (rand() <= 0.49) {
      this.say();
      this.say("Shooter makes both shots.");
      made = 2;
    } else if (rand() <= 0.75) {
      this.say();
      this.say("Shooter makes one shot and misses one.");
      made = 1;
    } else {
      this.say();
      this.say("Both shots missed.");
    }
    if (forHome) this.scoreHome += made;
    else this.scoreAway += made;
    this.showScore();
  }

  private halfTime(): void {
    this.say(paint(ROLE.heading, "   ***** End of first half *****"));
    this.say();
    this.say(`Score: ${HOME} ${this.scoreHome} ${AWAY} ${this.scoreAway}`);
  }

  /** The clock ticks on one of YOUR plays. Returns true if it is halftime. */
  private tickHome(): boolean {
    this.t += 1;
    if (this.t === 50) {
      this.halfTime();
      return true;
    }
    if (this.t === 92) {
      this.say(paint(ROLE.warn, "  *** Two minutes left in the game ***"));
    }
    return false;
  }

  private tickAway(): boolean {
    this.t += 1;
    if (this.t === 50) {
      this.halfTime();
      return true;
    }
    return false;
  }

  private async askDefense(prompt: string): Promise<number | null> {
    for (;;) {
      const d = await this.io.readDecimal(prompt);
      if (d === null) return null;
      if (d >= 6 && d <= 7.5) return d;
      this.say("Must be between 6 & 7.5");
    }
  }

  // ---- your shots (lines 6670-7370) ----

  /** A jump shot (calls 1 and 2, line 6960). */
  private async jumpShot(): Promise<Step> {
    if (this.tickHome()) return "half";
    const d = this.d;
    this.say();
    this.say("Jump shot");

    if (rand() <= (0.341 * d) / 8) {
      this.say();
      this.say(paint(ROLE.good, "Shot is good."));
      this.homeScores();
      return "opp";
    }
    if (rand() <= (0.682 * d) / 8) {
      this.say();
      this.say("Shot is off target.");
      if (((d / 6) * rand()) > 0.45) {
        this.say();
        this.say(`Rebound to ${AWAY}`);
        return "opp";
      }
      this.say();
      this.say(`${HOME} controls the rebound.`);
      if (rand() <= 0.4) return "followup";
      if (d === 6) {
        if (rand() > 0.6) {
          this.say();
          this.say(`Pass stolen by ${AWAY}`);
          this.say(" Easy layup.");
          this.awayScores();
          return "again";
        }
      }
      this.say();
      this.say("Ball passed back to you. ");
      return "again";
    }
    if (rand() <= (0.782 * d) / 8) {
      this.say("Shot is blocked. Ball controlled by ");
      if (rand() > 0.5) {
        this.say(`${AWAY}.`);
        return "opp";
      }
      this.say(`${HOME}.`);
      return "again";
    }
    if (rand() <= (0.843 * d) / 8) {
      this.say();
      this.say("Shooter is fouled. Two shots.");
      this.freeThrows(true);
      return "opp";
    }
    this.say();
    this.say(`Charging foul.  ${HOME} loses ball.`);
    return "opp";
  }

  /** Lay ups and set shots (calls 3 and 4, and the follow-up after an
   *  offensive rebound), plus the defense change (call 0) - line 7370. */
  private async closeShot(call: number): Promise<Step> {
    if (this.tickHome()) return "half";
    const d = this.d;

    if (call === 0) {
      this.say();
      const next = await this.askDefense("Your new defensive alignment is> ");
      if (next === null) return "quit";
      this.d = next;
      return "again";
    }

    this.say(call > 3 ? "Set shot." : "Lay up.");
    if (((7 / d) * rand()) <= 0.4) {
      this.say();
      this.say(paint(ROLE.good, "Shot is good. Two points."));
      this.homeScores();
      return "opp";
    }
    if (((7 / d) * rand()) <= 0.7) {
      this.say();
      this.say("Shot is off the rim.");
      if (rand() <= 2 / 3) {
        this.say(`${AWAY} controls the rebound.`);
        return "opp";
      }
      this.say();
      this.say(`${HOME} controls the rebound.`);
      if (rand() <= 0.4) return "followup";
      this.say();
      this.say("Ball passed back to you.");
      return "again";
    }
    if (((7 / d) * rand()) <= 0.875) {
      this.say();
      this.say("Shooter fouled. Two shots.");
      this.freeThrows(true);
      return "opp";
    }
    if (((7 / d) * rand()) <= 0.925) {
      this.say();
      this.say(`Shot blocked. ${AWAY}'s ball.`);
      return "opp";
    }
    this.say();
    this.say(`Charging foul.  ${HOME} loses the ball.`);
    return "opp";
  }

  private async homePossession(): Promise<Next> {
    for (;;) {
      this.say();
      const raw = (await this.io.readLine("Your shot? 1-4  (0 TO CHANGE DEFENSE)> ")).trim();
      if (raw === "") return "quit";
      if (!/^[0-4]$/.test(raw)) {
        this.say();
        this.say("Incorrect answer. Retype it. ");
        continue;
      }
      const call = parseInt(raw, 10);

      // The end of the second half, or of overtime (lines 6760-6870).
      if (rand() >= 0.5 && this.t >= 100) {
        if (this.scoreHome !== this.scoreAway) return "end";
        this.say("   ***** END OF SECOND HALF *****");
        this.say("Score at end of regulation time:");
        this.say(`        ${HOME} ${this.scoreHome} ${AWAY} ${this.scoreAway}`);
        this.say();
        this.say("Begin two minute overtime period");
        this.t = 93;
        return "half";
      }

      let step: Step = call === 1 || call === 2 ? await this.jumpShot() : await this.closeShot(call);
      while (step === "followup") step = await this.closeShot(call);

      if (step === "again") continue;
      return step;
    }
  }

  // ---- the computer's possession (lines 7730-8350) ----

  private opponentPossession(): Next {
    for (let guard = 0; guard < 500; guard++) {
      if (this.tickAway()) return "half";
      const d = this.d;
      const q1 = (10 / 4) * rand() + 1;
      let shot: "jump" | "layup" | "set" = q1 <= 2 ? "jump" : q1 <= 3 ? "layup" : "set";

      let fresh = false; // true when the trip ends and a new one starts
      while (!fresh) {
        let missed = false;
        if (shot === "jump") {
          this.say();
          this.say("Jump shot.");
          if ((8 / d) * rand() <= 0.35) {
            this.say();
            this.say(paint(ROLE.bad, "Shot is good."));
            this.awayScores();
            return "player";
          }
          if ((8 / d) * rand() <= 0.75) {
            this.say();
            this.say("Shot is off rim.");
            missed = true;
          } else if ((8 / d) * rand() <= 0.9) {
            this.say();
            this.say("Player fouled.  Two shots.");
            this.freeThrows(false);
            return "player";
          } else {
            this.say();
            this.say(`Offensive foul. ${HOME}'s ball.`);
            return "player";
          }
        } else {
          this.say();
          this.say(shot === "layup" ? "Lay up." : "Set shot.");
          if (((7 / d) * rand()) <= 0.413) {
            this.say();
            this.say(paint(ROLE.bad, "Shot is good."));
            this.awayScores();
            return "player";
          }
          this.say();
          this.say("Shot is missed.");
          missed = true;
        }

        if (!missed) break;

        // A miss: who gets the rebound?
        if (((d / 6) * rand()) <= 0.5) {
          this.say();
          this.say(`${HOME} controls the rebound.`);
          return "player";
        }
        this.say();
        this.say(`${AWAY} controls the rebound.`);
        if (d === 6 && rand() > 0.75) {
          this.say();
          this.say(`Ball stolen.  Easy lay up for ${HOME}.`);
          this.homeScores();
          fresh = true; // the computer gets the ball back after the score
          continue;
        }
        if (rand() > 0.5) {
          // An immediate follow-up shot (line 7960 -> 8030): a lay up or set
          // shot, the same type as before, whatever the first attempt was.
          if (shot === "jump") shot = "layup";
          continue;
        }
        this.say();
        this.say(`Pass back to ${AWAY} guard.`);
        fresh = true;
      }
    }
    return "player";
  }

  // ---- the whole game ----

  private tapOff(): Next {
    this.say();
    this.say(`You'll be playing against ${AWAY}`);
    this.say();
    this.say("Center jump");
    if (rand() > 3 / 5) {
      this.say(`${HOME} controls the tap.`);
      return "player";
    }
    this.say(`${AWAY} controls the tap.`);
    return "opp";
  }

  async play(): Promise<void> {
    this.say();
    this.say(paint(ROLE.heading, "This is Chabot College Basketball."));
    this.say("You will be the Chabot captain and");
    this.say("playmaker.  Call shots as follows:");
    this.say("  1.  Long (30 ft.) jump shot");
    this.say("  2.  Short (15 ft.) jump shot");
    this.say("  3.  Lay up");
    this.say("  4.  Set shot");
    this.say("Both teams will use the same defense.");
    this.say("Call defense as follows:");
    this.say("  6.  Press");
    this.say("  6.5 Man-to-man");
    this.say("  7.  Zone");
    this.say("  7.5 None");
    this.say("To change defense,");
    this.say("just type 0 as your next shot.");
    this.say();
    const start = await this.askDefense("Your starting defense will be> ");
    if (start === null) return;
    this.d = start;

    let next: Next = this.tapOff();
    for (;;) {
      if (next === "player") next = await this.homePossession();
      else if (next === "opp") next = this.opponentPossession();
      else if (next === "half") next = this.tapOff();
      else if (next === "quit") return;
      else break; // "end"
    }

    this.say(paint(ROLE.heading, "   ***** End of game *****"));
    this.say(`Final score: ${HOME} ${this.scoreHome} ${AWAY} ${this.scoreAway}`);
    this.say();
    this.say(this.scoreHome > this.scoreAway ? paint(ROLE.good, `${HOME} wins!`) : paint(ROLE.bad, `${AWAY} wins.`));
  }
}

export async function run(io: GameIO): Promise<void> {
  await new Match(io).play();
}
