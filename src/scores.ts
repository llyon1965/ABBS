// High scores ("W" on the main menu): each member's best result per game, top 10 shown per game.
//
// Only games with ONE honest number that means something are wired in (see BOARDS). A game reports its result
// with io.reportScore(key, value) (games/engine.ts); the Session turns that into record() below for the logged-in
// member. Scores belong to the ACCOUNT (user_id), not the handle, so a renamed member keeps theirs and erasing
// an account removes them (dataRetention.ts). One row per member per game: only a BETTER result replaces it.
//
// Pure functions plus a store factory over a better-sqlite3 handle, so the checks can run it on an in-memory
// database (same pattern as src/ember/store.ts).

import type Database from "better-sqlite3";

export interface Board {
  key: string; // stable id a game reports against - never reuse or rename once live
  game: string; // the game's name in the games menu
  measure: string; // what the number is, e.g. "Most Credits held"
  higherIsBetter: boolean;
  decimals: number;
  max: number; // anything above is refused (a sanity bound, not a game rule)
  unit: string; // appended when shown, e.g. " MPH" (may be empty)
}

export const BOARDS: readonly Board[] = [
  { key: "slot", game: "Slot Machine", measure: "Most Credits held", higherIsBetter: true, decimals: 0, max: 9999, unit: "" },
  { key: "double", game: "Double or Nothing", measure: "Most Credits held", higherIsBetter: true, decimals: 0, max: 9999, unit: "" },
  { key: "craps", game: "Craps", measure: "Biggest win ($)", higherIsBetter: true, decimals: 0, max: 100000000, unit: "" },
  { key: "speedway", game: "Speedway", measure: "Best average speed", higherIsBetter: true, decimals: 1, max: 1000, unit: " MPH" },
  { key: "darts", game: "Darts", measure: "Fewest throws to win", higherIsBetter: false, decimals: 0, max: 1000, unit: "" },
  { key: "hammurabi", game: "Hammurabi", measure: "Acres per person at end", higherIsBetter: true, decimals: 1, max: 100000, unit: "" },
  { key: "lunar", game: "Lunar Lander", measure: "Softest landing", higherIsBetter: false, decimals: 2, max: 10, unit: " MPH" },
];

export function boardFor(key: string): Board | undefined {
  return BOARDS.find((b) => b.key === key);
}

/** A score as shown: fixed decimals, thousands separators for whole numbers. */
export function formatScore(board: Board, value: number): string {
  const s = board.decimals > 0 ? value.toFixed(board.decimals) : String(Math.round(value));
  const [int, frac] = s.split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (frac !== undefined ? `${grouped}.${frac}` : grouped) + board.unit;
}

export interface ScoreRow {
  userId: number;
  handle: string;
  score: number;
  achievedAt: string;
}

export type RecordResult =
  | { ok: false }
  | { ok: true; improved: boolean; first: boolean; rank: number; score: number };

export function createScores(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS high_scores (
      board TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      score REAL NOT NULL,
      achieved_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (board, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_high_scores_board ON high_scores (board, score);
  `);

  const get = db.prepare("SELECT score FROM high_scores WHERE board = ? AND user_id = ?");
  const put = db.prepare(
    "INSERT INTO high_scores (board, user_id, score, achieved_at) VALUES (?, ?, ?, datetime('now')) " +
      "ON CONFLICT(board, user_id) DO UPDATE SET score = excluded.score, achieved_at = excluded.achieved_at"
  );
  const betterThanHigher = db.prepare("SELECT COUNT(*) AS n FROM high_scores WHERE board = ? AND score > ?");
  const betterThanLower = db.prepare("SELECT COUNT(*) AS n FROM high_scores WHERE board = ? AND score < ?");

  /** Records a result if it beats the member's own best on that board. Unknown boards, non-numbers, negatives
   *  and values past the board's bound are refused. Rounded to the board's decimals first, so 12.349 and 12.35
   *  on a two-decimal board are the same score. */
  function record(userId: number, key: string, value: number): RecordResult {
    const board = boardFor(key);
    if (!board || !Number.isInteger(userId) || userId <= 0) return { ok: false };
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > board.max) return { ok: false };
    const factor = 10 ** board.decimals;
    const v = Math.round(value * factor) / factor;

    const tx = db.transaction((): RecordResult => {
      const cur = get.get(key, userId) as { score: number } | undefined;
      const better = !cur || (board.higherIsBetter ? v > cur.score : v < cur.score);
      if (better) put.run(key, userId, v);
      const best = better ? v : cur!.score;
      const ahead = (board.higherIsBetter ? betterThanHigher : betterThanLower).get(key, best) as { n: number };
      return { ok: true, improved: better, first: !cur, rank: ahead.n + 1, score: best };
    });
    return tx();
  }

  /** The best `limit` results on a board, best first (ties: earliest achieved). Erased accounts never show. */
  function top(key: string, limit = 10): ScoreRow[] {
    const board = boardFor(key);
    if (!board) return [];
    const n = Math.max(1, Math.min(50, Math.floor(limit)));
    const order = board.higherIsBetter ? "DESC" : "ASC";
    const rows = db
      .prepare(
        "SELECT h.user_id AS userId, u.handle AS handle, h.score AS score, h.achieved_at AS achievedAt " +
          "FROM high_scores h JOIN users u ON u.id = h.user_id " +
          "WHERE h.board = ? AND u.handle NOT LIKE 'deleted\\_%' ESCAPE '\\' " +
          `ORDER BY h.score ${order}, h.achieved_at ASC, h.user_id ASC LIMIT ?`
      )
      .all(key, n) as ScoreRow[];
    return rows;
  }

  /** Removes every score of one member (account erase). Returns how many rows went. */
  function eraseUser(userId: number): number {
    return db.prepare("DELETE FROM high_scores WHERE user_id = ?").run(userId).changes;
  }

  return { record, top, eraseUser };
}

export type ScoreStore = ReturnType<typeof createScores>;
