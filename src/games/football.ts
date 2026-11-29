// Ported from GAMES_128_10.bas lines 6000-9010 ("Football" - the original's
// "Video Football", written "with help from Bob Fraga of The Electronic
// Playground BBS"). You are the quarterback of your own team and call every
// offensive play against the computer's team.
//
// The field is a number line, X = 0..100 yards from your goal line (0) to
// the opponent's (100). Your team (possession P=0) drives UP the field, the
// computer's (P=1) drives DOWN it; "sign" = 1-2P is +1 or -1. Whenever the
// ball reaches 0 or 100 the end-zone rules (lines 8250-8290) decide between
// touchdown, safety and touchback from WHO had the ball and whether the
// possession has changed on the play.
//
// Plays (you choose; the computer picks by the rules in lines 7720-8030):
//   1 simple run   2 tricky run   3 short pass   4 long pass
//   5 punt         6 quick kick   7 place kick
// Each play draws its yardage from the original's cubic random curves (the
// exact formulas are in the code below, straight from lines 7010-7540). Runs
// can fumble, passes can be sacked, incomplete or intercepted, punts get a
// run-back on fourth down, and a place kick can be blocked, short, wide or
// good. A first down needs 10 yards within four downs. Touchdown = 6 plus 1
// for the kick (20% of the time the kick is missed); field goal 3; safety 2.
// Every play there is a 10% chance of an offside penalty (unless the ball is
// within 10 yards of a goal line): when it is against the computer you choose
// whether to accept it; when it is against you the computer decides.
//
// The game lasts until play 100 and then ends with a 20% chance each further
// play. Beat the computer to become the FOOTBALL CHAMPION: that name is kept
// between callers (in the `game_champions` table) and is used as the
// OPPONENT'S team name in the next game. With no champion yet, the opposing
// team is "SYSOP", as in the original.
//
// Deliberate differences from the original:
//   * The C128 screen graphics (the field, the scoreboard, cursor motion) are
//     replaced by a simple text field and score lines; the timing delay loops
//     are dropped.
//   * Turning the ball over on downs printed nothing but a fresh "first down"
//     for the other side; it now also says "TURNOVER ON DOWNS".
//   * A blank line at the play prompt quits (the original also quit on any
//     non-number); anything else that isn't 1-7 is "illegal play".
//   * If you ARE the reigning champion the opponent is called "SYSOP" rather
//     than by your own name.
//   * Bob Fraga's BBS phone number is not reproduced.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";
import { getGameChampion, setGameChampion } from "../db";

export const NAME = "Football";
export const DESCRIPTION = "Video football - call the plays as quarterback against the computer.";

const GAME = "football";
const PLAYS = ["SIMPLE RUN", "TRICKY RUN", "SHORT PASS", "LONG PASS", "PUNT", "QUICK KICK", "PLACE KICK"];

type Result = "won" | "lost" | "quit";

class Match {
  private p = 0; // team with the ball: 0 = you, 1 = the computer
  private x = 0; // ball position, 0..100
  private o2 = 0; // where this series of downs began
  private down = 1;
  private plays = 0;
  private readonly score: [number, number] = [0, 0];

  constructor(
    private readonly io: GameIO,
    private readonly me: string,
    private readonly opp: string
  ) {}

  // ---- small helpers ----

  private say(text = ""): void {
    this.io.println(text);
  }
  private name(team: number): string {
    return team === 0 ? this.me : this.opp;
  }
  private get dir(): number {
    return 1 - 2 * this.p;
  }
  private yardsGained(): number {
    return this.p * (this.o2 - this.x) + (1 - this.p) * (this.x - this.o2);
  }

  private field(): void {
    const spot = Math.max(0, Math.min(49, Math.round(this.x / 2)));
    const track = Array.from({ length: 50 }, (_, i) => (i === spot ? "O" : "-")).join("");
    this.say();
    this.say(` ${this.me}${" ".repeat(Math.max(1, 52 - this.me.length - this.opp.length))}${this.opp}`);
    this.say(`|${track}|`);
  }

  private printScore(): void {
    this.say();
    this.say(paint(ROLE.heading, `SCORE: ${this.score[0]}  TO ${this.score[1]}`));
    this.say(`  ${this.me} ${this.score[0]}     ${this.opp} ${this.score[1]}`);
  }

  private ballOn(): void {
    if (this.x > 50) this.say(`BALL ON ${this.opp} ${Math.round(100 - this.x)} YARD LINE`);
    else this.say(`BALL ON ${this.me} ${Math.round(this.x)} YARD LINE`);
  }

  private firstDown(): void {
    this.o2 = this.x;
    this.down = 1;
    this.say(paint(this.p === 0 ? ROLE.good : ROLE.warn, `***FIRST DOWN ${this.name(this.p)}***`));
    this.say();
  }

  private startDrive(): void {
    this.ballOn();
    this.firstDown();
  }

  private listPlays(): void {
    this.say();
    PLAYS.forEach((play, i) => this.say(`          ${i + 1} = ${play}`));
  }

  // ---- kickoffs, returns and scoring (lines 6420-6620, 8250-8580) ----

  /** A kickoff to `receiver` (lines 6420-6530). `startX` overrides the
   *  kicking spot (a safety kick starts from the 20, line 8340). */
  private async kickoffFor(receiver: number, startX?: number): Promise<void> {
    this.p = receiver;
    this.x = startX ?? 40 + (1 - receiver) * 20;
    const qt = Math.floor(200 * Math.pow(Math.random() - 0.5, 3) + 55);
    this.say(`${qt} YARD KICKOFF`);
    this.x = this.x - (1 - 2 * receiver) * qt;
    if (Math.abs(this.x - 50) >= 50) {
      this.say(`TOUCHBACK FOR ${this.name(receiver)}`);
      this.x = 20 + receiver * 60;
      this.printScore();
      this.startDrive();
      return;
    }
    await this.runBack(receiver);
  }

  /** The receiving team returns a kick (lines 6490-6530). */
  private async runBack(receiver: number): Promise<void> {
    this.p = receiver;
    const qt =
      Math.floor(50 * Math.pow(Math.random(), 2)) +
      (1 - receiver) * Math.floor(50 * Math.pow(Math.random(), 4));
    this.x += (1 - 2 * receiver) * qt;
    if (Math.abs(this.x - 50) >= 50) {
      this.say("RUN BACK FOR");
      await this.touchdown(receiver);
      return;
    }
    this.say(`${qt} YARD RUN BACK`);
    this.startDrive();
  }

  private async touchdown(scorer: number): Promise<void> {
    this.say(paint(scorer === 0 ? ROLE.good : ROLE.bad, "TOUCHDOWN! ***"));
    if (Math.random() > 0.8) {
      this.say("THE KICK IS OFF TO THE SIDE");
      this.score[scorer] += 6;
    } else {
      this.score[scorer] += 7;
      this.say("THE KICK IS GOOD");
    }
    await this.afterScore(scorer);
  }

  private async afterScore(scorer: number): Promise<void> {
    this.printScore();
    this.say();
    this.say(`${this.name(scorer)} KICK OFF.`);
    await this.kickoffFor(1 - scorer);
  }

  private async safety(offense: number): Promise<void> {
    this.score[1 - offense] += 2;
    this.say(paint(offense === 1 ? ROLE.good : ROLE.bad, "SAFETY**"));
    this.printScore();
    this.say(`${this.name(offense)} KICK OFF FROM`);
    this.say("THE 20 YARD LINE");
    await this.kickoffFor(1 - offense, 20 + offense * 60);
  }

  private touchback(offense: number): void {
    this.say("TOUCHBACK");
    this.p = 1 - offense;
    this.x = 20 + this.p * 60;
    this.printScore();
    this.startDrive();
  }

  /** The ball has reached a goal line (lines 8250-8290). */
  private async endZone(turnover: boolean): Promise<void> {
    const e = this.x >= 100 ? 1 : 0;
    const index = 1 + e + (turnover ? 2 : 0) + 4 * this.p;
    switch (index) {
      case 1:
      case 6:
        return this.safety(this.p);
      case 2:
      case 5:
        return this.touchdown(this.p);
      case 3:
      case 8:
        this.say(`TOUCHDOWN FOR ${this.name(1 - this.p)}*`);
        return this.touchdown(1 - this.p);
      default:
        this.touchback(this.p);
    }
  }

  // ---- after a play (lines 8040-8240) ----

  private async advance(qt: number, turnover: boolean): Promise<void> {
    const q0 = this.x;
    this.x += this.dir * qt;
    if (Math.abs(this.x - 50) >= 50) return this.endZone(turnover);
    return this.reportGain(qt, q0, turnover);
  }

  private async reportGain(qt: number, q0: number, turnover: boolean): Promise<void> {
    if (qt === 0) this.say("NO GAIN");
    else this.say(`${Math.abs(qt)} YARD ${qt < 0 ? "LOSS" : "GAIN"}`);
    if (Math.abs(q0 - 50) <= 40 && Math.random() < 0.1) return this.penalty(qt, q0, turnover);
    return this.settle(turnover);
  }

  /** Down and distance bookkeeping (lines 8120-8240). */
  private async settle(turnover: boolean): Promise<void> {
    this.ballOn();
    if (turnover) {
      this.p = 1 - this.p;
      this.firstDown();
      return;
    }
    const gain = this.yardsGained();
    if (gain >= 10) {
      this.firstDown();
      return;
    }
    if (this.down === 4) {
      this.say(paint(ROLE.warn, "TURNOVER ON DOWNS"));
      this.p = 1 - this.p;
      this.firstDown();
      return;
    }
    this.down += 1;
    this.say(`DOWN ${this.down}`);
    if ((this.o2 - 50) * (1 - 2 * this.p) < 40) {
      this.say(`YARDS TO GO: ${Math.round(10 - gain)}`);
    } else {
      this.say("GOAL TO GO");
    }
    this.say();
  }

  private async penalty(qt: number, q0: number, turnover: boolean): Promise<void> {
    const tm = Math.floor(2 * Math.random()); // which team was offside
    this.say(`${this.name(tm)} OFFSIDES/5 YARD PENALTY`);
    this.say();

    let accept: boolean;
    if (tm === 0) {
      // Your team is offside: the computer decides (lines 8660-8770).
      const gain = this.yardsGained();
      if (this.p === 1) accept = qt <= 5 || turnover || (this.down >= 4 && gain < 10);
      else accept = !(qt <= 0 || turnover || gain < 3 * this.down - 2);
      this.say(accept ? "PENALTY ACCEPTED." : "PENALTY REFUSED.");
    } else {
      accept = await this.io.readYesNo("DO YOU ACCEPT THE PENALTY (Y/N)? ");
    }

    if (!accept) return this.settle(turnover);

    this.down -= 1; // the down is replayed
    this.x = this.p !== tm ? q0 + this.dir * 5 : q0 - this.dir * 5;
    return this.settle(false);
  }

  // ---- the plays (lines 7010-7710) ----

  private async fumble(qt: number): Promise<void> {
    const q0 = this.x;
    this.x += this.dir * qt;
    if (Math.abs(this.x - 50) >= 50) {
      this.say(paint(ROLE.bad, "***FUMBLE."));
      return this.endZone(true);
    }
    this.say(paint(ROLE.bad, "FUMBLE AFTER"));
    return this.reportGain(qt, q0, true);
  }

  private async incomplete(): Promise<void> {
    this.say(Math.random() < 0.3 ? "BATTED DOWN.  " : "INCOMPLETE.  ");
    return this.advance(0, false);
  }

  private async interception(qt: number): Promise<void> {
    if (this.down === 4) return this.incomplete();
    this.say(paint(ROLE.bad, "INTERCEPTED."));
    this.x += this.dir * qt;
    if (Math.abs(this.x - 50) >= 50) return this.endZone(true);
    return this.settle(true);
  }

  private async punt(r: number, q1: number): Promise<void> {
    let qt = Math.floor(100 * Math.pow(r - 0.5, 3) + 35);
    if (this.down !== 4) qt = Math.floor(qt * 1.3);
    this.say(`${qt} YARD PUNT`);
    // Only a fourth-down punt that stays on the field gets a run-back.
    if (Math.abs(this.x + qt * this.dir - 50) < 50 && this.down >= 4) {
      const back = Math.floor(Math.pow(q1, 2) * 20);
      this.say(`${back} YARD RUN BACK`);
      qt -= back;
    }
    this.x += this.dir * qt;
    if (Math.abs(this.x - 50) >= 50) return this.endZone(true);
    return this.settle(true);
  }

  private async placeKick(r: number, q1: number): Promise<void> {
    const qt = Math.floor(100 * Math.pow(r - 0.5, 3) + 35);
    if (q1 <= 0.15) {
      this.say(paint(ROLE.warn, "**KICK BLOCKED**"));
      this.x -= 5 * this.dir;
      this.p = 1 - this.p;
      this.startDrive();
      return;
    }
    this.x += this.dir * qt;
    if (Math.abs(this.x - 50) >= 60) {
      if (q1 > 0.5) {
        this.say(paint(this.p === 0 ? ROLE.good : ROLE.bad, "**FIELD GOAL**"));
        this.score[this.p] += 3;
        return this.afterScore(this.p);
      }
      this.say("THE KICK IS WIDE");
      this.touchback(this.p);
      return;
    }
    this.say("KICK IS SHORT.");
    if (Math.abs(this.x - 50) >= 50) {
      this.touchback(this.p);
      return;
    }
    this.p = 1 - this.p;
    return this.runBack(this.p);
  }

  private async runPlay(mt: number): Promise<void> {
    this.say(`${PLAYS[mt - 1]}.  `);
    const r = Math.random() * (0.98 + this.dir * 0.02);
    const q1 = Math.random();

    switch (mt) {
      case 1: {
        const qt = Math.floor(24 * Math.pow(r - 0.5, 3) + 3);
        if (Math.random() < 0.05) return this.fumble(qt);
        return this.advance(qt, false);
      }
      case 2: {
        const qt = Math.floor(20 * r - 5);
        if (Math.random() > 0.1) return this.advance(qt, false);
        return this.fumble(qt);
      }
      case 3: {
        const qt = Math.floor(60 * Math.pow(q1 - 0.5, 3) + 10);
        if (r < 0.05) return this.interception(qt);
        if (r < 0.15) {
          this.say("QUARTERBACK SACKED.  ");
          return this.advance(-Math.floor(10 * q1), false);
        }
        if (r < 0.55) return this.incomplete();
        this.say("COMPLETE.  ");
        return this.advance(qt, false);
      }
      case 4: {
        const qt = Math.floor(160 * Math.pow(q1 - 0.5, 3) + 30);
        if (r < 0.1) return this.interception(qt);
        if (r < 0.3) {
          this.say("QUARTERBACK SACKED.  ");
          return this.advance(-Math.floor(15 * q1 + 3), false);
        }
        if (r < 0.75) return this.incomplete();
        this.say("COMPLETE.  ");
        return this.advance(qt, false);
      }
      case 5:
      case 6:
        return this.punt(r, q1);
      default:
        return this.placeKick(r, q1);
    }
  }

  // ---- the computer's play calling (lines 7720-8030) ----

  private computerChoosesPlay(): number {
    const runOrShortPass = (): number => (Math.random() > 1 / 3 ? 1 : 3);
    const { down, x, o2 } = this;

    if (down <= 1) return runOrShortPass();
    if (down === 4) {
      if (x > 30) return 5; // punt
      if (10 + x - o2 < 3 || x < 3) return runOrShortPass();
      return 7; // place kick
    }
    if (10 + x - o2 < 5 || x < 5) return runOrShortPass();
    if (x <= 10) return 2 + Math.floor(2 * Math.random());
    if (x > o2 && down >= 3 && x >= 45) {
      return Math.random() > 1 / 4 ? 4 : 6;
    }
    return 2 + Math.floor(2 * Math.random()) * 2;
  }

  private async askPlay(): Promise<number | null> {
    for (;;) {
      const raw = (await this.io.readLine("WHICH PLAY (? FOR LIST)> ")).trim();
      if (raw === "") return null;
      if (raw.startsWith("?")) {
        this.listPlays();
        continue;
      }
      if (/^[1-7]$/.test(raw)) return parseInt(raw, 10);
      this.say("ILLEGAL PLAY NUMBER, PLEASE RETYPE");
    }
  }

  // ---- the whole game ----

  async play(): Promise<Result> {
    const toss = Math.floor(Math.random() * 2);
    this.say(`${this.name(toss)} WON THE TOSS.`);
    let receiver = 0;
    if (toss === 1) {
      this.say();
      this.say(`${this.opp} ELECT TO RECEIVE.`);
      receiver = 1;
    } else {
      for (;;) {
        this.say();
        this.say("DO YOU ELECT TO KICK");
        const raw = (await this.io.readLine("OR RECEIVE (K/R)> ")).trim().toUpperCase();
        if (raw === "") return "quit";
        if (raw[0] === "K") {
          receiver = 1;
          break;
        }
        if (raw[0] === "R") {
          receiver = 0;
          break;
        }
        this.say("PLEASE TYPE 'K' OR 'R'");
      }
    }
    await this.kickoffFor(receiver);

    for (;;) {
      this.plays += 1;
      if (this.plays === 30 && Math.random() <= 1 / 3) {
        this.say();
        this.say("GAME DELAYED.  DOG ON THE FIELD.");
        this.say("THE OFFICIALS ARE TRYING TO CATCH THE");
        this.say("MUTT NEAR MID FIELD.");
        this.say();
        this.say("THE DOG HAS NOW BEEN REMOVED AND PLAY");
        this.say("CAN RESUME.");
        this.say();
      }
      if (this.plays === 50) {
        this.say();
        this.say("                HALF TIME");
      }
      if (this.plays >= 100 && Math.random() <= 0.2) break;

      this.field();
      let mt: number;
      if (this.p === 1) {
        mt = this.computerChoosesPlay();
        this.say();
        this.say(`${this.opp} CALLS:`);
      } else {
        this.say();
        this.say(`NEXT PLAY #${this.plays}`);
        const choice = await this.askPlay();
        if (choice === null) return "quit";
        mt = choice;
      }
      await this.runPlay(mt);
    }

    this.say();
    this.say(paint(ROLE.heading, "**THE GAME'S OVER**"));
    this.say(paint(this.score[0] > this.score[1] ? ROLE.good : ROLE.bad, `FINAL SCORE:  ${this.me} ${this.score[0]}   ${this.opp} ${this.score[1]}`));
    return this.score[0] > this.score[1] ? "won" : "lost";
  }
}

export async function run(io: GameIO): Promise<void> {
  const me = io.playerName.toUpperCase();

  for (;;) {
    const record = getGameChampion(GAME);
    const opponent = record && record.champion.toUpperCase() !== me ? record.champion.toUpperCase() : "SYSOP";

    io.println();
    io.println(paint(ROLE.heading, "               FOOTBALL"));
    io.println();
    io.println("      THIS IS VIDEO FOOTBALL.");
    io.println(" WITH HELP FROM BOB FRAGA");
    io.println(" OF THE ELECTRONIC PLAYGROUND BBS");
    io.println();
    io.println(" YOU WILL QUARTERBACK THE");
    io.println(` ${me} TEAM AND`);
    io.println(" CALL THE PLAYS AS FOLLOWS:");
    io.println();
    PLAYS.forEach((play, i) => io.println(`          ${i + 1} = ${play}`));
    io.println();

    const result = await new Match(io, me, opponent).play();
    if (result === "quit") return;

    if (result === "won") {
      io.println();
      io.println(paint(ROLE.good, "YOU'VE WON, YOUR ATHLETIC SKILLS"));
      io.println(paint(ROLE.good, "HAVE GIVEN YOU CHAMPIONSHIP STATUS."));
      io.println("UPDATING THE HALL OF FAME RECORDS...");
      setGameChampion(GAME, io.playerName);
      return;
    }

    if (!(await io.readYesNo("\r\nDo you want another game (Y/N)? "))) return;
  }
}
