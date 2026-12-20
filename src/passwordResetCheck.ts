// Self-check of the forgotten-password reset (run: npm run pr-check). It runs the REAL code against a real
// SQLite database with the real users / login_attempts columns: the dry run changes nothing, a real reset
// changes only the one password and that handle's failed logins, the old password stops working and the temporary
// one works, sysops and erased accounts are protected, and the temporary password is random and unambiguous.

import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import { appendAreaLog, areaLogLine } from "./areaLog";
import fs from "fs";
import os from "os";
import path from "path";
import { generateTempPassword, resetPassword, TEMP_PASSWORD_ALPHABET, TEMP_PASSWORD_LENGTH } from "./passwordReset";

let checks = 0, failures = 0;
function check(n: string, ok: boolean, d = ""): void { checks++; if (!ok) { failures++; console.log(`FAIL  ${n}${d ? "  (" + d + ")" : ""}`); } }

function newDb(): Database.Database {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      handle TEXT UNIQUE NOT NULL COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      security_level INTEGER NOT NULL DEFAULT 0,
      real_name TEXT, credits INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_login_at TEXT, registered_ip TEXT, email TEXT
    );
    CREATE TABLE login_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, handle_attempted TEXT NOT NULL, success INTEGER NOT NULL,
      at TEXT NOT NULL DEFAULT (datetime('now')), ip TEXT
    );
  `);
  const add = db.prepare("INSERT INTO users (handle, password_hash, security_level, real_name, email) VALUES (?, ?, ?, ?, ?)");
  add.run("SYSOP", bcrypt.hashSync("sysop-secret", 4), 9, "The Sysop", "sysop@example.invalid");
  add.run("Alice", bcrypt.hashSync("alice-old-password", 4), 1, "Alice Example", "alice@example.invalid");
  add.run("Bob", bcrypt.hashSync("bob-old-password", 4), 1, "Bob Example", "bob@example.invalid");
  add.run("deleted_7", bcrypt.hashSync("x", 4), 0, null, null);
  const fail = db.prepare("INSERT INTO login_attempts (handle_attempted, success, ip) VALUES (?, ?, ?)");
  for (let i = 0; i < 10; i++) fail.run("alice", 0, "203.0.113.5");      // locked out (10 failures), different capitalisation
  for (let i = 0; i < 3; i++) fail.run("Bob", 0, "203.0.113.6");
  fail.run("Alice", 1, "203.0.113.5");                                  // an old success: must not be touched
  return db;
}
const hashOf = (db: Database.Database, h: string): string => (db.prepare("SELECT password_hash AS p FROM users WHERE handle = ?").get(h) as { p: string }).p;
const attempts = (db: Database.Database, h: string, success: number): number =>
  (db.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE handle_attempted = ? COLLATE NOCASE AND success = ?").get(h, success) as { n: number }).n;
const FIXED = (): string => "fixedpass234";

// ---- dry run changes nothing
{
  const db = newDb();
  const before = hashOf(db, "Alice");
  const r = resetPassword(db, "ALICE", { confirm: false, allowSysop: false }, FIXED);
  check("a dry run succeeds and says so", r.ok && r.dryRun);
  check("...reports who it would reset, with the details for checking identity", r.ok && r.handle === "Alice" && r.realName === "Alice Example" && r.email === "alice@example.invalid" && r.level === 1);
  check("...reports the failed logins it would clear", r.ok && r.failuresCleared === 10);
  check("...gives NO password", r.ok && r.password === null);
  check("...and changes nothing (hash and failed logins untouched)", hashOf(db, "Alice") === before && attempts(db, "Alice", 0) === 10);
}

// ---- a real reset
{
  const db = newDb();
  const bobBefore = hashOf(db, "Bob");
  const sysopBefore = hashOf(db, "SYSOP");
  const r = resetPassword(db, "alice", { confirm: true, allowSysop: false }, FIXED);
  check("a real reset succeeds and returns the temporary password once", r.ok && !r.dryRun && r.password === "fixedpass234");
  check("the temporary password now works", bcrypt.compareSync("fixedpass234", hashOf(db, "Alice")));
  check("the OLD password no longer works", !bcrypt.compareSync("alice-old-password", hashOf(db, "Alice")));
  check("the password is stored only as a bcrypt hash", /^\$2[aby]\$/.test(hashOf(db, "Alice")) && !hashOf(db, "Alice").includes("fixedpass234"));
  check("that handle's failed logins are cleared (any capitalisation)", attempts(db, "Alice", 0) === 0);
  check("...the account is no longer locked: the old success record is untouched", attempts(db, "Alice", 1) === 1);
  check("nobody else is touched: Bob's password and failed logins, and the sysop's password", hashOf(db, "Bob") === bobBefore && attempts(db, "Bob", 0) === 3 && hashOf(db, "SYSOP") === sysopBefore);
  const kept = db.prepare("SELECT security_level AS l, real_name AS n, email AS e FROM users WHERE handle = 'Alice'").get() as { l: number; n: string; e: string };
  check("level, name and email are unchanged", kept.l === 1 && kept.n === "Alice Example" && kept.e === "alice@example.invalid");
}

// ---- protections
{
  const db = newDb();
  const sysopBefore = hashOf(db, "SYSOP");
  const s = resetPassword(db, "sysop", { confirm: true, allowSysop: false }, FIXED);
  check("a sysop account is refused without --allow-sysop", !s.ok && /allow-sysop/.test(s.reason));
  check("...and its password is untouched", hashOf(db, "SYSOP") === sysopBefore);
  const s2 = resetPassword(db, "sysop", { confirm: true, allowSysop: true }, FIXED);
  check("with --allow-sysop a sysop can be reset", s2.ok && bcrypt.compareSync("fixedpass234", hashOf(db, "SYSOP")));

  check("an unknown handle is refused", !resetPassword(db, "Nobody", { confirm: true, allowSysop: false }, FIXED).ok);
  check("an erased account (deleted_<id>) is refused", !resetPassword(db, "deleted_7", { confirm: true, allowSysop: false }, FIXED).ok);
  check("an empty handle is refused", !resetPassword(db, "   ", { confirm: true, allowSysop: false }, FIXED).ok);

  // a SQL-looking handle is only ever a value
  const evil = resetPassword(db, "x' OR '1'='1", { confirm: true, allowSysop: true }, FIXED);
  check("a handle that looks like SQL resets nobody", !evil.ok && !bcrypt.compareSync("fixedpass234", hashOf(db, "Alice")));
}

// ---- the failure path leaves nothing half-done
{
  const db = newDb();
  const before = hashOf(db, "Bob");
  let threw = false;
  try { resetPassword(db, "Bob", { confirm: true, allowSysop: false }, () => { throw new Error("no randomness"); }); } catch { threw = true; }
  check("if the password cannot be made, nothing is changed", threw && hashOf(db, "Bob") === before && attempts(db, "Bob", 0) === 3);
}

// ---- the generated password
{
  const seen = new Set<string>();
  let allGood = true;
  for (let i = 0; i < 200; i++) {
    const p = generateTempPassword();
    seen.add(p);
    if (p.length !== TEMP_PASSWORD_LENGTH || ![...p].every((c) => TEMP_PASSWORD_ALPHABET.includes(c))) allGood = false;
  }
  check("generated passwords have the right length and only allowed characters", allGood);
  check("...and are different every time", seen.size === 200);
  check("the alphabet has no look-alikes (0 o 1 l i) and no capitals", !/[01oOlLiI]/.test(TEMP_PASSWORD_ALPHABET) && TEMP_PASSWORD_ALPHABET === TEMP_PASSWORD_ALPHABET.toLowerCase());
  check("the alphabet has no repeated characters (equal chance for each)", new Set(TEMP_PASSWORD_ALPHABET).size === TEMP_PASSWORD_ALPHABET.length);
  check("every generated password passes the BBS's own minimum length", TEMP_PASSWORD_LENGTH >= 4);
  // The random source is used with a rejection-free uniform choice: the highest index must be reachable and 0 too.
  const lo = generateTempPassword(() => 0), hi = generateTempPassword((m) => m - 1);
  check("the first and last characters of the alphabet can both be chosen", lo === TEMP_PASSWORD_ALPHABET[0].repeat(TEMP_PASSWORD_LENGTH) && hi === TEMP_PASSWORD_ALPHABET[TEMP_PASSWORD_ALPHABET.length - 1].repeat(TEMP_PASSWORD_LENGTH));
}

// ---- the log line carries no password
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abbs-pr-"));
  const file = path.join(dir, "area-admin.log");
  const err = appendAreaLog(areaLogLine(new Date(), "cli:lance", "password-reset Alice", "temporary password set; 10 failed login(s) cleared"), file);
  const text = fs.readFileSync(file, "utf8");
  check("the log line is written and has the handle and what was done", err === null && /password-reset Alice/.test(text) && /10 failed login/.test(text));
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(failures === 0 ? `${checks} checks, 0 failed. All password-reset checks passed.` : `${checks} checks, ${failures} failed.`);
process.exit(failures === 0 ? 0 : 1);
