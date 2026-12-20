// Consistent online backups of the database (deployment: "backups of data/").
//
// WHY NOT JUST COPY THE FILE: the database runs in WAL mode, so recent changes can live in
// abbs.sqlite-wal, not in abbs.sqlite. Copying abbs.sqlite while the server is running can
// therefore give a copy that is missing data or internally inconsistent - the kind of backup
// that only reveals it is broken on the day it is needed. SQLite's own online-backup API
// (better-sqlite3's db.backup) takes a consistent snapshot while the server keeps running.
//
// SAFE BY DESIGN:
//   * the copy is written to "<name>.partial" and only RENAMED to its final name after it has
//     been opened and passed PRAGMA integrity_check - a crash or a bad copy never leaves a file
//     that looks like a valid backup;
//   * an existing backup is never overwritten;
//   * old backups are pruned by NAME PATTERN only (abbs-YYYYMMDD-HHMMSS.sqlite), keeping the
//     newest N (never fewer than 1), so nothing else in the folder can ever be deleted;
//   * names are in UTC and sort chronologically.
//
// This does NOT back up data/uploads (the uploaded files); copy those separately, e.g. with
// robocopy (see DEPLOY.md).

import Database from "better-sqlite3";
import fs from "fs";
import path from "path";

/** abbs-YYYYMMDD-HHMMSS.sqlite (UTC). The ONLY names prune() will ever delete. */
export const BACKUP_PATTERN = /^abbs-\d{8}-\d{6}\.sqlite$/;

/** The ONLY leftovers from a run that prune() will ever delete: "<backup name>.partial" and the "-wal" / "-shm" files
 *  SQLite can leave beside it. */
const PARTIAL_PATTERN = /^abbs-\d{8}-\d{6}\.sqlite\.partial(-wal|-shm)?$/;

/** A leftover ".partial" file older than this is from a failed run and is cleaned up. */
const STALE_PARTIAL_MS = 60 * 60 * 1000;

export function backupName(now: Date): string {
  const p = (n: number): string => String(n).padStart(2, "0");
  return (
    `abbs-${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}` +
    `-${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}.sqlite`
  );
}

/** Opens a backup file read-only and runs SQLite's integrity check. Throws if it is not sound. */
export function verifyBackup(file: string): void {
  const copy = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const rows = copy.pragma("integrity_check") as Array<{ integrity_check: string }>;
    if (rows.length !== 1 || rows[0].integrity_check !== "ok") {
      throw new Error(`integrity check failed: ${rows.map((r) => r.integrity_check).join("; ")}`);
    }
  } finally {
    copy.close();
  }
}

/** Deletes all but the newest `keep` backups (by name), and stale .partial files. Returns what it deleted. */
export function prune(dir: string, keep: number): string[] {
  const deleted: string[] = [];
  // A limit that is not a real number (NaN from a mistyped option, Infinity) deletes NOTHING:
  // pruning is the one step that destroys backups, so doubt must never resolve towards deleting.
  // (Math.max(1, NaN) is NaN and slice(NaN) is slice(0): that would have deleted EVERY backup.)
  if (Number.isFinite(keep)) {
    const names = fs.readdirSync(dir).filter((n) => BACKUP_PATTERN.test(n)).sort().reverse();
    for (const name of names.slice(Math.max(1, Math.floor(keep)))) {
      fs.rmSync(path.join(dir, name), { force: true });
      deleted.push(name);
    }
  }
  for (const name of fs.readdirSync(dir)) {
    if (!PARTIAL_PATTERN.test(name)) continue;
    const full = path.join(dir, name);
    if (Date.now() - fs.statSync(full).mtimeMs > STALE_PARTIAL_MS) {
      fs.rmSync(full, { force: true });
      deleted.push(name);
    }
  }
  return deleted;
}

export interface BackupResult {
  file: string;
  bytes: number;
  pruned: string[];
}

export async function backupDatabase(db: Database.Database, dir: string, keep: number, now: Date = new Date()): Promise<BackupResult> {
  fs.mkdirSync(dir, { recursive: true });
  const name = backupName(now);
  const finalPath = path.join(dir, name);
  if (fs.existsSync(finalPath)) throw new Error(`${name} already exists (two backups in the same second?) - nothing was overwritten`);

  const partial = finalPath + ".partial";
  fs.rmSync(partial, { force: true });
  try {
    await db.backup(partial);
    // Make the copy a plain single file: switching it out of WAL mode folds in anything pending and removes its
    // -wal and -shm files (a read-only check of a WAL-mode copy leaves them behind). A backup is then ONE file.
    const copy = new Database(partial);
    try {
      copy.pragma("journal_mode = DELETE");
    } finally {
      copy.close();
    }
    verifyBackup(partial);
    fs.renameSync(partial, finalPath);
  } catch (err) {
    fs.rmSync(partial, { force: true });
    throw err;
  } finally {
    // Whatever happened, no side files named for the temporary copy are left behind.
    fs.rmSync(partial + "-wal", { force: true });
    fs.rmSync(partial + "-shm", { force: true });
  }
  return { file: finalPath, bytes: fs.statSync(finalPath).size, pruned: prune(dir, keep) };
}

export type BackupArgs = { ok: true; dir: string; keep: number } | { ok: false; reason: string };

/**
 * The command-line options of `npm run backup`: --dir=PATH and --keep=N (a whole number from 1 to
 * 9999). --dev-seed is accepted and ignored (db.ts reads it from the command line itself).
 * Anything else, and a --keep that is not a clear positive whole number, is an ERROR rather than a
 * guess: this runs unattended and its last step deletes old backups.
 */
export function parseBackupArgs(args: string[], defaults: { dir: string; keep: number }): BackupArgs {
  let dir = defaults.dir;
  let keep = defaults.keep;
  for (const arg of args) {
    if (arg === "--dev-seed") continue;
    if (arg.startsWith("--dir=")) {
      dir = arg.slice("--dir=".length).trim();
      if (dir === "") return { ok: false, reason: "--dir= needs a folder path." };
    } else if (arg.startsWith("--keep=")) {
      const value = arg.slice("--keep=".length).trim();
      if (!/^\d{1,4}$/.test(value) || parseInt(value, 10) < 1) return { ok: false, reason: `--keep= must be a whole number from 1 to 9999 (got "${value}").` };
      keep = parseInt(value, 10);
    } else {
      return { ok: false, reason: `Unknown option: ${arg}` };
    }
  }
  return { ok: true, dir, keep };
}
