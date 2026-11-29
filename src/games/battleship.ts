// Adapted from GAMES_128_13.bas lines 30000-33000 ("Battleship").
//
// WHAT THE ORIGINAL WAS: a game between the CALLER and the live SYSOP. The
// sysop had to be at the console and press "\" to accept the challenge, laid
// out his own fleet by hand on a second screen and fired his own shots by
// hand; it needed a Commodore colour-graphics terminal; and it staked REAL
// BBS credits (50 for each ship you sank, minus 50 for each of yours the
// sysop sank, plus 50 to the winner - lines 30060-30080 and 32720).
//
// WHAT THIS IS: the same game with the computer playing the sysop's part -
// an ADAPTATION, not a port. The rules, the fleet and the way ships are
// placed are the original's; the opponent's ship placement and shooting are
// new (random placement and a hunt-and-target AI). No credits change hands,
// nobody has to be at the console, and any terminal will do.
//
// The rules (from the source):
//   * A 10x10 sea: rows A-J, columns 1-10 (the original took "0" for 10).
//   * Each side has five ships: Carrier (5 squares), Battleship (4),
//     Submarine (3), Destroyer (3), P.T. Boat (2).
//   * You place a ship by naming its first square and Horizontal or Vertical.
//     It runs from that square toward the larger numbers/letters if it fits
//     on the board, otherwise back toward the smaller ones (lines 30225-30235
//     - "H and I<13" for the carrier, and so on); it may not overlap another
//     ship ("REENTER!").
//   * Who fires first is a coin toss (line 30902), and shots then strictly
//     alternate, a hit giving no extra turn.
//   * "K" at the target prompt surrenders (lines 32147-32149).
//   * A ship is sunk when all its squares are hit; sink all five to win.
//
// Deliberate differences from the original (beyond the opponent):
//   * The original drew ONE board per side showing your own fleet and your own
//     shots together (a shot marker was not drawn where it landed on one of
//     your own ship squares). Two boards are shown: your fleet with the
//     enemy's shots on it, and your view of the enemy's waters.
//   * Firing at a square you already hit was counted as a plain miss; firing
//     at a square you have already shot at is refused instead (no turn lost).
//   * A blank line quits.

import { GameIO } from "./engine";
import { paint, ROLE } from "../screen";

export const NAME = "Battleship";
export const DESCRIPTION = "Sink the Admiral's fleet before he sinks yours (you against the computer).";

const SIZE = 10;
const ROWS = "ABCDEFGHIJ";

interface ShipType {
  id: number;
  name: string;
  size: number;
  letter: string;
}

const FLEET: ShipType[] = [
  { id: 1, name: "CARRIER", size: 5, letter: "C" },
  { id: 2, name: "BATTLESHIP", size: 4, letter: "B" },
  { id: 3, name: "SUBMARINE", size: 3, letter: "S" },
  { id: 4, name: "DESTROYER", size: 3, letter: "D" },
  { id: 5, name: "P.T. BOAT", size: 2, letter: "P" },
];

const rand = (n: number): number => Math.floor(Math.random() * n);

type Cell = [number, number];

class Board {
  /** ship id in each square, 0 = open water */
  readonly ships: number[][] = Array.from({ length: SIZE }, () => new Array<number>(SIZE).fill(0));
  /** squares that have been fired at */
  readonly shots: boolean[][] = Array.from({ length: SIZE }, () => new Array<boolean>(SIZE).fill(false));
  private readonly hits = [0, 0, 0, 0, 0, 0];

  canPlace(cells: Cell[]): boolean {
    return cells.every(([r, c]) => this.ships[r][c] === 0);
  }

  place(ship: ShipType, cells: Cell[]): void {
    for (const [r, c] of cells) this.ships[r][c] = ship.id;
  }

  /** Fires at a square. Returns null for a miss, otherwise the ship hit and
   *  whether that sank it. */
  fire(r: number, c: number): { ship: ShipType; sunk: boolean } | null {
    this.shots[r][c] = true;
    const id = this.ships[r][c];
    if (id === 0) return null;
    this.hits[id] += 1;
    const ship = FLEET[id - 1];
    return { ship, sunk: this.hits[id] === ship.size };
  }

  allSunk(): boolean {
    return FLEET.every((s) => this.hits[s.id] === s.size);
  }
}

/** The squares a ship occupies for a chosen first square and direction:
 *  toward the larger index if it fits, otherwise back toward the smaller. */
function shipCells(r: number, c: number, size: number, horizontal: boolean): Cell[] {
  const start = horizontal ? c : r;
  const forward = start + size - 1 <= SIZE - 1;
  const cells: Cell[] = [];
  for (let k = 0; k < size; k++) {
    const offset = forward ? k : -k;
    cells.push(horizontal ? [r, c + offset] : [r + offset, c]);
  }
  return cells;
}

/** "B7", "j10", "c0" (0 meaning 10) -> [row, col], or null. */
function parseSquare(text: string): Cell | null {
  const m = /^([A-Ja-j])\s*(10|[0-9])$/.exec(text.trim());
  if (!m) return null;
  const row = ROWS.indexOf(m[1].toUpperCase());
  let col = parseInt(m[2], 10);
  if (col === 0) col = 10;
  return col >= 1 && col <= SIZE ? [row, col - 1] : null;
}

function squareName([r, c]: Cell): string {
  return `${ROWS[r]}${c + 1}`;
}

function showBoards(io: GameIO, mine: Board, theirs: Board): void {
  const header = "   1 2 3 4 5 6 7 8 9 0";
  io.println();
  io.println(`${header}     ${header}`);
  io.println("   YOUR FLEET              ENEMY WATERS");
  for (let r = 0; r < SIZE; r++) {
    let own = "";
    let seen = "";
    for (let c = 0; c < SIZE; c++) {
      const ship = mine.ships[r][c];
      const shot = mine.shots[r][c];
      own += (ship > 0 ? (shot ? "X" : FLEET[ship - 1].letter) : shot ? "o" : ".") + " ";
      const enemyShot = theirs.shots[r][c];
      seen += (enemyShot ? (theirs.ships[r][c] > 0 ? "X" : "o") : ".") + " ";
    }
    io.println(`${ROWS[r]}  ${own}    ${ROWS[r]}  ${seen}`);
  }
}

function randomPlacement(board: Board): void {
  for (const ship of FLEET) {
    for (;;) {
      const horizontal = rand(2) === 0;
      const r = rand(SIZE);
      const c = rand(SIZE);
      const cells = shipCells(r, c, ship.size, horizontal);
      if (board.canPlace(cells)) {
        board.place(ship, cells);
        break;
      }
    }
  }
}

/** The computer's target choice: finish off damaged ships first, otherwise
 *  hunt on a checkerboard pattern (every ship is at least 2 squares long). */
function chooseShot(target: Board, unresolved: Cell[]): Cell {
  const near: Cell[] = [];
  const dirs: Cell[] = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];
  for (const [r, c] of unresolved) {
    for (const [dr, dc] of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && !target.shots[nr][nc]) near.push([nr, nc]);
    }
  }
  if (near.length > 0) return near[rand(near.length)];

  const parity: Cell[] = [];
  const any: Cell[] = [];
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      if (target.shots[r][c]) continue;
      any.push([r, c]);
      if ((r + c) % 2 === 0) parity.push([r, c]);
    }
  }
  const pool = parity.length > 0 ? parity : any;
  return pool[rand(pool.length)];
}

export async function run(io: GameIO): Promise<void> {
  io.println();
  io.println(paint(ROLE.heading, "              BATTLESHIP!"));
  io.println();
  io.println("Rules:");
  io.println("   Try to destroy the Admiral's fleet of");
  io.println("ships before he destroys yours!!");
  io.println("You place five ships on a 10x10 sea:");
  io.println("Carrier (5), Battleship (4), Submarine (3),");
  io.println("Destroyer (3) and P.T. Boat (2).");
  io.println("You name a ship's first square (like B7)");
  io.println("and Horizontal or Vertical.");
  io.println();
  io.println("You may surrender at any point in the");
  io.println("game by entering the letter 'K' at the");
  io.println("target prompt.");
  io.println();
  io.println("(In the original the opponent was the live");
  io.println("sysop; here the Admiral is the computer.)");
  await io.readLine("\r\nPress Enter to set up your ships... ");

  const mine = new Board();
  const theirs = new Board();

  // ---- your ships ----
  io.println();
  io.println(`${io.playerName}, set up your ships...`);
  for (const ship of FLEET) {
    for (;;) {
      showBoards(io, mine, theirs);
      io.println();
      io.println(`ENTER ${ship.name} (${ship.size} squares)`);
      const rawSquare = (await io.readLine("First square (like B7)> ")).trim();
      if (rawSquare === "") return;
      const square = parseSquare(rawSquare);
      if (!square) {
        io.println("A letter A-J and a number 1-10, like B7.");
        continue;
      }
      let horizontal = true;
      let chosen = false;
      while (!chosen) {
        const dir = (await io.readLine("Horizontal or Vertical (H/V)> ")).trim().toUpperCase();
        if (dir === "") return;
        if (dir[0] === "H" || dir[0] === "V") {
          horizontal = dir[0] === "H";
          chosen = true;
        }
      }
      const cells = shipCells(square[0], square[1], ship.size, horizontal);
      if (!mine.canPlace(cells)) {
        io.println("REENTER!");
        continue;
      }
      mine.place(ship, cells);
      break;
    }
  }
  showBoards(io, mine, theirs);
  io.println();
  io.println(" COMPLETED!");

  randomPlacement(theirs);

  io.println();
  io.println("ON WITH THE WAR!!");
  io.println("RANDOMIZING FIRST PLAYER...");
  let playersTurn = rand(2) === 0;
  io.println(playersTurn ? `${io.playerName} GOES FIRST!` : "THE ADMIRAL GOES FIRST!");

  const unresolved: Cell[] = []; // the computer's hits on ships not yet sunk

  for (;;) {
    if (playersTurn) {
      io.println();
      io.println(`It's ${io.playerName}'s turn now!!`);
      showBoards(io, mine, theirs);

      let target: Cell | null = null;
      while (target === null) {
        io.println();
        const raw = (await io.readLine("SELECT TARGET (like B7, or K to surrender)> ")).trim();
        if (raw === "") return;
        if (raw.toUpperCase() === "K") {
          if (await io.readYesNo("Do you wish to surrender (Y/N)? ")) {
            io.println();
            io.println(`${io.playerName} surrenders!!`);
            io.println("THE ADMIRAL IS VICTORIOUS!");
            return;
          }
          continue;
        }
        const square = parseSquare(raw);
        if (!square) {
          io.println("A letter A-J and a number 1-10, like B7.");
          continue;
        }
        if (theirs.shots[square[0]][square[1]]) {
          io.println("You already fired there.");
          continue;
        }
        target = square;
      }

      io.println();
      io.println(`PLAYER IS FIRING (${squareName(target)})!`);
      const result = theirs.fire(target[0], target[1]);
      if (!result) {
        io.println("A MISS!");
      } else if (result.sunk) {
        io.println(paint(ROLE.good, `${result.ship.name} SUNK!!`));
      } else {
        io.println(paint(ROLE.good, "A HIT!"));
      }
      if (theirs.allSunk()) {
        showBoards(io, mine, theirs);
        io.println();
        io.println(paint(ROLE.good, `      ${io.playerName} IS VICTORIOUS!`));
        io.println();
        io.println("  THE GAME IS ENDED...");
        return;
      }
    } else {
      const [r, c] = chooseShot(mine, unresolved);
      io.println();
      io.println(`THE ADMIRAL IS FIRING (${squareName([r, c])})!`);
      const result = mine.fire(r, c);
      if (!result) {
        io.println("A MISS!");
      } else if (result.sunk) {
        io.println(paint(ROLE.bad, `${result.ship.name} SUNK!!`));
        const id = result.ship.id;
        for (let i = unresolved.length - 1; i >= 0; i--) {
          if (mine.ships[unresolved[i][0]][unresolved[i][1]] === id) unresolved.splice(i, 1);
        }
      } else {
        io.println(paint(ROLE.bad, "A HIT!"));
        unresolved.push([r, c]);
      }
      if (mine.allSunk()) {
        showBoards(io, mine, theirs);
        io.println();
        io.println(paint(ROLE.bad, "        THE ADMIRAL IS VICTORIOUS!"));
        io.println();
        io.println("  THE GAME IS ENDED...");
        return;
      }
    }
    playersTurn = !playersTurn;
  }
}
