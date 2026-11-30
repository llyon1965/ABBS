// The list of ported games shown by "G - Games". Adding a new game means
// writing its own file (an async run(io) function, following
// invalidNumber.ts as the template) and adding one entry here - nothing
// in session.ts needs to change.
//
// Deliberately just an array, no per-game security level: the original
// gated the whole games AREA at the main menu (the "G" command's own
// minLevel, mirrored in commands.ts), not individual games within it.
// Listed alphabetically.
//
// NOT ported, deliberately (decided with the project owner):
//   * "Good Trivia" (GAMES_128_9.bas): trivia goes out of date, and it runs on
//     sysop-written question files that are not in the archive.
//   * "All American Stock Exchange" (GAMES_128_2.bas), "Big Trouble In Little
//     China" (GAMES_128_13.bas, built on a 1986 film), "Super Murder Motel"
//     (GAMES_128_8.bas) and "Empire City" (GAMES_128_5.bas, whose colonies
//     program is missing from the archive).
//   * Trade Wars: parked on its author's rights; "Quadrant Conflict" is this
//     project's own original game in the same spirit.
// "Slot Machine" and "Gambling" wagered the account's REAL BBS credit balance
// (V) in the original, which this port does not implement; they ARE ported, with
// separate PLAY-MONEY Credits that mean nothing ("Slot Machine" and, re-themed,
// "Double or Nothing"). The other in-game-money games (Between Cards,
// Luck-a-Chuck, Dice, Play Cube, Dealer's Choice) likewise use their own
// separate stake.
//
// Wordstar, Football, Dragonslayer and Presidential Campaign keep state
// shared between callers (a word / hall-of-fame champion / the current
// President in the database - see db.ts); Quadrant Conflict is a full
// persistent shared-galaxy game with its own tables (src/quadrant/); Emberhold is
// an original persistent shared fantasy game with its own tables (src/ember/); all the
// others are single-player and remember nothing.

import { GameDescriptor } from "./engine";
import * as wrestling from "./wrestling";
import * as basketball from "./basketball";
import * as battleship from "./battleship";
import * as betweenCards from "./betweenCards";
import * as boxing from "./boxing";
import * as bug from "./bug";
import * as darts from "./darts";
import * as dayOfTheWeek from "./dayOfTheWeek";
import * as dealersChoice from "./dealersChoice";
import * as depthCharge from "./depthCharge";
import * as dice from "./dice";
import * as doubleOrNothing from "./doubleOrNothing";
import * as dragonslayer from "./dragonslayer";
import * as emberhold from "./emberhold";
import * as estimate from "./estimate";
import * as findBoga from "./findBoga";
import * as flightPilot from "./flightPilot";
import * as football from "./football";
import * as galacticSpace from "./galacticSpace";
import * as gunner from "./gunner";
import * as hackerMaster from "./hackerMaster";
import * as hammurabi from "./hammurabi";
import * as hangman from "./hangman";
import * as howLong from "./howLong";
import * as hurkle from "./hurkle";
import * as invalidNumber from "./invalidNumber";
import * as journey from "./journey";
import * as joust from "./joust";
import * as lem from "./lem";
import * as literatureQuiz from "./literatureQuiz";
import * as luckAChuck from "./luckAChuck";
import * as lunar from "./lunar";
import * as manEatingRabbit from "./manEatingRabbit";
import * as nicomachus from "./nicomachus";
import * as nukem from "./nukem";
import * as paperRockScissors from "./paperRockScissors";
import * as playCube from "./playCube";
import * as presidentialCampaign from "./presidentialCampaign";
import * as quadrantConflict from "./quadrantConflict";
import * as quiz from "./quiz";
import * as slotMachine from "./slotMachine";
import * as speedway from "./speedway";
import * as starTrek from "./starTrek";
import * as war from "./war";
import * as weatherman from "./weatherman";
import * as winANumber from "./winANumber";
import * as wordstar from "./wordstar";
import * as xPotion from "./xPotion";

export const GAMES: GameDescriptor[] = [
  // The two big persistent shared games come first, then the rest alphabetically.
  { name: emberhold.NAME, description: emberhold.DESCRIPTION, run: emberhold.run },
  {
    name: quadrantConflict.NAME,
    description: quadrantConflict.DESCRIPTION,
    run: quadrantConflict.run,
  },
  { name: wrestling.NAME, description: wrestling.DESCRIPTION, run: wrestling.run },
  { name: basketball.NAME, description: basketball.DESCRIPTION, run: basketball.run },
  { name: battleship.NAME, description: battleship.DESCRIPTION, run: battleship.run },
  { name: betweenCards.NAME, description: betweenCards.DESCRIPTION, run: betweenCards.run },
  { name: boxing.NAME, description: boxing.DESCRIPTION, run: boxing.run },
  { name: bug.NAME, description: bug.DESCRIPTION, run: bug.run },
  { name: darts.NAME, description: darts.DESCRIPTION, run: darts.run },
  {
    name: dayOfTheWeek.NAME,
    description: dayOfTheWeek.DESCRIPTION,
    run: dayOfTheWeek.run,
  },
  {
    name: dealersChoice.NAME,
    description: dealersChoice.DESCRIPTION,
    run: dealersChoice.run,
  },
  { name: depthCharge.NAME, description: depthCharge.DESCRIPTION, run: depthCharge.run },
  { name: dice.NAME, description: dice.DESCRIPTION, run: dice.run },
  {
    name: doubleOrNothing.NAME,
    description: doubleOrNothing.DESCRIPTION,
    run: doubleOrNothing.run,
  },
  {
    name: dragonslayer.NAME,
    description: dragonslayer.DESCRIPTION,
    run: dragonslayer.run,
  },
  { name: estimate.NAME, description: estimate.DESCRIPTION, run: estimate.run },
  { name: findBoga.NAME, description: findBoga.DESCRIPTION, run: findBoga.run },
  { name: flightPilot.NAME, description: flightPilot.DESCRIPTION, run: flightPilot.run },
  { name: football.NAME, description: football.DESCRIPTION, run: football.run },
  { name: galacticSpace.NAME, description: galacticSpace.DESCRIPTION, run: galacticSpace.run },
  { name: gunner.NAME, description: gunner.DESCRIPTION, run: gunner.run },
  { name: hackerMaster.NAME, description: hackerMaster.DESCRIPTION, run: hackerMaster.run },
  { name: hammurabi.NAME, description: hammurabi.DESCRIPTION, run: hammurabi.run },
  { name: hangman.NAME, description: hangman.DESCRIPTION, run: hangman.run },
  { name: howLong.NAME, description: howLong.DESCRIPTION, run: howLong.run },
  { name: hurkle.NAME, description: hurkle.DESCRIPTION, run: hurkle.run },
  {
    name: invalidNumber.NAME,
    description: invalidNumber.DESCRIPTION,
    run: invalidNumber.run,
  },
  { name: journey.NAME, description: journey.DESCRIPTION, run: journey.run },
  { name: joust.NAME, description: joust.DESCRIPTION, run: joust.run },
  { name: lem.NAME, description: lem.DESCRIPTION, run: lem.run },
  {
    name: literatureQuiz.NAME,
    description: literatureQuiz.DESCRIPTION,
    run: literatureQuiz.run,
  },
  { name: luckAChuck.NAME, description: luckAChuck.DESCRIPTION, run: luckAChuck.run },
  { name: lunar.NAME, description: lunar.DESCRIPTION, run: lunar.run },
  {
    name: manEatingRabbit.NAME,
    description: manEatingRabbit.DESCRIPTION,
    run: manEatingRabbit.run,
  },
  { name: nicomachus.NAME, description: nicomachus.DESCRIPTION, run: nicomachus.run },
  { name: nukem.NAME, description: nukem.DESCRIPTION, run: nukem.run },
  {
    name: paperRockScissors.NAME,
    description: paperRockScissors.DESCRIPTION,
    run: paperRockScissors.run,
  },
  { name: playCube.NAME, description: playCube.DESCRIPTION, run: playCube.run },
  {
    name: presidentialCampaign.NAME,
    description: presidentialCampaign.DESCRIPTION,
    run: presidentialCampaign.run,
  },
  { name: quiz.NAME, description: quiz.DESCRIPTION, run: quiz.run },
  { name: slotMachine.NAME, description: slotMachine.DESCRIPTION, run: slotMachine.run },
  { name: speedway.NAME, description: speedway.DESCRIPTION, run: speedway.run },
  { name: starTrek.NAME, description: starTrek.DESCRIPTION, run: starTrek.run },
  { name: war.NAME, description: war.DESCRIPTION, run: war.run },
  { name: weatherman.NAME, description: weatherman.DESCRIPTION, run: weatherman.run },
  { name: winANumber.NAME, description: winANumber.DESCRIPTION, run: winANumber.run },
  { name: wordstar.NAME, description: wordstar.DESCRIPTION, run: wordstar.run },
  { name: xPotion.NAME, description: xPotion.DESCRIPTION, run: xPotion.run },
];
