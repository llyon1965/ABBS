// Personal-data retention (hardening item 4): deleting what is no longer needed,
// and erasing one member's data on request. Both take the database as a
// PARAMETER, so the same code runs against the real database in production and
// against a throwaway in-memory one in `npm run rt-check`.
//
// See limits.ts for the numbers and the reasoning, and the project roadmap for the
// decisions: IP addresses are kept only as long as the abuse limits need them
// (minutes, a day) with a margin; private messages are deleted after a long
// while; real name and email are KEPT (the sysop's reference); erasure is done
// by the sysop only, with `npm run account-erase`.
//
// Neither function is legal advice or a compliance guarantee - they are a
// sensible, tested way of not keeping data longer than there is a reason to.

import type Database from "better-sqlite3";
import crypto from "crypto";

// ---------------------------------------------------------------- expiry

export interface RetentionPolicy {
  /** Login-attempt records (each holds an IP address) older than this are deleted. */
  loginAttemptDays: number;
  /** The IP address recorded at registration is cleared this long after registering. */
  registeredIpDays: number;
  /** Private messages older than this are deleted. */
  privateMessageDays: number;
}

export interface PurgeReport {
  loginAttempts: number;
  registeredIps: number;
  privateMessages: number;
}

const ago = (days: number): string => `-${Math.max(1, Math.floor(days))} days`;

/**
 * Deletes what has outlived its purpose. Idempotent - running it twice in a row
 * changes nothing the second time. It never deletes an account or a board post.
 *
 * Why these are safe: the login lockout looks back 15 minutes and the
 * registration limit 24 hours (see db.ts), so a login record or a registration
 * address older than a month has no function at all.
 */
export function purgeExpired(db: Database.Database, policy: RetentionPolicy): PurgeReport {
  return db.transaction((): PurgeReport => ({
    loginAttempts: db
      .prepare("DELETE FROM login_attempts WHERE at < datetime('now', ?)")
      .run(ago(policy.loginAttemptDays)).changes,
    registeredIps: db
      .prepare("UPDATE users SET registered_ip = NULL WHERE registered_ip IS NOT NULL AND created_at < datetime('now', ?)")
      .run(ago(policy.registeredIpDays)).changes,
    privateMessages: db
      .prepare("DELETE FROM private_messages WHERE created_at < datetime('now', ?)")
      .run(ago(policy.privateMessageDays)).changes,
  }))();
}

// ----------------------------------------------------------------- erasure

export interface EraseOptions {
  /** Also delete the member's board posts (by default they stay, under the anonymous name). */
  deletePosts: boolean;
  /** Do everything, report what WOULD change, then undo it all. */
  dryRun: boolean;
}

export interface EraseStep {
  what: string;
  count: number;
}

export type EraseResult =
  | { ok: true; oldHandle: string; newHandle: string; steps: EraseStep[]; dryRun: boolean }
  | { ok: false; reason: string };

/** Thrown inside the transaction to roll a dry run back; carries the result out. */
class DryRun extends Error {
  constructor(readonly result: EraseResult) {
    super("dry run");
  }
}

/** Security level at or above which an account is "the sysop" and cannot be erased this way. */
const SYSOP_LEVEL = 9;

const hasTable = (db: Database.Database, name: string): boolean =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;

/**
 * Erases one member. What it does, in one transaction (all or nothing):
 *
 *   ACCOUNT   the handle becomes "deleted_<id>"; the password is made unusable;
 *             real name, email, registration IP, credits and last login are
 *             cleared; the security level drops to 0.
 *   DELETED   every login-attempt record for the handle; every private message
 *             the member sent or received; their wrestler and Hall of Fame
 *             entries; their NUKEM! log; their Quadrant Conflict ship, charts,
 *             season records and fights.
 *   RELEASED  a NUKEM! nation they ruled and Quadrant Conflict planets they
 *             owned become unclaimed again.
 *   RENAMED   their handle wherever it was written as TEXT: game champions,
 *             the Wordstar champion, NUKEM!'s Hall of Fame.
 *   LEFT      board posts (unless `deletePosts`) and uploaded files, which stay
 *             attributed to the anonymous "deleted_<id>".
 *
 * It refuses the sysop (level 9 and up), an unknown handle, and an account that
 * has already been erased. Tables from games that have never been played are
 * simply skipped.
 */
export function eraseAccount(db: Database.Database, handle: string, options: EraseOptions): EraseResult {
  const run = (): EraseResult => {
    const user = db
      .prepare("SELECT id, handle, security_level FROM users WHERE handle = ? COLLATE NOCASE")
      .get(handle.trim()) as { id: number; handle: string; security_level: number } | undefined;
    if (!user) return { ok: false, reason: `There is no member called "${handle}".` };
    if (user.security_level >= SYSOP_LEVEL) {
      return { ok: false, reason: `${user.handle} is a sysop account: it cannot be erased with this tool.` };
    }
    if (/^deleted_\d+$/.test(user.handle)) {
      return { ok: false, reason: `${user.handle} has already been erased.` };
    }

    const steps: EraseStep[] = [];
    const record = (what: string, count: number): void => {
      steps.push({ what, count });
    };
    const id = user.id;
    const oldHandle = user.handle;
    const newHandle = `deleted_${id}`;
    const del = (table: string, where: string, ...args: Array<string | number>): number =>
      db.prepare(`DELETE FROM ${table} WHERE ${where}`).run(...args).changes;

    // The password is made unusable: this string is not a valid bcrypt hash, so no
    // password can ever match it (bcrypt's compare simply returns false).
    const unusable = "ERASED-" + crypto.randomBytes(16).toString("hex");
    record(
      "account anonymised (handle, password, real name, email, IP, credits, last login)",
      db
        .prepare(
          "UPDATE users SET handle = ?, password_hash = ?, security_level = 0, real_name = NULL, email = NULL, " +
            "registered_ip = NULL, credits = 0, last_login_at = NULL WHERE id = ?"
        )
        .run(newHandle, unusable, id).changes
    );

    record("login-attempt records deleted", del("login_attempts", "handle_attempted = ? COLLATE NOCASE", oldHandle));
    record("private messages deleted (sent and received)", del("private_messages", "from_user_id = ? OR to_user_id = ?", id, id));

    const posts = (db.prepare("SELECT COUNT(*) AS n FROM posts WHERE author_id = ?").get(id) as { n: number }).n;
    if (options.deletePosts) record("board posts deleted", del("posts", "author_id = ?", id));
    else record("board posts left in place (now by the anonymous name)", posts);

    if (hasTable(db, "files")) {
      const uploads = (db.prepare("SELECT COUNT(*) AS n FROM files WHERE uploader_id = ?").get(id) as { n: number }).n;
      record("uploaded files left in place (now by the anonymous name)", uploads);
    }

    // ---- All American Wrestling ----
    if (hasTable(db, "wrestlers")) record("wrestler deleted", del("wrestlers", "user_id = ?", id));
    if (hasTable(db, "wrestling_fame")) record("wrestling Hall of Fame entries deleted", del("wrestling_fame", "user_id = ?", id));

    // ---- NUKEM! ----
    if (hasTable(db, "nk_countries")) {
      record(
        "NUKEM! nation released",
        db.prepare("UPDATE nk_countries SET ruler_id = NULL WHERE ruler_id = ?").run(id).changes
      );
    }
    if (hasTable(db, "nk_log")) record("NUKEM! attack log entries deleted", del("nk_log", "attacker_user = ? OR target_user = ?", id, id));
    if (hasTable(db, "nk_fame")) {
      record(
        "NUKEM! Hall of Fame name replaced",
        db.prepare("UPDATE nk_fame SET handle = ? WHERE handle = ? COLLATE NOCASE").run(newHandle, oldHandle).changes
      );
    }

    // ---- Quadrant Conflict ----
    for (const table of ["qc_players", "qc_known", "qc_encounters", "qc_season_scores", "qc_season_results"]) {
      if (hasTable(db, table)) record(`Quadrant Conflict ${table.slice(3)} deleted`, del(table, "user_id = ?", id));
    }
    if (hasTable(db, "qc_planets")) {
      record(
        "Quadrant Conflict planets released",
        db
          .prepare(
            "UPDATE qc_planets SET owner_id = NULL, level = 0, stock = 0, defense = 0, raid_count = 0, raid_loss = 0, " +
              "claimed_at = NULL WHERE owner_id = ?"
          )
          .run(id).changes
      );
    }

    // ---- Emberhold ----
    if (hasTable(db, "high_scores")) record("High scores deleted", del("high_scores", "user_id = ?", id));
    if (hasTable(db, "ember_heroes")) record("Emberhold hero deleted", del("ember_heroes", "user_id = ?", id));
    if (hasTable(db, "ember_slayings")) record("Emberhold Wyrm-slaying records deleted", del("ember_slayings", "user_id = ?", id));
    if (hasTable(db, "ember_notices")) record("Emberhold notices deleted", del("ember_notices", "user_id = ?", id));
    if (hasTable(db, "ember_attacks")) record("Emberhold ambush records deleted", del("ember_attacks", "attacker_id = ? OR defender_id = ?", id, id));
    if (hasTable(db, "ember_news")) {
      record(
        "Emberhold news lines: handle replaced",
        db.prepare("UPDATE ember_news SET text = REPLACE(text, ?, ?) WHERE instr(text, ?) > 0").run(oldHandle, newHandle, oldHandle).changes
      );
    }

    // ---- champions' names, written as text ----
    if (hasTable(db, "game_champions")) {
      record(
        "game champion names replaced",
        db.prepare("UPDATE game_champions SET champion = ? WHERE champion = ? COLLATE NOCASE").run(newHandle, oldHandle).changes
      );
    }
    if (hasTable(db, "wordstar")) {
      record(
        "Wordstar champion name replaced",
        db.prepare("UPDATE wordstar SET champion = ? WHERE champion = ? COLLATE NOCASE").run(newHandle, oldHandle).changes
      );
    }

    return { ok: true, oldHandle, newHandle, steps, dryRun: options.dryRun };
  };

  try {
    return db.transaction((): EraseResult => {
      const result = run();
      // A refusal changed nothing; a dry run is rolled back by throwing.
      if (result.ok && options.dryRun) throw new DryRun(result);
      return result;
    })();
  } catch (err) {
    if (err instanceof DryRun) return err.result;
    throw err;
  }
}
