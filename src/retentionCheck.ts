// Self-check of the data-retention logic (run: npm run rt-check). It runs the
// REAL purge and erase code (src/dataRetention.ts) against throwaway in-memory
// SQLite databases built to look like the real one, with four members (a sysop,
// the member being erased, and two bystanders whose data must NOT be touched).
// No file or server is involved, and it exits non-zero if anything is wrong.
//
// What it cannot test: the scheduler (retention.ts), the command line
// (accountErase.ts) and the disclaimer text - those are in the manual test list.

import bcrypt from "bcryptjs";
import Database from "better-sqlite3";
import { eraseAccount, purgeExpired, RetentionPolicy } from "./dataRetention";

let checks = 0;
let failures = 0;

function check(name: string, ok: boolean, detail = ""): void {
  checks++;
  if (!ok) {
    failures++;
    console.log(`FAIL  ${name}${detail ? "  (" + detail + ")" : ""}`);
  }
}

const POLICY: RetentionPolicy = { loginAttemptDays: 30, registeredIpDays: 30, privateMessageDays: 180 };

const count = (db: Database.Database, sql: string, ...args: Array<string | number>): number =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).get(...args) as { n: number }).n;

// -------------------------------------------------------- the schema (real shapes)

const CORE_SCHEMA = `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    handle TEXT UNIQUE NOT NULL COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    security_level INTEGER NOT NULL DEFAULT 0,
    real_name TEXT,
    credits INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_login_at TEXT,
    registered_ip TEXT,
    email TEXT
  );
  CREATE TABLE login_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    handle_attempted TEXT NOT NULL,
    success INTEGER NOT NULL,
    at TEXT NOT NULL DEFAULT (datetime('now')),
    ip TEXT
  );
  CREATE TABLE posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    board_id INTEGER NOT NULL DEFAULT 1,
    author_id INTEGER NOT NULL,
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE private_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_user_id INTEGER NOT NULL,
    to_user_id INTEGER NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    read_at TEXT
  );
`;

const GAME_SCHEMA = `
  CREATE TABLE files (id INTEGER PRIMARY KEY AUTOINCREMENT, uploader_id INTEGER NOT NULL, original_filename TEXT NOT NULL DEFAULT 'f');
  CREATE TABLE wrestlers (user_id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE wrestling_fame (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL);
  CREATE TABLE nk_countries (slot INTEGER PRIMARY KEY, name TEXT NOT NULL, ruler_id INTEGER);
  CREATE TABLE nk_log (id INTEGER PRIMARY KEY AUTOINCREMENT, attacker_user INTEGER NOT NULL, target_user INTEGER NOT NULL);
  CREATE TABLE nk_fame (id INTEGER PRIMARY KEY AUTOINCREMENT, campaign INTEGER NOT NULL, country TEXT NOT NULL, handle TEXT NOT NULL);
  CREATE TABLE game_champions (game TEXT PRIMARY KEY, champion TEXT NOT NULL);
  CREATE TABLE wordstar (id INTEGER PRIMARY KEY CHECK (id = 1), champion TEXT NOT NULL);
  CREATE TABLE qc_players (user_id INTEGER PRIMARY KEY, credits INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE qc_known (user_id INTEGER NOT NULL, sector_id INTEGER NOT NULL, PRIMARY KEY (user_id, sector_id));
  CREATE TABLE qc_encounters (user_id INTEGER PRIMARY KEY);
  CREATE TABLE qc_season_scores (season INTEGER NOT NULL, user_id INTEGER NOT NULL, start_worth INTEGER NOT NULL, PRIMARY KEY (season, user_id));
  CREATE TABLE qc_season_results (season INTEGER NOT NULL, place INTEGER NOT NULL, user_id INTEGER NOT NULL, gain INTEGER NOT NULL, PRIMARY KEY (season, place));
  CREATE TABLE qc_planets (
    sector_id INTEGER PRIMARY KEY, owner_id INTEGER, level INTEGER NOT NULL DEFAULT 0, stock INTEGER NOT NULL DEFAULT 0,
    defense INTEGER NOT NULL DEFAULT 0, raid_count INTEGER NOT NULL DEFAULT 0, raid_loss INTEGER NOT NULL DEFAULT 0, claimed_at TEXT
  );
`;

const ALL_TABLES = [
  "users", "login_attempts", "posts", "private_messages", "files", "wrestlers", "wrestling_fame", "nk_countries",
  "nk_log", "nk_fame", "game_champions", "wordstar", "qc_players", "qc_known", "qc_encounters", "qc_season_scores",
  "qc_season_results", "qc_planets",
];

const ALICE_PASSWORD = "alice123";

/** A database with four members and data in every table. Ids: SYSOP 1, Alice 2, Bob 3, Carol 4. */
function world(): Database.Database {
  const db = new Database(":memory:");
  db.exec(CORE_SCHEMA + GAME_SCHEMA);

  const addUser = db.prepare(
    "INSERT INTO users (handle, password_hash, security_level, real_name, email, registered_ip, credits, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))"
  );
  addUser.run("SYSOP", bcrypt.hashSync("sysop-secret", 4), 9, "The Sysop", "sysop@example.org", "10.0.0.1", 50);
  addUser.run("Alice", bcrypt.hashSync(ALICE_PASSWORD, 4), 1, "Alice Example", "alice@example.org", "10.0.0.2", 7);
  addUser.run("Bob", bcrypt.hashSync("bob123", 4), 1, "Bob Example", "bob@example.org", "10.0.0.3", 3);
  addUser.run("Carol", bcrypt.hashSync("carol123", 4), 1, "Carol Example", "carol@example.org", "10.0.0.4", 1);

  const attempt = db.prepare("INSERT INTO login_attempts (handle_attempted, success, ip) VALUES (?, ?, ?)");
  attempt.run("Alice", 1, "10.0.0.2");
  attempt.run("ALICE", 0, "10.0.0.2");
  attempt.run("alice", 0, "203.0.113.9");
  attempt.run("Bob", 1, "10.0.0.3");
  attempt.run("Bob", 0, "10.0.0.3");

  const message = db.prepare("INSERT INTO private_messages (from_user_id, to_user_id, body) VALUES (?, ?, ?)");
  message.run(2, 3, "alice to bob");
  message.run(3, 2, "bob to alice");
  message.run(3, 4, "bob to carol");
  message.run(4, 3, "carol to bob");

  const post = db.prepare("INSERT INTO posts (author_id, subject, body) VALUES (?, ?, ?)");
  post.run(2, "Alice 1", "body");
  post.run(2, "Alice 2", "body");
  post.run(3, "Bob 1", "body");

  db.prepare("INSERT INTO files (uploader_id) VALUES (?)").run(2);
  db.prepare("INSERT INTO files (uploader_id) VALUES (?)").run(3);

  db.prepare("INSERT INTO wrestlers (user_id, name) VALUES (?, ?)").run(2, "Alice The Great");
  db.prepare("INSERT INTO wrestlers (user_id, name) VALUES (?, ?)").run(3, "Bob The Builder");
  db.prepare("INSERT INTO wrestling_fame (user_id, name) VALUES (?, ?)").run(2, "Alice The Great");
  db.prepare("INSERT INTO wrestling_fame (user_id, name) VALUES (?, ?)").run(3, "Bob The Builder");

  db.prepare("INSERT INTO nk_countries (slot, name, ruler_id) VALUES (?, ?, ?)").run(1, "Valdoria", 2);
  db.prepare("INSERT INTO nk_countries (slot, name, ruler_id) VALUES (?, ?, ?)").run(2, "Brennick", 3);
  db.prepare("INSERT INTO nk_countries (slot, name, ruler_id) VALUES (?, ?, ?)").run(3, "Corvane", null);
  db.prepare("INSERT INTO nk_log (attacker_user, target_user) VALUES (?, ?)").run(2, 3);
  db.prepare("INSERT INTO nk_log (attacker_user, target_user) VALUES (?, ?)").run(3, 2);
  db.prepare("INSERT INTO nk_log (attacker_user, target_user) VALUES (?, ?)").run(3, 4);
  db.prepare("INSERT INTO nk_fame (campaign, country, handle) VALUES (?, ?, ?)").run(1, "Valdoria", "ALICE");
  db.prepare("INSERT INTO nk_fame (campaign, country, handle) VALUES (?, ?, ?)").run(2, "Brennick", "Bob");

  db.prepare("INSERT INTO game_champions (game, champion) VALUES (?, ?)").run("football", "ALICE");
  db.prepare("INSERT INTO game_champions (game, champion) VALUES (?, ?)").run("dragonslayer", "bob");
  db.prepare("INSERT INTO wordstar (id, champion) VALUES (1, ?)").run("Alice");

  db.prepare("INSERT INTO qc_players (user_id) VALUES (?)").run(2);
  db.prepare("INSERT INTO qc_players (user_id) VALUES (?)").run(3);
  for (const sector of [1, 2]) db.prepare("INSERT INTO qc_known (user_id, sector_id) VALUES (2, ?)").run(sector);
  db.prepare("INSERT INTO qc_known (user_id, sector_id) VALUES (3, 1)").run();
  db.prepare("INSERT INTO qc_encounters (user_id) VALUES (2)").run();
  db.prepare("INSERT INTO qc_season_scores (season, user_id, start_worth) VALUES (1, 2, 100)").run();
  db.prepare("INSERT INTO qc_season_scores (season, user_id, start_worth) VALUES (1, 3, 100)").run();
  db.prepare("INSERT INTO qc_season_results (season, place, user_id, gain) VALUES (1, 1, 2, 50)").run();
  db.prepare("INSERT INTO qc_season_results (season, place, user_id, gain) VALUES (1, 2, 3, 40)").run();
  db.prepare("INSERT INTO qc_planets (sector_id, owner_id, level, stock, defense, raid_count, raid_loss, claimed_at) VALUES (10, 2, 3, 40, 2, 1, 5, 'x')").run();
  db.prepare("INSERT INTO qc_planets (sector_id, owner_id, level, stock, defense, raid_count, raid_loss, claimed_at) VALUES (11, 2, 1, 5, 0, 0, 0, 'x')").run();
  db.prepare("INSERT INTO qc_planets (sector_id, owner_id, level, stock, defense, raid_count, raid_loss, claimed_at) VALUES (12, 3, 2, 9, 1, 0, 0, 'x')").run();
  return db;
}

/** The whole database as text, for "nothing changed" comparisons. */
function snapshot(db: Database.Database): string {
  return JSON.stringify(ALL_TABLES.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()));
}

/** Everything that belongs to somebody other than Alice, table by table. */
function bystanders(db: Database.Database): Record<string, unknown> {
  const q = (sql: string): unknown => db.prepare(sql).all();
  return {
    users: q("SELECT * FROM users WHERE id <> 2 ORDER BY id"),
    login_attempts: q("SELECT * FROM login_attempts WHERE lower(handle_attempted) = 'bob' ORDER BY id"),
    private_messages: q("SELECT * FROM private_messages WHERE from_user_id <> 2 AND to_user_id <> 2 ORDER BY id"),
    posts: q("SELECT * FROM posts WHERE author_id <> 2 ORDER BY id"),
    files: q("SELECT * FROM files WHERE uploader_id <> 2 ORDER BY id"),
    wrestlers: q("SELECT * FROM wrestlers WHERE user_id <> 2"),
    wrestling_fame: q("SELECT * FROM wrestling_fame WHERE user_id <> 2"),
    nk_countries: q("SELECT * FROM nk_countries WHERE slot IN (2, 3) ORDER BY slot"), // Bob's nation and the unclaimed one
    nk_log: q("SELECT * FROM nk_log WHERE attacker_user <> 2 AND target_user <> 2"),
    nk_fame: q("SELECT * FROM nk_fame WHERE lower(handle) = 'bob'"),
    game_champions: q("SELECT * FROM game_champions WHERE lower(champion) = 'bob'"),
    qc_players: q("SELECT * FROM qc_players WHERE user_id <> 2"),
    qc_known: q("SELECT * FROM qc_known WHERE user_id <> 2"),
    qc_season_scores: q("SELECT * FROM qc_season_scores WHERE user_id <> 2"),
    qc_season_results: q("SELECT * FROM qc_season_results WHERE user_id <> 2"),
    qc_planets: q("SELECT * FROM qc_planets WHERE sector_id = 12"), // Bob's planet
  };
}

/** The names of the tables whose bystander rows differ between two snapshots. */
function differing(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  return Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

const stepCount = (steps: Array<{ what: string; count: number }>, fragment: string): number =>
  steps.find((s) => s.what.includes(fragment))?.count ?? -1;

// ------------------------------------------------------------------ the purge
{
  const db = new Database(":memory:");
  db.exec(CORE_SCHEMA);
  const at = db.prepare("INSERT INTO login_attempts (handle_attempted, success, ip, at) VALUES ('x', 0, '1.1.1.1', datetime('now', ?))");
  at.run("-31 days");
  at.run("-45 days");
  at.run("-29 days");
  at.run("-1 days");
  at.run("-0 days");
  const user = db.prepare("INSERT INTO users (handle, password_hash, registered_ip, created_at, real_name, email) VALUES (?, 'h', '9.9.9.9', datetime('now', ?), 'Real Name', 'a@b.org')");
  user.run("old_user", "-31 days");
  user.run("recent_user", "-29 days");
  user.run("new_user", "-0 days");
  const msg = db.prepare("INSERT INTO private_messages (from_user_id, to_user_id, body, created_at) VALUES (1, 2, 'm', datetime('now', ?))");
  msg.run("-181 days");
  msg.run("-400 days");
  msg.run("-179 days");
  msg.run("-0 days");
  db.prepare("INSERT INTO posts (author_id, subject, body, created_at) VALUES (1, 's', 'b', datetime('now', '-900 days'))").run();

  const report = purgeExpired(db, POLICY);
  check("login records older than 30 days are deleted (and only those)", report.loginAttempts === 2 && count(db, "login_attempts") === 3, JSON.stringify(report));
  check("a registration IP is cleared after 30 days (and only then)",
    report.registeredIps === 1 &&
      count(db, "users WHERE registered_ip IS NULL") === 1 &&
      (db.prepare("SELECT registered_ip FROM users WHERE handle = 'old_user'").get() as { registered_ip: string | null }).registered_ip === null &&
      (db.prepare("SELECT registered_ip FROM users WHERE handle = 'recent_user'").get() as { registered_ip: string }).registered_ip === "9.9.9.9");
  check("private messages older than 180 days are deleted (and only those)", report.privateMessages === 2 && count(db, "private_messages") === 2);
  check("the purge never deletes an account", count(db, "users") === 3);
  check("...nor a board post, however old", count(db, "posts") === 1);
  check("...and clearing an IP leaves the real name and email alone",
    (db.prepare("SELECT real_name, email FROM users WHERE handle = 'old_user'").get() as { real_name: string; email: string }).real_name === "Real Name");

  const again = purgeExpired(db, POLICY);
  check("running the purge again changes nothing", again.loginAttempts === 0 && again.registeredIps === 0 && again.privateMessages === 0);

  const tiny = purgeExpired(db, { loginAttemptDays: 0, registeredIpDays: 0, privateMessageDays: 0 });
  check("a policy of 0 days is treated as 1 (today's records are never swept away)", count(db, "login_attempts") >= 1 && tiny.loginAttempts <= 3);
}

// ------------------------------------------------------------------ the erase
{
  const db = world();
  const before = snapshot(db);

  const dry = eraseAccount(db, "Alice", { deletePosts: false, dryRun: true });
  check("a dry run succeeds and reports what it would do", dry.ok && dry.dryRun && dry.steps.length > 5);
  check("...and CHANGES NOTHING in the database", snapshot(db) === before);

  const dryCounts = dry.ok ? dry.steps : [];
  check("the dry run's counts are right (3 logins, 2 messages, 2 NUKEM! log lines, 2 planets, 1 wrestler)",
    stepCount(dryCounts, "login-attempt") === 3 &&
      stepCount(dryCounts, "private messages") === 2 &&
      stepCount(dryCounts, "attack log") === 2 &&
      stepCount(dryCounts, "planets released") === 2 &&
      stepCount(dryCounts, "wrestler deleted") === 1, JSON.stringify(dryCounts));

  const bystandersBefore = bystanders(db);
  check("(sanity) a bystander snapshot exists before the real erase", JSON.stringify(bystandersBefore).length > 100);

  const hashBefore = (db.prepare("SELECT password_hash FROM users WHERE id = 2").get() as { password_hash: string }).password_hash;
  check("(sanity) Alice's real password works before the erase", bcrypt.compareSync(ALICE_PASSWORD, hashBefore));

  const real = eraseAccount(db, "ALICE", { deletePosts: false, dryRun: false }); // different case on purpose
  check("the real erase succeeds (the handle is matched in any case)", real.ok && !real.dryRun && real.oldHandle === "Alice" && real.newHandle === "deleted_2");

  const u = db.prepare("SELECT * FROM users WHERE id = 2").get() as Record<string, unknown>;
  check("the account is anonymised: new handle, level 0, nothing personal left",
    u.handle === "deleted_2" && u.security_level === 0 && u.real_name === null && u.email === null &&
      u.registered_ip === null && u.credits === 0 && u.last_login_at === null);
  check("...but the account row itself remains (posts and files still point at it)", count(db, "users WHERE id = 2") === 1);
  check("the new handle is a valid handle", /^[A-Za-z0-9_]{3,16}$/.test(String(u.handle)));
  check("the old handle is free again", count(db, "users WHERE handle = 'Alice' COLLATE NOCASE") === 0);

  const hashAfter = String(u.password_hash);
  check("NO password can log in to the erased account (not even the old one)", !bcrypt.compareSync(ALICE_PASSWORD, hashAfter) && !bcrypt.compareSync("", hashAfter) && !bcrypt.compareSync(hashAfter, hashAfter));
  check("...and the unusable password differs from the old hash", hashAfter !== hashBefore);

  check("her login-attempt records are gone, in every spelling of the handle", count(db, "login_attempts WHERE lower(handle_attempted) = 'alice'") === 0);
  check("private messages she sent or received are gone", count(db, "private_messages WHERE from_user_id = 2 OR to_user_id = 2") === 0);
  check("...but messages between OTHER members are kept", count(db, "private_messages") === 2);
  check("by default her board posts stay (now under the anonymous name)", count(db, "posts WHERE author_id = 2") === 2);
  check("her uploaded files stay", count(db, "files WHERE uploader_id = 2") === 1);
  check("her wrestler and wrestling Hall of Fame entry are deleted", count(db, "wrestlers WHERE user_id = 2") === 0 && count(db, "wrestling_fame WHERE user_id = 2") === 0);
  check("her NUKEM! nation is released (still there, no ruler)",
    (db.prepare("SELECT ruler_id FROM nk_countries WHERE slot = 1").get() as { ruler_id: number | null }).ruler_id === null && count(db, "nk_countries") === 3);
  check("her NUKEM! attack log entries are deleted", count(db, "nk_log WHERE attacker_user = 2 OR target_user = 2") === 0 && count(db, "nk_log") === 1);
  check("her name in NUKEM!'s Hall of Fame is replaced, not deleted",
    count(db, "nk_fame WHERE handle = 'deleted_2'") === 1 && count(db, "nk_fame WHERE lower(handle) = 'alice'") === 0 && count(db, "nk_fame") === 2);
  check("her Quadrant Conflict ship, charts, fight and season records are deleted",
    count(db, "qc_players WHERE user_id = 2") === 0 && count(db, "qc_known WHERE user_id = 2") === 0 && count(db, "qc_encounters WHERE user_id = 2") === 0 &&
      count(db, "qc_season_scores WHERE user_id = 2") === 0 && count(db, "qc_season_results WHERE user_id = 2") === 0);
  const planet = db.prepare("SELECT owner_id, level, stock, defense, raid_count, raid_loss, claimed_at FROM qc_planets WHERE sector_id = 10").get() as Record<string, unknown>;
  check("her planets are released, completely reset",
    count(db, "qc_planets WHERE owner_id = 2") === 0 && planet.owner_id === null && planet.level === 0 && planet.stock === 0 &&
      planet.defense === 0 && planet.raid_count === 0 && planet.raid_loss === 0 && planet.claimed_at === null && count(db, "qc_planets") === 3);
  check("the game champions' names written as text are replaced",
    (db.prepare("SELECT champion FROM game_champions WHERE game = 'football'").get() as { champion: string }).champion === "deleted_2" &&
      (db.prepare("SELECT champion FROM wordstar").get() as { champion: string }).champion === "deleted_2");

  const changed = differing(bystandersBefore, bystanders(db));
  check("NOBODY ELSE'S DATA CHANGED AT ALL (sysop, Bob, Carol, every table)", changed.length === 0, "changed: " + changed.join(", "));
  check("...Bob's champion entry in particular survives", (db.prepare("SELECT champion FROM game_champions WHERE game = 'dragonslayer'").get() as { champion: string }).champion === "bob");

  const second = eraseAccount(db, "deleted_2", { deletePosts: false, dryRun: false });
  check("erasing the same account twice is refused", !second.ok && second.reason.includes("already been erased"));
}

{
  const db = world();
  eraseAccount(db, "Alice", { deletePosts: true, dryRun: false });
  check("with deletePosts her posts are deleted, and only hers", count(db, "posts WHERE author_id = 2") === 0 && count(db, "posts") === 1);
}

// ------------------------------------------------------------------ refusals
{
  const db = world();
  const before = snapshot(db);

  const sysop = eraseAccount(db, "SYSOP", { deletePosts: false, dryRun: false });
  check("the sysop account cannot be erased", !sysop.ok && sysop.reason.includes("sysop"));
  const level9 = eraseAccount(db, "sysop", { deletePosts: true, dryRun: false });
  check("...whatever the spelling or options", !level9.ok);
  const nobody = eraseAccount(db, "NoSuchPerson", { deletePosts: false, dryRun: false });
  check("an unknown handle is refused", !nobody.ok && nobody.reason.includes("NoSuchPerson"));
  const blank = eraseAccount(db, "   ", { deletePosts: false, dryRun: false });
  check("a blank handle is refused", !blank.ok);
  check("a refusal changes nothing", snapshot(db) === before);
}

// ----------------------------------------------------- games never played
{
  const db = new Database(":memory:");
  db.exec(CORE_SCHEMA); // no game tables at all
  db.prepare("INSERT INTO users (handle, password_hash, security_level, real_name, email) VALUES ('Dave', 'h', 1, 'Dave', 'd@e.org')").run();
  db.prepare("INSERT INTO login_attempts (handle_attempted, success, ip) VALUES ('Dave', 1, '1.2.3.4')").run();
  const r = eraseAccount(db, "Dave", { deletePosts: false, dryRun: false });
  check("a database with no game tables at all is erased cleanly", r.ok && count(db, "login_attempts") === 0 && count(db, "users WHERE handle = 'deleted_1'") === 1, JSON.stringify(r));
}

console.log(`\n${checks} checks, ${failures} failed.`);
if (failures > 0) process.exitCode = 1;
else console.log("All data-retention checks passed.");
