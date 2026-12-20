// Forgotten-password reset (run: node dist/passwordResetRun.js <handle> [--confirm]).
// SYSOP ONLY, AT THE SERVER: there is deliberately no in-app and no web-page way to do this.
//
// A member who cannot log in has to contact the sysop some other way (the email address they registered
// with, a phone call, in person). The sysop checks it really is them, then runs this tool. It sets a random
// TEMPORARY password, shown once on the terminal and stored nowhere readable (only its bcrypt hash goes in the
// database), and clears that handle's recent failed logins so an account locked by too many wrong guesses can
// be used at once. The member logs in with it and changes it (Your status -> Change password).
//
// The database is passed in so the same code runs against the real one in production and a throwaway
// in-memory one in `npm run pr-check`.
//
// Guard-rails:
//   * dry run unless confirm is set (it only reports who it would reset);
//   * erased accounts (deleted_<id>) cannot be reset;
//   * a sysop account (level 9 or more) is refused unless allowSysop is set, so a mistyped handle can never
//     quietly take over the sysop;
//   * the password itself is never written to the log, only the handle and what was done.

import type Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import crypto from "crypto";

/** Length of the temporary password. 12 characters of a 30-character alphabet is about 59 bits. */
export const TEMP_PASSWORD_LENGTH = 12;
/** Lower case and digits only, with the look-alikes (0 o 1 l i) left out (30 characters), so it can be read out or typed without mistakes. */
export const TEMP_PASSWORD_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const SYSOP_LEVEL = 9;
/** Same cost factor as every other password in db.ts. */
const BCRYPT_ROUNDS = 10;

export function generateTempPassword(randomInt: (max: number) => number = (max) => crypto.randomInt(max)): string {
  let out = "";
  for (let i = 0; i < TEMP_PASSWORD_LENGTH; i++) out += TEMP_PASSWORD_ALPHABET[randomInt(TEMP_PASSWORD_ALPHABET.length)];
  return out;
}

export interface ResetOptions {
  /** Really do it. Without this nothing is changed. */
  confirm: boolean;
  /** Allow the target to be a sysop account (level 9 or more). */
  allowSysop: boolean;
}

export interface ResetOk {
  ok: true;
  dryRun: boolean;
  handle: string;
  level: number;
  /** What the sysop needs to check the person's identity. Shown on the terminal only, never logged. */
  realName: string | null;
  email: string | null;
  createdAt: string | null;
  lastLoginAt: string | null;
  /** Failed login records for this handle that were (or would be) cleared. */
  failuresCleared: number;
  /** The temporary password. Present only when it was really set. */
  password: string | null;
}
export type ResetResult = ResetOk | { ok: false; reason: string };

export function resetPassword(
  db: Database.Database,
  handle: string,
  options: ResetOptions,
  makePassword: () => string = generateTempPassword
): ResetResult {
  const name = handle.trim();
  if (name === "") return { ok: false, reason: "A member's handle is needed." };
  const user = db
    .prepare("SELECT id, handle, security_level, real_name, email, created_at, last_login_at FROM users WHERE handle = ? COLLATE NOCASE")
    .get(name) as
    | { id: number; handle: string; security_level: number; real_name: string | null; email: string | null; created_at: string | null; last_login_at: string | null }
    | undefined;
  if (!user || user.handle.toLowerCase().startsWith("deleted_")) return { ok: false, reason: `There is no member called "${name}".` };
  if (user.security_level >= SYSOP_LEVEL && !options.allowSysop) {
    return {
      ok: false,
      reason: `${user.handle} is a sysop (level ${user.security_level}). Add --allow-sysop if you really mean to reset a sysop's password.`,
    };
  }

  const failures = (
    db.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE handle_attempted = ? COLLATE NOCASE AND success = 0").get(user.handle) as { n: number }
  ).n;
  const info = {
    handle: user.handle,
    level: user.security_level,
    realName: user.real_name,
    email: user.email,
    createdAt: user.created_at,
    lastLoginAt: user.last_login_at,
    failuresCleared: failures,
  };
  if (!options.confirm) return { ok: true, dryRun: true, password: null, ...info };

  // Hash first: it is slow, and nothing should be half-changed if it throws.
  const password = makePassword();
  const hash = bcrypt.hashSync(password, BCRYPT_ROUNDS);
  db.transaction(() => {
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, user.id);
    db.prepare("DELETE FROM login_attempts WHERE handle_attempted = ? COLLATE NOCASE AND success = 0").run(user.handle);
  })();
  return { ok: true, dryRun: false, password, ...info };
}
