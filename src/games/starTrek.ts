// Ported from GAMES_128_9.bas lines 56500-56595 ("Star Trek"). A short
// text-command duel: as captain of the Enterprise you must destroy ten
// Klingon warships before they wear you down. Each turn you give one
// command:
//   P phaser   - fire one phaser bank (2 hits, then the charge is too low to
//                hit; a phaser shot uses one of the 5 charges)
//   F photons  - a photon torpedo: a direct hit destroys TWO ships (you
//                have two)
//   A auxiliary- recharges the phasers to 5
//   W warp     - set the warp factor (over 10 is refused; over 3 burns one
//                unit of warp power a turn, and you start with 8)
//   D destruct - blow up the ship (you lose - see below)
//   S stats    H help    Q quit
// After each turn the Klingons may hit you (1 chance in 5); five hits and
// the Enterprise is destroyed. Run out of warp power and you lose too.
//
// Notes on the original, kept as-is because the game's balance depends on
// them:
//   * The auxiliary-power flag (FT) is tested but never cleared, so
//     auxiliary power is UNLIMITED. That is what makes the game winnable:
//     phasers and photons together can only ever destroy 8 of the 10 ships
//     without repeated recharges.
//   * Self-destruct says "the Klingons go too", but the ship count is not
//     reset, so it ends as a loss.
//   * Warp does nothing except drain warp power (and a factor above 3 is a
//     way to lose by running out of fuel).
//
// Deliberate differences from the original:
//   * Firing a photon torpedo with none left still subtracted one, so the
//     count went negative on the stats screen ("PHOTONS = -3"). It stays at
//     zero.
//   * A command is the first letter you type (the original read whole-line
//     text and required exactly one letter). A blank line is "Do
//     something!!", as in the original.
//   * The closing text file (<-SPOCK) is not part of the archive and is
//     not shown.

import { GameIO } from "./engine";
import { gauge, paint, ROLE } from "../screen";

export const NAME = "Star Trek";
export const DESCRIPTION = "Command the Enterprise against ten Klingon warships.";

const rand = (n: number): number => Math.floor(Math.random() * n);

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println("Welcome to the Enterprise!!");
  io.println(`You are Captain ${io.playerName} and your mission is`);
  io.println("very simple.  Eliminate all Klingon war");
  io.println("ships that invade UFP (United Federa-");
  io.println("tion of Planets) territory.");
  io.println(`Good luck Captain ${io.playerName}!!`);

  let warpPower = 8;
  let phasers = 5;
  let klingons = 10;
  let photons = 2;
  let hits = 5; // hits the Enterprise can still take
  let warp = 0;
  let stardate = 0;
  const auxiliaryAvailable = true;

  const finish = (): void => {
    if (klingons < 1) io.println(paint(ROLE.good, "You have won Captain !!!!"));
    else io.println(paint(ROLE.bad, "You have lost Captain..."));
    io.println();
    io.println("See you soon..take care my friend");
  };

  for (;;) {
    stardate++;
    io.println();
    io.println(paint(ROLE.heading, `Stardate 8386.${stardate}.`));
    if (hits < 1) {
      io.println(paint(ROLE.bad, "The Enterprise has been destroyed!!!"));
      finish();
      return;
    }
    if (klingons < 1) {
      finish();
      return;
    }

    io.println("P= Phaser F= Photons A= Auxilliary");
    io.println("W= Warp Factor D= Destruct");
    io.println("S= Stats H= Help Q= Quit");
    let command = (await io.readLine("Enter command: ")).trim().toUpperCase().charAt(0);

    if (command === "W") {
      const raw = (await io.readLine("Enter Warp Factor => ")).trim();
      warp = /^[-+]?\d+(\.\d+)?$/.test(raw) && raw.length <= 8 ? Number(raw) : 1;
      command = "W";
    }

    if (warp > 10) {
      io.println("Scotty reports: Cap'n, she cannot do that!");
      continue;
    }
    if (warp < 1) io.println("Sulu reports, Captain we are not moving.");

    io.println(`Warp Factor = ${warp}`);
    if (warp > 3) warpPower -= 1;
    if (warpPower < 1) {
      io.println(paint(ROLE.bad, "Scotty reports: We're out of fuel!"));
      finish();
      return;
    }

    if (command === "P" && phasers > 0) {
      io.println("Firing phasers!!");
      phasers -= 1;
    }
    if (phasers < 1) io.println(paint(ROLE.warn, "Checkov reports: Kepten, phasers are out!!"));
    if (command === "P" && phasers > 2) {
      io.println(paint(ROLE.good, "Sulu reports: A hit Captain!"));
      klingons -= 1;
    }
    if (command === "P" && phasers < 3) io.println("Sulu reports: A clear miss Captain.");

    if (command === "F" && photons > 0) {
      io.println(paint(ROLE.good, "Spock reports: Direct hit Sir"));
      klingons -= 2;
    }
    if (command === "F" && photons < 1) io.println("Sulu reports: Not enough power Captain.");
    if (command === "F" && klingons < 4) io.println("Uhura reports: They're sending up an SOS");
    if (command === "F" && photons > 0) photons -= 1;

    if (command === "A" && auxiliaryAvailable) {
      phasers = 5;
      io.println("Scotty reports: Aye aye Sir.");
    }

    if (command === "D") {
      io.println();
      io.println("Self destruct!!!");
      io.println(`There are ${Math.max(klingons, 0)} Klingon ships left.`);
      io.println("You can destroy them all by blowing up");
      io.println("the Enterprise. At least you will have the");
      io.println("satisfaction of killing them.");
      const sure = (await io.readLine("Press d to destruct!!=> ")).trim().toUpperCase();
      if (sure.charAt(0) !== "D") {
        io.println();
        io.println("McCoy says: That was close Jim!!");
        continue;
      }
      io.println();
      io.println("Destruct!");
      io.println("The Enterprise is blown to bits along with the Klingons.");
      io.println("The Enterprise has been destroyed!!!");
      finish();
      return;
    }

    if (command === "S") {
      io.println();
      io.println("Enterprise status report:");
      io.println(`Phasers         =${phasers}.   ${gauge(phasers, 5, 5)}`);
      io.println(`Warp Power      =${warpPower}.   ${gauge(warpPower, 8, 8)}`);
      io.println(`Photons         =${photons}.   ${gauge(photons, 2, 2)}`);
      io.println(`Klingon ships   =${Math.max(klingons, 0)}.`);
      if (phasers < 3) io.println(paint(ROLE.warn, "You are low on phaser power, try auxilliary!"));
      io.println(`You have ${photons} photon's left.`);
      if (auxiliaryAvailable) io.println("You can still use auxilliary power.");
      io.println(`Enterprise can take only ${hits} more hits!!   ${gauge(hits, 5, 5)}`);
    }

    if (command === "H") {
      io.println();
      io.println("Computer now active:");
      io.println("Hello Captain. Your mission is to destroy all enemy ");
      io.println("Klingon ships. Use your phasers as much as possible");
      io.println("then switch to photons.  If you are");
      io.println("running low on power then try auxil-");
      io.println("lary.  That is all there is to it.");
    }

    if (command === "Q") {
      io.println("Quitters never win!!");
      return;
    }

    const event = 1 + rand(5);
    if (event === 1) io.println(`Spock reports: ${Math.max(klingons, 0)} enemy ships approaching!`);
    if (event === 2) {
      io.println(paint(ROLE.bad, "Sulu reports: They hit us Captain!!"));
      hits -= 1;
    }
    if (event === 3) io.println("Spock reports: Damage to our deflector's Sir.");
    if (event === 4) io.println("Scotty reports: Cap'n!! My poor engines!");
    if (event === 5) io.println("Spock reports: Klingon's moving out of range!");
    if (command === "") io.println("Do something!!");
  }
}
