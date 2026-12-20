// SQLite data layer.
// Milestone 3: real login/auth. Milestone 4: new-user registration.
// Milestone 5: account management. Then: Message Boards (the original's
// "Bulletins"), Private Messages (the original's "E-mail"), Feedback to
// sysop, a small `system_texts` key/value table for "I" (About this BBS)
// and the login-time disclaimer, getSystemStats() for "S" (System
// Stats), last_login_at + listMembers() for "L" (List members) - this
// project's first schema migration (see below), and a `news` system text
// for "N". Then secure-by-default account seeding and login brute-force
// protection. This update: REGISTRATION ABUSE LIMIT (users.registered_ip
// + isRegistrationBlocked) - item 4 of the project roadmap's "Before
// this goes public" checklist.
//
// Password hashing uses bcryptjs (pure JS, no native build step) rather
// than the faster native "bcrypt" package, to minimize the number of
// native modules this project depends on alongside better-sqlite3 (which
// is itself native but ships prebuilt binaries for common platforms).

import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import path from "path";
import fs from "fs";
import { listAreasForLevel, migrateAreaSchema } from "./areas";

const DATA_DIR = path.join(__dirname, "..", "data");
const DB_PATH = path.join(DATA_DIR, "abbs.sqlite");

// better-sqlite3 creates the .sqlite file itself but not missing parent
// directories - ensure "data/" exists before opening.
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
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

  CREATE TABLE IF NOT EXISTS login_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    handle_attempted TEXT NOT NULL,
    success INTEGER NOT NULL,
    at TEXT NOT NULL DEFAULT (datetime('now')),
    ip TEXT
  );

  CREATE TABLE IF NOT EXISTS boards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    read_level INTEGER NOT NULL DEFAULT 0,
    post_level INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    board_id INTEGER NOT NULL REFERENCES boards(id),
    author_id INTEGER NOT NULL REFERENCES users(id),
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS private_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_user_id INTEGER NOT NULL REFERENCES users(id),
    to_user_id INTEGER NOT NULL REFERENCES users(id),
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    read_at TEXT
  );

  CREATE TABLE IF NOT EXISTS system_texts (
    key TEXT PRIMARY KEY,
    body TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS catalogs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    read_level INTEGER NOT NULL DEFAULT 0,
    post_level INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    catalog_id INTEGER NOT NULL REFERENCES catalogs(id),
    original_filename TEXT NOT NULL,
    stored_filename TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    uploader_id INTEGER NOT NULL REFERENCES users(id),
    size_bytes INTEGER NOT NULL,
    download_count INTEGER NOT NULL DEFAULT 0,
    uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- "Wordstar" (games menu): a single shared row - the current word, its
  -- scrambled form, the champion who set it, and the word before it. Shared
  -- by every caller and kept across sessions, unlike the single-player
  -- games. The CHECK keeps it to exactly one row.
  CREATE TABLE IF NOT EXISTS wordstar (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    word TEXT NOT NULL,
    champion TEXT NOT NULL,
    old_word TEXT NOT NULL,
    scrambled TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Hall-of-fame champions for the games that keep one (Football,
  -- Dragonslayer): one row per game, last writer wins. Unlike Wordstar's
  -- single contested word, nothing here needs an atomic compare-and-set.
  CREATE TABLE IF NOT EXISTS game_champions (
    game TEXT PRIMARY KEY,
    champion TEXT NOT NULL,
    achieved_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// ---- schema migrations ----
//
// CREATE TABLE IF NOT EXISTS only helps on a FRESH database - it does
// nothing to a table that already exists, so a column added to the
// definition above never reaches an existing data/abbs.sqlite on its
// own. Each migration here therefore checks whether it's needed first,
// so it's safe to run on every startup (fresh DB, already-migrated DB,
// or an old DB from before the column existed).
//
// Migration 1: users.last_login_at (for "L - List members").
const userColumns = db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
if (!userColumns.some((c) => c.name === "last_login_at")) {
  db.exec("ALTER TABLE users ADD COLUMN last_login_at TEXT");
  console.log("Migrated: added users.last_login_at.");
}

// Migration 2: login_attempts.ip (for brute-force protection). Rows
// logged before this migration simply have a NULL ip, which never matches
// an IP lookup - correct, since we genuinely don't know where they came
// from.
const attemptColumns = db.prepare("PRAGMA table_info(login_attempts)").all() as Array<{ name: string }>;
if (!attemptColumns.some((c) => c.name === "ip")) {
  db.exec("ALTER TABLE login_attempts ADD COLUMN ip TEXT");
  console.log("Migrated: added login_attempts.ip.");
}

// Migration 3: users.registered_ip (for the registration abuse limit).
// Accounts created before this migration (and the seeded SYSOP/TESTER)
// have a NULL registered_ip, which never matches an IP lookup - so they
// simply don't count toward anyone's limit.
// NOTE: this is the one place an IP is stored per ACCOUNT rather than per
// login attempt - personal data in some jurisdictions; decide a retention
// policy (and mention it in the disclaimer) before deploying.
const userColumns2 = db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
if (!userColumns2.some((c) => c.name === "registered_ip")) {
  db.exec("ALTER TABLE users ADD COLUMN registered_ip TEXT");
  console.log("Migrated: added users.registered_ip.");
}

// Migration 4: users.email. Nullable at the schema level even though the
// registration FORM now requires it (see session.ts) - SQLite can't
// retroactively require a value for accounts that already exist (SYSOP,
// TESTER, anyone registered before this migration), so those simply have
// a NULL email going forward, same pattern as registered_ip in migration
// 3.
const userColumns3 = db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
if (!userColumns3.some((c) => c.name === "email")) {
  db.exec("ALTER TABLE users ADD COLUMN email TEXT");
  console.log("Migrated: added users.email.");
}

// Migration 5: users.colour (retro look stage 2c): 1 = show colour (the default, so every
// existing member gets it), 0 = plain text. Presentation only; see DESIGN-RETRO-STAGE2C.md.
const userColumns4 = db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
if (!userColumns4.some((c) => c.name === "colour")) {
  db.exec("ALTER TABLE users ADD COLUMN colour INTEGER NOT NULL DEFAULT 1");
  console.log("Migrated: added users.colour.");
}

// Migration 6: users.editor (1.1): 0 = the line editor (the default for every member), 1 = the
// full-screen message editor. Presentation only.
const userColumns5 = db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
if (!userColumns5.some((c) => c.name === "editor")) {
  db.exec("ALTER TABLE users ADD COLUMN editor INTEGER NOT NULL DEFAULT 0");
  console.log("Migrated: added users.editor.");
}

// Migration 7: threading (1.1). posts.parent_id = the post a reply answers (NULL for a new topic);
// posts.thread_id = the id of the thread's first post. Every existing post becomes a one-message thread
// (thread_id = its own id), so nothing already posted changes. See threads.ts.
const postColumns = db.prepare("PRAGMA table_info(posts)").all() as Array<{ name: string }>;
if (!postColumns.some((c) => c.name === "parent_id")) {
  db.exec("ALTER TABLE posts ADD COLUMN parent_id INTEGER");
  console.log("Migrated: added posts.parent_id.");
}
if (!postColumns.some((c) => c.name === "thread_id")) {
  db.exec("ALTER TABLE posts ADD COLUMN thread_id INTEGER");
  console.log("Migrated: added posts.thread_id.");
}
db.exec("UPDATE posts SET thread_id = id WHERE thread_id IS NULL");

// Migration 8: categories (1.4.0). A categories table, and boards.category_id / catalogs.category_id plus a
// `hidden` flag on each, so the board and catalogue lists can be grouped under headings the sysop manages
// (see areas.ts). Existing areas get no category and stay visible, so nothing changes until it is set up.
migrateAreaSchema(db);

// Indexes for the lookups run on EVERY login attempt / registration -
// kept cheap so that a flood of attempts can't itself become a
// slow-query problem. Created after the migrations above so the ip
// columns are guaranteed to exist. IF NOT EXISTS makes this safe on every
// startup.
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_login_attempts_ip ON login_attempts (ip, at);
  CREATE INDEX IF NOT EXISTS idx_login_attempts_handle ON login_attempts (handle_attempted COLLATE NOCASE, at);
  CREATE INDEX IF NOT EXISTS idx_users_registered_ip ON users (registered_ip, created_at);
  CREATE INDEX IF NOT EXISTS idx_posts_thread ON posts (board_id, thread_id);
`);

export interface UserRecord {
  id: number;
  handle: string;
  password_hash: string;
  security_level: number;
  real_name: string | null;
  credits: number;
  created_at: string;
  last_login_at: string | null;
  registered_ip: string | null;
  email: string | null;
  colour: number; // 1 = colour on (default), 0 = off
  editor: number; // 0 = line editor (default), 1 = full-screen editor
}

export interface Board {
  id: number;
  name: string;
  read_level: number;
  post_level: number;
  category_id?: number | null; // the category it is listed under (null = none)
  category_name?: string | null; // joined in by the list queries, not a real column
  hidden?: number; // 1 = not shown to callers
}

export interface Post {
  id: number;
  board_id: number;
  author_id: number;
  subject: string;
  body: string;
  created_at: string;
  parent_id: number | null; // the post this one answers (null for a new topic)
  thread_id: number; // the id of the thread's first post
  author_handle: string; // joined in, not a real column
}

export interface PrivateMessage {
  id: number;
  from_user_id: number;
  to_user_id: number;
  body: string;
  created_at: string;
  read_at: string | null;
  from_handle: string; // joined in, not a real column
}

export interface SystemStats {
  totalUsers: number;
  totalLogins: number;
  totalPosts: number;
  totalPrivateMessages: number;
  newestMember: string | null;
  totalUploads: number;
  totalDownloads: number;
}

/** Deliberately minimal: a member directory shows who exists and when
 *  they were last around - NOT real names, security levels, or credits,
 *  none of which other callers need to see. */
export interface MemberSummary {
  handle: string;
  last_login_at: string | null;
}

export interface Catalog {
  id: number;
  name: string;
  description: string;
  read_level: number;
  post_level: number;
  category_id?: number | null;
  category_name?: string | null; // joined in by the list queries, not a real column
  hidden?: number;
}

export interface FileRecord {
  id: number;
  catalog_id: number;
  original_filename: string;
  stored_filename: string;
  description: string;
  uploader_id: number;
  size_bytes: number;
  download_count: number;
  uploaded_at: string;
  uploader_handle: string; // joined in, not a real column
}

// Security level assigned to freshly self-registered accounts.
// The original BASIC's application flow routed new users to a
// human-reviewed, initially-unprivileged holding state before a sysop
// approved them (see AA_APP_128 finding in the project roadmap). This
// port deliberately simplifies that to immediate access at a low level -
// worth revisiting if a "pending approval" concept is ever wanted.
export const DEFAULT_NEW_USER_LEVEL = 1;

// Flat credit award for posting to a board. The original had a whole
// per-security-level credit table for this (CONFIG_MAP.md addresses
// 3060-3069) - simplified to one flat number until a general per-BBS
// settings system exists to hold the real per-level table.
export const CREDITS_PER_POST = 1;

// Most members shown by "L". The original paginated its listing; this
// port caps instead and says so, since real pagination needs a new input
// mode that isn't worth building until the list can actually get long.
export const MEMBER_LIST_LIMIT = 50;

// ---- login brute-force protection ----
//
// Failures are counted over a rolling window from login_attempts. Two
// independent limits, either of which blocks further login attempts:
//   - per IP:     stops one machine hammering many handles/passwords
//   - per handle: stops many machines (or one rotating its address)
//                 hammering one account
// The per-connection "3 strikes" in session.ts is kept as a speed bump
// but is NOT the real defense - reconnecting resets it; these limits
// persist across connections.
//
// Known trade-offs, accepted deliberately:
//   - The per-handle limit means an attacker can lock a victim's handle
//     out for the window by failing on purpose. That's the standard cost
//     of any lockout; it clears on its own when the window slides past.
//   - Many users behind one shared address (NAT, a campus) share the
//     per-IP allowance. 10 is loose enough that normal mistyping won't
//     trip it.
export const LOGIN_WINDOW_MINUTES = 15;
export const MAX_FAILURES_PER_IP = 10;
export const MAX_FAILURES_PER_HANDLE = 10;

// ---- registration abuse limit ----
//
// At most this many NEW accounts per IP per rolling window. Loose enough
// for a household or office sharing one address, tight enough to stop a
// script from mass-creating accounts. NOT a defense against an attacker
// with many addresses; a global "N accounts per hour" cap would be, but
// it would let an attack block LEGITIMATE sign-ups, so it is deliberately
// not implemented - the next lever if abuse ever appears.
export const REGISTRATION_WINDOW_HOURS = 24;
export const MAX_REGISTRATIONS_PER_IP = 5;

// Minimum security level considered "the sysop" for feedback routing -
// the first account at or above this level receives Feedback messages.
// (Separate from SYSOP_CHAT_MIN_LEVEL in sessions.ts, which is 8 rather
// than 9 - the original's own config used both 8 and 9 as "staff-ish"
// thresholds in different contexts. The in-app sysop menu these once
// also lined up with no longer exists - see the Security principle in
// the project roadmap - so these are now just independent constants.)
const SYSOP_LEVEL_THRESHOLD = 9;

// Keys used in system_texts. "about" backs "I"; "disclaimer" is shown
// once right after login, mirroring the original's separate <-INFO file
// (a sysop liability disclaimer, NOT the same file as "I"'s <-INFORMATION
// - see the project roadmap's "I" finding for why those two get confused).
// "news" backs "N" and the once-a-day login news; a row keyed
// "news_<level>" (e.g. "news_3") overrides it for users at exactly that
// security level - the port's stand-in for the original's per-level
// <-NEWS <level> files.
export const SYSTEM_TEXT_ABOUT = "about";
export const SYSTEM_TEXT_DISCLAIMER = "disclaimer";
export const SYSTEM_TEXT_NEWS = "news";

// ---- account seeding: SECURE BY DEFAULT ----
//
// The known test logins below are for LOCAL DEVELOPMENT ONLY and are
// seeded only when the server is started with the explicit --dev-seed
// flag (the "dev" script in package.json passes it; "start" does not, so
// a deployed server is safe by default). A flag rather than an env var so
// it behaves identically on Windows with no extra dependency.
//
// Without --dev-seed, a fresh database gets ONLY a SYSOP account whose
// password is randomly generated and printed ONCE to the console.
const DEV_SEED = process.argv.includes("--dev-seed");

// The same flag doubles as "this is a local development run" for other
// modules (e.g. server.ts uses it to allow localhost WebSocket origins and
// to bind to loopback only). Exported so there is exactly ONE place that
// reads the command line for it.
export const DEV_MODE = DEV_SEED;

const DEV_SYSOP = { handle: "SYSOP", password: "sysop123", level: 9, real_name: "The Sysop" };
const DEV_TESTER = { handle: "TESTER", password: "tester123", level: 1, real_name: "Test User" };

function seedIfEmpty(): void {
  const row = db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number };
  if (row.n > 0) return;

  const insert = db.prepare(
    "INSERT INTO users (handle, password_hash, security_level, real_name) VALUES (?, ?, ?, ?)"
  );

  if (DEV_SEED) {
    for (const u of [DEV_SYSOP, DEV_TESTER]) {
      insert.run(u.handle, bcrypt.hashSync(u.password, 10), u.level, u.real_name);
    }
    console.log("DEV MODE (--dev-seed): seeded well-known test accounts:");
    console.log(`  ${DEV_SYSOP.handle}  / ${DEV_SYSOP.password}   (security level ${DEV_SYSOP.level})`);
    console.log(`  ${DEV_TESTER.handle} / ${DEV_TESTER.password}  (security level ${DEV_TESTER.level})`);
    console.log("These are publicly guessable - never run a public server with --dev-seed.");
    return;
  }

  // 16 URL-safe characters (~96 bits of randomness).
  const password = crypto.randomBytes(12).toString("base64url");
  insert.run("SYSOP", bcrypt.hashSync(password, 10), 9, "The Sysop");
  console.log("");
  console.log("==================================================================");
  console.log(" FIRST RUN: created the SYSOP account (security level 9).");
  console.log("");
  console.log(`   Handle:   SYSOP`);
  console.log(`   Password: ${password}`);
  console.log("");
  console.log(" This password is shown ONCE and is not stored anywhere readable.");
  console.log(" Log in and change it right away (Your status -> Change password).");
  console.log("==================================================================");
  console.log("");
}

/**
 * Refuses to start if a privileged SYSOP account still has the
 * well-known development password - the mistake most likely to actually
 * happen (e.g. uploading a local data/ folder along with the app).
 *
 * Deliberately checks ONLY the SYSOP account, never TESTER or any other
 * handle: anyone can register an account named TESTER with password
 * tester123, so checking it would let an attacker crash the server on its
 * next restart. Nobody can register their way into SYSOP at level 9.
 * Skipped entirely under --dev-seed.
 */
function refuseKnownDefaultSysop(): void {
  if (DEV_SEED) return;

  const sysop = db
    .prepare("SELECT password_hash, security_level FROM users WHERE handle = ?")
    .get(DEV_SYSOP.handle) as { password_hash: string; security_level: number } | undefined;

  if (
    sysop &&
    sysop.security_level >= SYSOP_LEVEL_THRESHOLD &&
    bcrypt.compareSync(DEV_SYSOP.password, sysop.password_hash)
  ) {
    console.error("");
    console.error("REFUSING TO START: the SYSOP account still has the well-known");
    console.error("development password. Anyone could log in as sysop.");
    console.error("");
    console.error("To fix, do ONE of:");
    console.error("  - Run 'npm run dev', log in as SYSOP, and change the password");
    console.error("    (Your status -> Change password), then start normally; or");
    console.error("  - Delete the data/ folder (this ERASES all data) to let a fresh");
    console.error("    database be created with a random SYSOP password; or");
    console.error("  - Start with --dev-seed if this is a local development run.");
    console.error("");
    process.exit(1);
  }
}

function seedBoardsIfEmpty(): void {
  const row = db.prepare("SELECT COUNT(*) AS n FROM boards").get() as { n: number };
  if (row.n > 0) return;

  const seed: Array<Omit<Board, "id">> = [
    { name: "General Discussion", read_level: 0, post_level: 0 },
    { name: "Feedback & Suggestions", read_level: 0, post_level: 0 },
    { name: "Tech Talk", read_level: 0, post_level: 1 },
    { name: "Sysop Announcements", read_level: 0, post_level: 9 },
  ];

  const insert = db.prepare(
    "INSERT INTO boards (name, read_level, post_level) VALUES (?, ?, ?)"
  );
  for (const b of seed) {
    insert.run(b.name, b.read_level, b.post_level);
  }
  console.log(`Seeded ${seed.length} default message boards.`);
}

/** Default file catalogs. Unlike the original's fixed set of up to 10
 *  physical disk drives (each a separate "database"), these are just
 *  rows - adding more later needs no code change, only new rows (via the
 *  future standalone sysop tool, or direct DB edit for now). */
function seedCatalogsIfEmpty(): void {
  const row = db.prepare("SELECT COUNT(*) AS n FROM catalogs").get() as { n: number };
  if (row.n > 0) return;

  const seed: Array<Omit<Catalog, "id">> = [
    {
      name: "General Files",
      description: "Anything goes - utilities, documents, art, whatever.",
      read_level: 0,
      post_level: 1,
    },
    {
      name: "Sysop Uploads",
      description: "Files posted by the sysop.",
      read_level: 0,
      post_level: 9,
    },
  ];

  const insert = db.prepare(
    "INSERT INTO catalogs (name, description, read_level, post_level) VALUES (?, ?, ?, ?)"
  );
  for (const c of seed) {
    insert.run(c.name, c.description, c.read_level, c.post_level);
  }
  console.log(`Seeded ${seed.length} default file catalogs.`);
}

/** The login-time disclaimer, as first shipped (content liability only). Kept so an
 *  existing database that still holds EXACTLY this text can be upgraded below. */
const DISCLAIMER_V1 =
  "The sysop is not responsible for the content of messages " +
  "posted by users of this system. All opinions expressed are " +
  "those of the individual posters, not the system operator.";

/** The current default: the same disclaimer plus a plain statement of what personal
 *  data is kept and for how long. The numbers here MUST match the retention settings
 *  in limits.ts (30 days for IP addresses, 180 days for private messages) - see
 *  retention.ts. */
const DISCLAIMER_DEFAULT =
  DISCLAIMER_V1 +
  "\n\n" +
  "PRIVACY: To register you give a handle, a real name and an email " +
  "address. Your real name and email are kept for as long as your " +
  "account exists and are seen only by the sysop, never by other " +
  "members; no email is ever sent. Your IP address is noted when you " +
  "register and each time you try to log in, to stop abuse, and is " +
  "removed after 30 days. Private messages are deleted after 180 " +
  "days. Your posts, uploads and game records are kept until the " +
  "sysop removes them. To have your account and personal details " +
  "erased, send Feedback (F) to the sysop, and say if you also want " +
  "your posts removed.";

/** Inserts any default system text whose KEY is missing - per key, not
 *  "only if the whole table is empty". The earlier "table is empty" check
 *  meant a default added in a later update (like "news") could never
 *  reach an existing database, since that table already had rows. Using
 *  INSERT OR IGNORE also means this can never overwrite text a sysop has
 *  since edited: a key that already exists is simply left alone. */
function seedMissingSystemTexts(): void {
  const seed: Array<{ key: string; body: string }> = [
    {
      key: SYSTEM_TEXT_ABOUT,
      body:
        "This is a browser-based revival of a classic Commodore 128 " +
        "bulletin board system from 1990. Feel free to explore the " +
        "message boards, send private messages, and chat with the " +
        "sysop if they're online.",
    },
    {
      key: SYSTEM_TEXT_DISCLAIMER,
      body: DISCLAIMER_DEFAULT,
    },
    {
      key: SYSTEM_TEXT_NEWS,
      body:
        "Welcome to the All American BBS browser port! News and " +
        "announcements from the sysop will appear here. (Nothing new " +
        "to report yet - check the Sysop Announcements board too.)",
    },
  ];

  // One-time upgrade of an EXISTING database to the new disclaimer - but only if it
  // still holds the old default word for word, so text the sysop has edited is never
  // overwritten.
  const upgraded = db
    .prepare("UPDATE system_texts SET body = ? WHERE key = ? AND body = ?")
    .run(DISCLAIMER_DEFAULT, SYSTEM_TEXT_DISCLAIMER, DISCLAIMER_V1).changes;
  if (upgraded > 0) console.log("Updated the login disclaimer to include the privacy notice.");

  const insert = db.prepare("INSERT OR IGNORE INTO system_texts (key, body) VALUES (?, ?)");
  let added = 0;
  for (const s of seed) {
    added += insert.run(s.key, s.body).changes;
  }
  if (added > 0) {
    console.log(`Seeded ${added} default system text(s).`);
  }
}

seedIfEmpty();
seedBoardsIfEmpty();
seedMissingSystemTexts();
seedCatalogsIfEmpty();
refuseKnownDefaultSysop();

// ---- users ----

export function findUserByHandle(handle: string): UserRecord | undefined {
  return db.prepare("SELECT * FROM users WHERE handle = ?").get(handle) as UserRecord | undefined;
}

export function getUserById(id: number): UserRecord | undefined {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRecord | undefined;
}

/** Finds "the sysop" for routing purposes (Feedback, etc.) - the first
 *  account at or above SYSOP_LEVEL_THRESHOLD. The original had a single
 *  fixed sysop identity (plus an optional co-sysop cc, not carried
 *  forward here); this port simplifies to "whichever level-9+ account
 *  comes first," which is fine for the single-sysop case this project is
 *  currently designed around. */
export function getSysopUser(): UserRecord | undefined {
  return db
    .prepare("SELECT * FROM users WHERE security_level >= ? ORDER BY id LIMIT 1")
    .get(SYSOP_LEVEL_THRESHOLD) as UserRecord | undefined;
}

export function verifyPassword(user: UserRecord, plainPassword: string): boolean {
  return bcrypt.compareSync(plainPassword, user.password_hash);
}

/** Logs one login attempt (success or failure) with the caller's IP. The
 *  IP is what makes persistent, cross-connection limiting possible. */
export function recordLoginAttempt(handle: string, success: boolean, ip: string): void {
  db.prepare(
    "INSERT INTO login_attempts (handle_attempted, success, ip) VALUES (?, ?, ?)"
  ).run(handle, success ? 1 : 0, ip);
}

/**
 * Should this login attempt be refused outright? True if EITHER the
 * caller's IP or the targeted handle has too many recent failures.
 *
 * Call this BEFORE checking the password: a blocked attempt then costs a
 * couple of indexed queries instead of a full (deliberately slow) bcrypt
 * comparison, so a flood of attempts can't double as a CPU-exhaustion
 * attack.
 *
 * Applies identically whether or not the handle exists (unknown handles
 * are logged and counted too), so the lockout can't be used to discover
 * which accounts are real.
 *
 * A SUCCESSFUL login clears the handle's failure count (only failures
 * newer than that handle's most recent success are counted) - so a real
 * user who mistyped a few times isn't left near the edge. It deliberately
 * does NOT clear the IP count, so an attacker can't reset their own
 * counter by logging into an account they legitimately own.
 */
export function isLoginBlocked(handle: string, ip: string): boolean {
  const window = `-${LOGIN_WINDOW_MINUTES} minutes`;

  const ipFailures = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM login_attempts " +
        "WHERE ip = ? AND success = 0 AND at >= datetime('now', ?)"
      )
      .get(ip, window) as { n: number }
  ).n;
  if (ipFailures >= MAX_FAILURES_PER_IP) return true;

  const handleFailures = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM login_attempts " +
        "WHERE handle_attempted = ? COLLATE NOCASE AND success = 0 " +
        "AND at >= datetime('now', ?) " +
        "AND at > COALESCE((SELECT MAX(at) FROM login_attempts " +
        "  WHERE handle_attempted = ? COLLATE NOCASE AND success = 1), '')"
      )
      .get(handle, window, handle) as { n: number }
  ).n;
  return handleFailures >= MAX_FAILURES_PER_HANDLE;
}

/**
 * Has this IP already created its allowance of accounts recently? Call
 * this before ANY expensive registration work (password hashing is
 * deliberately slow), and again immediately before creating the account:
 * the second check closes the race where many connections all pass the
 * first check and then all finish registering.
 *
 * Counts the accounts whose registered_ip matches, created within the
 * rolling window. Accounts with no recorded IP (created before this
 * feature, or seeded) never match, so they don't count against anyone.
 */
export function isRegistrationBlocked(ip: string): boolean {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS n FROM users " +
      "WHERE registered_ip = ? AND created_at >= datetime('now', ?)"
    )
    .get(ip, `-${REGISTRATION_WINDOW_HOURS} hours`) as { n: number };
  return row.n >= MAX_REGISTRATIONS_PER_IP;
}

/** Stamps the user's last-login time (UTC, same format as every other
 *  timestamp in this database). Called on every successful login,
 *  including the immediate login after registering. Keyed by user ID,
 *  NOT handle, so it survives handle changes - which is exactly why this
 *  is a real column rather than being derived from login_attempts. */
export function updateLastLogin(userId: number): void {
  db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(userId);
}

/**
 * Creates a new user, recording the IP it was registered from (for the
 * registration abuse limit). Caller is responsible for having already
 * confirmed the handle doesn't exist (findUserByHandle returned
 * undefined) and that the IP isn't over its registration limit - the
 * UNIQUE constraint is a backstop against a race, not the primary check,
 * and will throw if violated.
 */
export function createUser(
  handle: string,
  plainPassword: string,
  realName: string,
  email: string,
  ip: string
): UserRecord {
  const hash = bcrypt.hashSync(plainPassword, 10);
  const info = db
    .prepare(
      "INSERT INTO users (handle, password_hash, security_level, real_name, email, registered_ip) " +
      "VALUES (?, ?, ?, ?, ?, ?)"
    )
    .run(handle, hash, DEFAULT_NEW_USER_LEVEL, realName, email, ip);
  return db.prepare("SELECT * FROM users WHERE id = ?").get(info.lastInsertRowid) as UserRecord;
}

/** Updates a user's password. Caller must have already verified the old
 *  password themselves - this function just performs the write. */
export function updatePassword(userId: number, newPlainPassword: string): void {
  const hash = bcrypt.hashSync(newPlainPassword, 10);
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, userId);
}

/**
 * Updates a user's handle. Caller is responsible for having already
 * confirmed the new handle doesn't belong to a DIFFERENT user
 * (findUserByHandle returned undefined, or returned this same user) - the
 * UNIQUE constraint is a backstop against a race, not the primary check.
 */
export function updateHandle(userId: number, newHandle: string): UserRecord {
  db.prepare("UPDATE users SET handle = ? WHERE id = ?").run(newHandle, userId);
  return db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as UserRecord;
}

/** Saves a member's colour on/off setting (stage 2c). Returns false if there is no such member. */
export function setColour(userId: number, on: boolean): boolean {
  return db.prepare("UPDATE users SET colour = ? WHERE id = ?").run(on ? 1 : 0, userId).changes === 1;
}

/** Saves a member's editor choice (1.1): true = full-screen editor, false = line editor. */
export function setEditor(userId: number, fullScreen: boolean): boolean {
  return db.prepare("UPDATE users SET editor = ? WHERE id = ?").run(fullScreen ? 1 : 0, userId).changes === 1;
}

export function addCredits(userId: number, amount: number): void {
  db.prepare("UPDATE users SET credits = credits + ? WHERE id = ?").run(amount, userId);
}

/** Alphabetical (case-insensitive) member directory, capped at `limit`.
 *  Returns the total count too so the caller can say "showing N of M". */
export function listMembers(limit: number): { members: MemberSummary[]; total: number } {
  const members = db
    .prepare(
      "SELECT handle, last_login_at FROM users ORDER BY handle COLLATE NOCASE LIMIT ?"
    )
    .all(limit) as MemberSummary[];
  const total = (db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
  return { members, total };
}

// ---- message boards ----

/** The boards a member at `level` may read, in LIST ORDER (by category, then id; hidden ones left out).
 *  Callers pick by position in this list, so the order is what they see. */
export function listBoardsForLevel(level: number): Board[] {
  return listAreasForLevel(db, "board", level) as Board[];
}

// ---- new-scan and last callers ----

/** New posts per board since `since` (a UTC "YYYY-MM-DD HH:MM:SS" stamp, the same
 *  format every timestamp here uses). Only boards the member's level may read, and
 *  never their own posts. Boards with nothing new are not returned. */
export function countNewPostsByBoard(
  level: number,
  userId: number,
  since: string
): Array<{ board_id: number; name: string; n: number }> {
  return db
    .prepare(
      `SELECT boards.id AS board_id, boards.name AS name, COUNT(*) AS n
       FROM posts JOIN boards ON boards.id = posts.board_id
       WHERE boards.read_level <= ? AND boards.hidden = 0 AND posts.author_id != ? AND posts.created_at > ?
       GROUP BY boards.id ORDER BY boards.id`
    )
    .all(level, userId, since) as Array<{ board_id: number; name: string; n: number }>;
}

/** New files per catalogue since `since`, with the same rules as the board count. */
export function countNewFilesByCatalog(
  level: number,
  userId: number,
  since: string
): Array<{ catalog_id: number; name: string; n: number }> {
  return db
    .prepare(
      `SELECT catalogs.id AS catalog_id, catalogs.name AS name, COUNT(*) AS n
       FROM files JOIN catalogs ON catalogs.id = files.catalog_id
       WHERE catalogs.read_level <= ? AND catalogs.hidden = 0 AND files.uploader_id != ? AND files.uploaded_at > ?
       GROUP BY catalogs.id ORDER BY catalogs.id`
    )
    .all(level, userId, since) as Array<{ catalog_id: number; name: string; n: number }>;
}

/** One entry in the last-callers list: a handle and when it last logged in. */
export interface LastCaller {
  handle: string;
  at: string;
}

/** The most recent callers, one line per member (their latest successful login),
 *  newest first, excluding `excludeUserId` (the person asking). Derived from
 *  login_attempts, so it only reaches back as far as that table is kept (30 days,
 *  see retention.ts), and it selects NO ip column. Erased accounts (deleted_<id>)
 *  are hidden, and so are sysop-level accounts (the sysop's comings and goings are
 *  not for show). The handle shown is the member's CURRENT one. */
export function listLastCallers(limit: number, excludeUserId: number): LastCaller[] {
  return db
    .prepare(
      `SELECT u.handle AS handle, MAX(la.at) AS at
       FROM login_attempts la JOIN users u ON u.handle = la.handle_attempted COLLATE NOCASE
       WHERE la.success = 1 AND u.id != ? AND u.security_level < ? AND u.handle NOT LIKE 'deleted\\_%' ESCAPE '\\'
       GROUP BY u.id ORDER BY at DESC LIMIT ?`
    )
    .all(excludeUserId, SYSOP_LEVEL_THRESHOLD, limit) as LastCaller[];
}

export function getBoardById(id: number): Board | undefined {
  return db.prepare("SELECT * FROM boards WHERE id = ?").get(id) as Board | undefined;
}

export function listPostsForBoard(boardId: number): Post[] {
  return db
    .prepare(
      `SELECT posts.*, users.handle AS author_handle
       FROM posts JOIN users ON users.id = posts.author_id
       WHERE posts.board_id = ?
       ORDER BY posts.id`
    )
    .all(boardId) as Post[];
}

export function getPostById(id: number): Post | undefined {
  return db
    .prepare(
      `SELECT posts.*, users.handle AS author_handle
       FROM posts JOIN users ON users.id = posts.author_id
       WHERE posts.id = ?`
    )
    .get(id) as Post | undefined;
}

export function createPost(
  boardId: number,
  authorId: number,
  subject: string,
  body: string,
  parentId: number | null = null
): Post {
  // A reply joins its parent's thread, but only if the parent is on the same board; anything else
  // starts a new topic.
  const parent = parentId
    ? (db.prepare("SELECT id, board_id, thread_id FROM posts WHERE id = ?").get(parentId) as
        | { id: number; board_id: number; thread_id: number }
        | undefined)
    : undefined;
  const valid = parent && parent.board_id === boardId ? parent : undefined;
  const insert = db.transaction((): number => {
    const info = db
      .prepare(
        "INSERT INTO posts (board_id, author_id, subject, body, parent_id, thread_id) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .run(boardId, authorId, subject, body, valid ? valid.id : null, valid ? valid.thread_id : null);
    const id = info.lastInsertRowid as number;
    if (!valid) db.prepare("UPDATE posts SET thread_id = id WHERE id = ?").run(id);
    return id;
  });
  const id = insert();
  addCredits(authorId, CREDITS_PER_POST);
  return getPostById(id)!;
}

// ---- private messages ----

export function listInboxForUser(userId: number): PrivateMessage[] {
  return db
    .prepare(
      `SELECT pm.*, u.handle AS from_handle
       FROM private_messages pm JOIN users u ON u.id = pm.from_user_id
       WHERE pm.to_user_id = ?
       ORDER BY pm.id DESC`
    )
    .all(userId) as PrivateMessage[];
}

export function countUnread(userId: number): number {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS n FROM private_messages WHERE to_user_id = ? AND read_at IS NULL"
    )
    .get(userId) as { n: number };
  return row.n;
}

export function markMessageRead(id: number): void {
  db.prepare(
    "UPDATE private_messages SET read_at = datetime('now') WHERE id = ? AND read_at IS NULL"
  ).run(id);
}

export function sendPrivateMessage(
  fromUserId: number,
  toUserId: number,
  body: string
): PrivateMessage {
  const info = db
    .prepare(
      "INSERT INTO private_messages (from_user_id, to_user_id, body) VALUES (?, ?, ?)"
    )
    .run(fromUserId, toUserId, body);
  return db
    .prepare(
      `SELECT pm.*, u.handle AS from_handle
       FROM private_messages pm JOIN users u ON u.id = pm.from_user_id
       WHERE pm.id = ?`
    )
    .get(info.lastInsertRowid) as PrivateMessage;
}

// ---- system texts ----

/** Returns the text for `key`, or a placeholder if it has none. Use
 *  findSystemText() instead when "no such row" needs to be distinguishable
 *  from real content (e.g. to fall back to a different key). */
export function getSystemText(key: string): string {
  return findSystemText(key) ?? "(no content set)";
}

/** Like getSystemText() but returns undefined when the key has no row. */
export function findSystemText(key: string): string | undefined {
  const row = db.prepare("SELECT body FROM system_texts WHERE key = ?").get(key) as
    | { body: string }
    | undefined;
  return row?.body;
}

/** The news shown to a user at `level`: a "news_<level>" override if the
 *  sysop has written one for exactly that level, otherwise the general
 *  "news" text. Mirrors the original's per-level <-NEWS <level> files
 *  (AA_BBS_128 lines 334-336), without its config-threshold/wildcard
 *  filename trick. */
export function getNewsForLevel(level: number): string {
  return findSystemText(`${SYSTEM_TEXT_NEWS}_${level}`) ?? getSystemText(SYSTEM_TEXT_NEWS);
}

/** Deliberately NOT wired to any in-app UI - per the project's Security
 *  principle (no admin functionality in the public-facing app). Exists so
 *  the future standalone sysop tool can reuse the same data layer. */
export function setSystemText(key: string, body: string): void {
  db.prepare(
    "INSERT INTO system_texts (key, body) VALUES (?, ?) " +
    "ON CONFLICT(key) DO UPDATE SET body = excluded.body"
  ).run(key, body);
}

// ---- system stats ----

/** Live stats derived directly from existing tables - deliberately NOT a
 *  separately-maintained counter file like the original's <-BBS STATS,
 *  so these numbers can never drift out of sync with the real data.
 *  "Total logins" counts successful rows in login_attempts, which has
 *  been logging every attempt since milestone 3 - so it's a genuine
 *  lifetime call count for this database, not an approximation. */
export function getSystemStats(): SystemStats {
  const totalUsers = (db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
  const totalLogins = (
    db.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE success = 1").get() as { n: number }
  ).n;
  const totalPosts = (db.prepare("SELECT COUNT(*) AS n FROM posts").get() as { n: number }).n;
  const totalPrivateMessages = (
    db.prepare("SELECT COUNT(*) AS n FROM private_messages").get() as { n: number }
  ).n;
  const newest = db
    .prepare("SELECT handle FROM users ORDER BY id DESC LIMIT 1")
    .get() as { handle: string } | undefined;
  const totalUploads = (db.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n;
  const totalDownloads = (
    db.prepare("SELECT COALESCE(SUM(download_count), 0) AS n FROM files").get() as { n: number }
  ).n;

  return {
    totalUsers,
    totalLogins,
    totalPosts,
    totalPrivateMessages,
    newestMember: newest?.handle ?? null,
    totalUploads,
    totalDownloads,
  };
}

// ---- file transfer ("D - Downloads") ----

/** The catalogues a member at `level` may read, in LIST ORDER (by category, then id; hidden ones left out). */
export function listCatalogsForLevel(level: number): Catalog[] {
  return listAreasForLevel(db, "catalog", level) as Catalog[];
}

export function getCatalogById(id: number): Catalog | undefined {
  return db.prepare("SELECT * FROM catalogs WHERE id = ?").get(id) as Catalog | undefined;
}

export function listFilesForCatalog(catalogId: number): FileRecord[] {
  return db
    .prepare(
      `SELECT files.*, users.handle AS uploader_handle
       FROM files JOIN users ON users.id = files.uploader_id
       WHERE files.catalog_id = ?
       ORDER BY files.id DESC`
    )
    .all(catalogId) as FileRecord[];
}

export function getFileById(id: number): FileRecord | undefined {
  return db
    .prepare(
      `SELECT files.*, users.handle AS uploader_handle
       FROM files JOIN users ON users.id = files.uploader_id
       WHERE files.id = ?`
    )
    .get(id) as FileRecord | undefined;
}

/** Records a file that has ALREADY been saved to disk (by the HTTP
 *  upload endpoint - see server.ts) under `storedFilename`. This function
 *  only writes the database row; it never touches the filesystem itself. */
export function createFileRecord(
  catalogId: number,
  originalFilename: string,
  storedFilename: string,
  description: string,
  uploaderId: number,
  sizeBytes: number
): FileRecord {
  const info = db
    .prepare(
      `INSERT INTO files
         (catalog_id, original_filename, stored_filename, description, uploader_id, size_bytes)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(catalogId, originalFilename, storedFilename, description, uploaderId, sizeBytes);
  return getFileById(info.lastInsertRowid as number)!;
}

export function incrementDownloadCount(fileId: number): void {
  db.prepare("UPDATE files SET download_count = download_count + 1 WHERE id = ?").run(fileId);
}

// ---- Wordstar (games menu) ----
//
// The one shared-state game so far. See the `wordstar` table above.

export interface WordstarState {
  word: string;
  champion: string;
  old_word: string;
  scrambled: string;
}

// Seeded once (INSERT OR IGNORE: never overwrites a game in progress). The
// champion "THE HOUSE" cannot collide with a real handle (handles have no
// spaces), so every real caller gets a turn at the first word.
db.prepare(
  "INSERT OR IGNORE INTO wordstar (id, word, champion, old_word, scrambled) " +
    "VALUES (1, 'KEYBOARD', 'THE HOUSE', 'TELEPHONE', 'DRAOBYEK')"
).run();

export function getWordstar(): WordstarState {
  return db
    .prepare("SELECT word, champion, old_word, scrambled FROM wordstar WHERE id = 1")
    .get() as WordstarState;
}

/**
 * Crowns a new champion, but ONLY if the word is still `expectedWord` (the
 * one the caller just solved). Two callers can solve the same word at the
 * same moment; better-sqlite3 is synchronous and this is a single UPDATE,
 * so exactly one of them gets `true` and the other `false`. The old word is
 * moved to old_word in the same statement (SQLite evaluates every SET
 * expression against the row as it was BEFORE the update).
 */
export function claimWordstar(
  expectedWord: string,
  newWord: string,
  champion: string,
  scrambled: string
): boolean {
  const info = db
    .prepare(
      "UPDATE wordstar SET old_word = word, word = ?, champion = ?, scrambled = ?, " +
        "updated_at = datetime('now') WHERE id = 1 AND word = ?"
    )
    .run(newWord, champion, scrambled, expectedWord);
  return info.changes === 1;
}

// ---- game champions (Football, Dragonslayer) ----

export interface GameChampion {
  champion: string;
  achieved_at: string;
}

export function getGameChampion(game: string): GameChampion | undefined {
  return db
    .prepare("SELECT champion, achieved_at FROM game_champions WHERE game = ?")
    .get(game) as GameChampion | undefined;
}

/** Records `champion` as the current champion of `game` (replacing any
 *  earlier one). `champion` is always a caller's handle, which registration
 *  restricts to letters, digits and underscore. */
export function setGameChampion(game: string, champion: string): void {
  db.prepare(
    "INSERT INTO game_champions (game, champion, achieved_at) VALUES (?, ?, datetime('now')) " +
      "ON CONFLICT(game) DO UPDATE SET champion = excluded.champion, " +
      "achieved_at = excluded.achieved_at"
  ).run(game, champion);
}

/**
 * The open database handle, for self-contained feature modules that own their
 * own tables (Quadrant Conflict, in src/quadrant/store.ts). Deliberately an
 * exception to "the schema lives in db.ts": a large feature keeps its tables
 * beside the code that uses them. Such a module must create its tables with
 * CREATE TABLE IF NOT EXISTS and do every change inside a transaction.
 */
export function getDb(): Database.Database {
  return db;
}
