// Self-check of the categories feature (run: npm run ar-check). It runs the REAL code (areas.ts) against real
// in-memory SQLite databases: the migration of an OLD database (no categories yet) without losing anything,
// the order the lists come out in, the headings, every sysop command with its refusals, and the rule that an
// area holding posts or files is never deleted.

import Database from "better-sqlite3";
import { headingFor, listAreasForLevel, migrateAreaSchema, report, runAreaCommand, MAX_AREA_NAME, MAX_CATEGORY_NAME, MAX_CATALOG_DESCRIPTION } from "./areas";

let checks = 0, failures = 0;
function check(n: string, ok: boolean, d = ""): void { checks++; if (!ok) { failures++; console.log(`FAIL  ${n}${d ? "  (" + d + ")" : ""}`); } }

/** The schema as it was BEFORE 1.4.0 (no categories, no hidden flag), with a few areas already in it. */
function oldDb(): Database.Database {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, handle TEXT UNIQUE NOT NULL);
    CREATE TABLE boards (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, read_level INTEGER NOT NULL DEFAULT 0, post_level INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE posts (id INTEGER PRIMARY KEY AUTOINCREMENT, board_id INTEGER NOT NULL REFERENCES boards(id), author_id INTEGER NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL);
    CREATE TABLE catalogs (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, description TEXT NOT NULL DEFAULT '', read_level INTEGER NOT NULL DEFAULT 0, post_level INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE files (id INTEGER PRIMARY KEY AUTOINCREMENT, catalog_id INTEGER NOT NULL REFERENCES catalogs(id), original_filename TEXT NOT NULL, stored_filename TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '', uploader_id INTEGER NOT NULL, size_bytes INTEGER NOT NULL);
  `);
  const b = db.prepare("INSERT INTO boards (name, read_level, post_level) VALUES (?, ?, ?)");
  for (const n of ["General Discussion", "Feedback", "ABBS Release", "Sysop Announcements", "Retro Gaming"]) b.run(n, 0, 0);
  const c = db.prepare("INSERT INTO catalogs (name, description, read_level, post_level) VALUES (?, ?, ?, ?)");
  c.run("General Files", "Anything goes", 0, 1);
  c.run("Sysop Uploads", "Files from the sysop", 0, 9);
  c.run("C128 Games", "Commercial games", 0, 1);
  return db;
}
const run = (db: Database.Database, ...args: string[]) => runAreaCommand(db, args);
const names = (db: Database.Database, kind: "board" | "catalog", level = 9): string[] => listAreasForLevel(db, kind, level).map((a) => a.name);
const cols = (db: Database.Database, table: string): string[] => (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);

// ---- the migration of an OLD database
const db = oldDb();
db.prepare("INSERT INTO users (handle) VALUES ('SYSOP')").run();
db.prepare("INSERT INTO posts (board_id, author_id, subject, body) VALUES (3, 1, 'Hello', 'World')").run();
db.prepare("INSERT INTO files (catalog_id, original_filename, stored_filename, uploader_id, size_bytes) VALUES (3, 'game.d64', 'abc', 1, 100)").run();
const boardsBefore = JSON.stringify(db.prepare("SELECT id, name, read_level, post_level FROM boards ORDER BY id").all());
migrateAreaSchema(db);
check("the migration adds category_id and hidden to boards and catalogs, and the categories table",
  cols(db, "boards").includes("category_id") && cols(db, "boards").includes("hidden") && cols(db, "catalogs").includes("category_id") && cols(db, "catalogs").includes("hidden") && cols(db, "categories").length === 4);
check("existing boards and catalogues keep every value, with no category and not hidden",
  JSON.stringify(db.prepare("SELECT id, name, read_level, post_level FROM boards ORDER BY id").all()) === boardsBefore &&
  (db.prepare("SELECT COUNT(*) AS n FROM boards WHERE category_id IS NULL AND hidden = 0").get() as { n: number }).n === 5 &&
  (db.prepare("SELECT COUNT(*) AS n FROM catalogs WHERE category_id IS NULL AND hidden = 0").get() as { n: number }).n === 3);
check("posts and files are untouched", (db.prepare("SELECT COUNT(*) AS n FROM posts").get() as { n: number }).n === 1 && (db.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n === 1);
migrateAreaSchema(db); migrateAreaSchema(db);
check("running the migration again is harmless", cols(db, "boards").filter((c) => c === "category_id").length === 1 && cols(db, "catalogs").filter((c) => c === "hidden").length === 1);

// ---- with no categories the lists look exactly as before
check("with no categories the boards come out in id order", names(db, "board").join("|") === "General Discussion|Feedback|ABBS Release|Sysop Announcements|Retro Gaming");
{
  const rows = listAreasForLevel(db, "board", 9);
  check("...and no heading is wanted anywhere", rows.every((_, i) => headingFor(rows, i) === ""));
}

// ---- categories: add
const a1 = run(db, "category", "add", "board", "The BBS");
check("a category can be added; its sort order defaults to 10", a1.ok && a1.changed && a1.message.includes("sort order 10"), JSON.stringify(a1));
const a2 = run(db, "category", "add", "board", "Commodore");
check("the next one defaults to 10 more", a2.ok && a2.message.includes("sort order 20"), JSON.stringify(a2));
const a3 = run(db, "category", "add", "board", "ABBS Project", "--order=15");
check("--order sets it explicitly", a3.ok && a3.message.includes("sort order 15"));
check("a duplicate name is refused, in any capitalisation", !run(db, "category", "add", "board", "the bbs").ok);
check("the same name is allowed for the OTHER kind (boards and catalogues keep separate categories)", run(db, "category", "add", "catalog", "The BBS").ok);
check("an empty name, an over-long name and a bad kind are refused",
  !run(db, "category", "add", "board", "   ").ok && !run(db, "category", "add", "board", "x".repeat(MAX_CATEGORY_NAME + 1)).ok && run(db, "category", "add", "board", "x".repeat(MAX_CATEGORY_NAME)).ok && !run(db, "category", "add", "forum", "Nope").ok);
check("a bad --order is refused", !run(db, "category", "add", "board", "Z1", "--order=abc").ok && !run(db, "category", "add", "board", "Z2", "--order=-5").ok);
check("a name with control characters is stored cleaned", run(db, "category", "add", "board", "Clean\u001b[2J Name").ok && !!db.prepare("SELECT 1 FROM categories WHERE name = 'Clean [2J Name'").get());
db.prepare("DELETE FROM categories WHERE name LIKE 'x%' OR name LIKE 'Clean%'").run();

// ---- the list order and the headings
// categories now: 1 The BBS (10), 2 Commodore (20), 3 ABBS Project (15), 4 The BBS [catalog]
check("moving boards into categories works", run(db, "board", "move", "1", "The BBS").ok && run(db, "board", "move", "Feedback", "1").ok && run(db, "board", "move", "ABBS Release", "ABBS Project").ok && run(db, "board", "move", "5", "commodore").ok);
{
  const rows = listAreasForLevel(db, "board", 9);
  check("the list is grouped: categories by sort order, then uncategorised, by id inside each",
    rows.map((r) => r.name).join("|") === "General Discussion|Feedback|ABBS Release|Retro Gaming|Sysop Announcements", rows.map((r) => r.name).join("|"));
  check("headings appear once per group, and 'Other' gathers the rest",
    rows.map((_, i) => headingFor(rows, i)).join("|") === "The BBS||ABBS Project|Commodore|Other");
  check("each row carries its category name", rows[0].category_name === "The BBS" && rows[4].category_name === null);
}
check("changing a category's sort order reorders the list", run(db, "category", "order", "board", "Commodore", "5").ok && names(db, "board").join("|") === "Retro Gaming|General Discussion|Feedback|ABBS Release|Sysop Announcements");
check("a category can be named by id", run(db, "category", "order", "board", "2", "20").ok && names(db, "board")[0] === "General Discussion");
check("a bad sort order or an unknown category is refused", !run(db, "category", "order", "board", "Commodore", "x").ok && !run(db, "category", "order", "board", "Nope", "5").ok);
check("move --none takes an area out of its category", run(db, "board", "move", "General Discussion", "--none").ok && names(db, "board").join("|") === "Feedback|ABBS Release|Retro Gaming|General Discussion|Sysop Announcements", names(db, "board").join("|"));
{
  const rows = listAreasForLevel(db, "board", 9);
  check("...it then falls into 'Other'", rows.find((r) => r.name === "General Discussion")!.category_name === null);
}
check("move into an unknown category is refused, listing the real ones", (() => { const r = run(db, "board", "move", "1", "Nowhere"); return !r.ok && r.reason.includes("The BBS") && r.reason.includes("Commodore"); })());
check("a board cannot be moved into a CATALOG category (kinds are separate)", (db.prepare("SELECT kind FROM categories WHERE id = 4").get() as { kind: string }).kind === "catalog" && !run(db, "board", "move", "1", "4").ok);

// ---- read level and hidden
db.prepare("UPDATE boards SET read_level = 5 WHERE name = 'Sysop Announcements'").run();
check("a board above the member's level is not listed", !names(db, "board", 1).includes("Sysop Announcements") && names(db, "board", 5).includes("Sysop Announcements"));
const h1 = run(db, "board", "hide", "Feedback");
check("hide removes a board from the list but keeps the row", h1.ok && h1.changed && !names(db, "board").includes("Feedback") && !!db.prepare("SELECT 1 FROM boards WHERE name = 'Feedback'").get());
const h2 = run(db, "board", "hide", "Feedback");
check("hiding twice says so and changes nothing", h2.ok && !h2.changed && h2.message.includes("already hidden"));
check("show brings it back", run(db, "board", "show", "Feedback").ok && names(db, "board").includes("Feedback"));
check("the report marks hidden areas", (() => { run(db, "board", "hide", "Feedback"); const t = report(db); run(db, "board", "show", "Feedback"); return t.includes("[HIDDEN]"); })());

// ---- category remove
check("removing a category un-categorises its areas and deletes nothing",
  (() => { const before = (db.prepare("SELECT COUNT(*) AS n FROM boards").get() as { n: number }).n;
    const r = run(db, "category", "remove", "board", "The BBS");
    const after = (db.prepare("SELECT COUNT(*) AS n FROM boards").get() as { n: number }).n;
    return r.ok && r.message.includes("uncategorised") && after === before && (db.prepare("SELECT COUNT(*) AS n FROM boards WHERE category_id = 1").get() as { n: number }).n === 0 && !db.prepare("SELECT 1 FROM categories WHERE id = 1").get(); })());
check("removing a category of one kind does not touch the other's", !!db.prepare("SELECT 1 FROM categories WHERE kind = 'catalog' AND name = 'The BBS'").get());

// ---- adding areas
const nb = run(db, "board", "add", "Chat Room", "--category=Commodore", "--read=0", "--post=2");
check("a board can be added into a category with levels", nb.ok && (() => { const r = db.prepare("SELECT * FROM boards WHERE name = 'Chat Room'").get() as { category_id: number; read_level: number; post_level: number }; return r.category_id === 2 && r.read_level === 0 && r.post_level === 2; })(), JSON.stringify(nb));
const nb2 = run(db, "board", "add", "Plain Board");
check("with no options it is uncategorised, readable by all, postable from level 1", nb2.ok && (() => { const r = db.prepare("SELECT * FROM boards WHERE name = 'Plain Board'").get() as { category_id: number | null; read_level: number; post_level: number }; return r.category_id === null && r.read_level === 0 && r.post_level === 1; })());
check("a duplicate board name is refused", !run(db, "board", "add", "chat room").ok);
check("a bad category, level or name is refused",
  !run(db, "board", "add", "Another", "--category=Nope").ok && !run(db, "board", "add", "Another", "--post=10").ok && !run(db, "board", "add", "Another", "--read=x").ok && !run(db, "board", "add", "  ").ok && !run(db, "board", "add", "n".repeat(MAX_AREA_NAME + 1)).ok);
check("an over-long but allowed name works", run(db, "board", "add", "n".repeat(MAX_AREA_NAME)).ok);
const nc = run(db, "catalog", "add", "Utilities", "--category=The BBS", "--description=Handy tools", "--post=3");
check("a catalogue can be added with a description, in a catalogue category", nc.ok && (() => { const r = db.prepare("SELECT * FROM catalogs WHERE name = 'Utilities'").get() as { category_id: number; description: string; post_level: number }; return r.category_id === 4 && r.description === "Handy tools" && r.post_level === 3; })(), JSON.stringify(nc));
check("a board cannot take a description", !run(db, "board", "add", "Desc Board", "--description=x").ok);
check("a catalogue cannot use a BOARD category", !run(db, "catalog", "add", "Wrong", "--category=Commodore").ok);
check("a catalogue description over the limit is refused", !run(db, "catalog", "add", "Long", "--description=" + "d".repeat(MAX_CATALOG_DESCRIPTION + 1)).ok);

// ---- rename, levels, describe
check("rename works and refuses a clash", run(db, "board", "rename", "Plain Board", "Renamed Board").ok && names(db, "board").includes("Renamed Board") && !run(db, "board", "rename", "Renamed Board", "feedback").ok);
check("renaming to its own name in other capitals is allowed", run(db, "board", "rename", "Renamed Board", "RENAMED BOARD").ok);
check("a category can be renamed, with the same checks", run(db, "category", "rename", "board", "Commodore", "Commodore Corner").ok && !run(db, "category", "rename", "board", "ABBS Project", "commodore corner").ok);
const lv = run(db, "board", "levels", "Renamed Board", "--post=4");
check("levels changes only what is given", lv.ok && (() => { const r = db.prepare("SELECT read_level, post_level FROM boards WHERE name = 'RENAMED BOARD'").get() as { read_level: number; post_level: number }; return r.read_level === 0 && r.post_level === 4; })());
check("levels with nothing to change, or a bad number, is refused", !run(db, "board", "levels", "Renamed Board").ok && !run(db, "board", "levels", "Renamed Board", "--read=12").ok);
check("catalog describe works; board describe is refused", run(db, "catalog", "describe", "Utilities", "Even handier tools").ok && (db.prepare("SELECT description FROM catalogs WHERE name = 'Utilities'").get() as { description: string }).description === "Even handier tools" && !run(db, "board", "describe", "Feedback", "x").ok);

// ---- remove: only when empty
const rp = run(db, "board", "remove", "ABBS Release");
check("a board holding posts is NOT removed, and the message offers hide", !rp.ok && rp.reason.includes("1 post") && rp.reason.includes("hide") && !!db.prepare("SELECT 1 FROM boards WHERE name = 'ABBS Release'").get());
check("...its posts are still there", (db.prepare("SELECT COUNT(*) AS n FROM posts").get() as { n: number }).n === 1);
const rf = run(db, "catalog", "remove", "C128 Games");
check("a catalogue holding files is NOT removed", !rf.ok && rf.reason.includes("1 file") && !!db.prepare("SELECT 1 FROM catalogs WHERE name = 'C128 Games'").get() && (db.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n === 1);
check("an empty board and an empty catalogue are removed", run(db, "board", "remove", "RENAMED BOARD").ok && !names(db, "board").includes("RENAMED BOARD") && run(db, "catalog", "remove", "Utilities").ok && !names(db, "catalog").includes("Utilities"));

// ---- lookups and parsing
check("an area can be named by id or by name in any capitalisation", run(db, "board", "hide", "abbs release").ok && run(db, "board", "show", "3").ok);
check("an unknown area is refused, listing the real ones", (() => { const r = run(db, "board", "hide", "Nonexistent"); return !r.ok && r.reason.includes("Retro Gaming"); })());
check("unknown options, commands and verbs are refused",
  !run(db, "board", "hide", "1", "--wat").ok && !run(db, "frobnicate").ok && !run(db, "board", "frobnicate", "1").ok && !run(db, "category", "frobnicate", "board").ok && !run(db).ok);
check("too many arguments are refused (an unquoted name)", !run(db, "board", "rename", "Retro Gaming", "Too", "Many").ok && !run(db, "category", "add", "board", "Two", "Words").ok);
check("--dev-seed is accepted and ignored", run(db, "list", "--dev-seed").ok);
check("list changes nothing and says so", (() => { const r = run(db, "list"); return r.ok && !r.changed && r.message.includes("MESSAGE BOARDS") && r.message.includes("FILE CATALOGUES") && r.message.includes("Commodore Corner"); })());

// ---- the report
{
  const text = report(db);
  check("the report shows categories, their areas with counts, and the uncategorised ones", text.includes("Category 2: Commodore Corner") && text.includes("1 post") && text.includes('No category (listed under "Other")') && text.includes("1 file"));
}
{
  const empty = new Database(":memory:");
  empty.exec("CREATE TABLE boards (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, read_level INTEGER NOT NULL DEFAULT 0, post_level INTEGER NOT NULL DEFAULT 0); CREATE TABLE catalogs (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, description TEXT NOT NULL DEFAULT '', read_level INTEGER NOT NULL DEFAULT 0, post_level INTEGER NOT NULL DEFAULT 0); CREATE TABLE posts (id INTEGER PRIMARY KEY, board_id INTEGER); CREATE TABLE files (id INTEGER PRIMARY KEY, catalog_id INTEGER);");
  migrateAreaSchema(empty);
  check("on a brand-new empty database everything works and the report says (none)", report(empty).includes("(none)") && run(empty, "category", "add", "board", "First").ok && run(empty, "board", "add", "One", "--category=First").ok && names(empty, "board").join("|") === "One");
}

// ---- headings logic on its own
check("headingFor: nothing when no row has a category; a heading at each change otherwise",
  headingFor([{ category_name: null }, { category_name: null }], 0) === "" &&
  headingFor([{ category_name: "A" }, { category_name: "A" }, { category_name: "B" }, { category_name: null }, { category_name: null }], 0) === "A" &&
  headingFor([{ category_name: "A" }, { category_name: "A" }, { category_name: "B" }, { category_name: null }, { category_name: null }], 1) === "" &&
  headingFor([{ category_name: "A" }, { category_name: "A" }, { category_name: "B" }, { category_name: null }, { category_name: null }], 2) === "B" &&
  headingFor([{ category_name: "A" }, { category_name: "A" }, { category_name: "B" }, { category_name: null }, { category_name: null }], 3) === "Other" &&
  headingFor([{ category_name: "A" }, { category_name: "A" }, { category_name: "B" }, { category_name: null }, { category_name: null }], 4) === "");

console.log(`\n${checks} checks, ${failures} failed.`);
if (failures > 0) process.exitCode = 1; else console.log("All category checks passed.");
