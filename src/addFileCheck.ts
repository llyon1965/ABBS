// Self-check of the add-a-local-file tool (run: npm run af-check). It runs the REAL code against
// real files in a temporary folder and a real SQLite database with the real `files` schema:
// a file bigger than the members' 10 MB limit, the safety of every failure path (the original
// must never be lost, and a half-added file must never be left behind), name and description
// checks, the catalog and uploader lookups, and the strict command-line parsing.

import Database from "better-sqlite3";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { addLocalFile, AddFileOptions, parseAddFileArgs, MAX_NAME_LENGTH } from "./addFile";
import { LIMITS } from "./limits";
import { STORED_NAME_PATTERN } from "./storedName";

let checks = 0, failures = 0;
function check(n: string, ok: boolean, d = ""): void { checks++; if (!ok) { failures++; console.log(`FAIL  ${n}${d ? "  (" + d + ")" : ""}`); } }
const tmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), "abbs-af-"));
const sha = (f: string): string => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const PLENTY = (): number => 1e15;

function newDb(): Database.Database {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, handle TEXT UNIQUE NOT NULL COLLATE NOCASE, security_level INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE catalogs (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, description TEXT NOT NULL DEFAULT '', read_level INTEGER NOT NULL DEFAULT 0, post_level INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE files (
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
  `);
  db.prepare("INSERT INTO users (handle, security_level) VALUES ('SYSOP', 9)").run();
  db.prepare("INSERT INTO users (handle, security_level) VALUES ('TESTER', 1)").run();
  db.prepare("INSERT INTO catalogs (name) VALUES ('General Files')").run();
  db.prepare("INSERT INTO catalogs (name) VALUES ('Game Disks')").run();
  return db;
}
const rows = (db: Database.Database): number => (db.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n;
const base = (source: string, over: Partial<AddFileOptions> = {}): AddFileOptions => ({ source, catalog: "1", description: "A test file", move: false, dryRun: false, ...over });

(async () => {
  const work = tmp();
  const uploads = path.join(work, "data", "uploads");
  const src = path.join(work, "source");
  fs.mkdirSync(src, { recursive: true });

  // ---- a file BIGGER than the members' upload limit
  const bigSize = LIMITS.FILE_UPLOAD_MAX_BYTES + 2 * 1024 * 1024;            // 12 MB
  const big = path.join(src, "Big Game Collection.zip");
  fs.writeFileSync(big, crypto.randomBytes(bigSize));
  check("(sanity) the test file really is larger than the members' limit", fs.statSync(big).size > LIMITS.FILE_UPLOAD_MAX_BYTES);
  const db = newDb();

  const dry = addLocalFile(db, uploads, base(big, { dryRun: true }), PLENTY);
  check("a dry run succeeds and reports what it would do", dry.ok && dry.dryRun && dry.id === null && dry.sizeBytes === bigSize && dry.catalogName === "General Files" && dry.uploaderHandle === "SYSOP");
  check("...and changes NOTHING (no row, no uploads folder, no file)", rows(db) === 0 && !fs.existsSync(uploads));

  const r = addLocalFile(db, uploads, base(big, { description: "  Big   collection of disks \u0007 " }), PLENTY);
  check("a file over the member limit is added", r.ok && !r.dryRun && r.sizeBytes === bigSize);
  if (!r.ok || r.storedName === null) throw new Error("add failed: " + JSON.stringify(r));
  const row = db.prepare("SELECT * FROM files WHERE id = ?").get(r.id) as Record<string, unknown>;
  check("the row has the real name, size, catalog, uploader and a tidied description",
    row.original_filename === "Big Game Collection.zip" && row.size_bytes === bigSize && row.catalog_id === 1 && row.uploader_id === 1 && row.description === "Big collection of disks", JSON.stringify(row));
  check("it is stored under a random 32-hex name with NO extension (like every upload)", STORED_NAME_PATTERN.test(r.storedName) && row.stored_filename === r.storedName && !r.storedName.includes("."));
  const stored = path.join(uploads, r.storedName);
  check("the stored file is byte-for-byte the original", fs.existsSync(stored) && fs.statSync(stored).size === bigSize && sha(stored) === sha(big));
  check("the original is untouched (a plain add COPIES), and no .partial is left", fs.existsSync(big) && fs.readdirSync(uploads).every((f) => !f.endsWith(".partial")) && fs.readdirSync(uploads).length === 1);
  check("download_count starts at 0 and the timestamp is set", row.download_count === 0 && typeof row.uploaded_at === "string" && String(row.uploaded_at).length >= 10);
  const big64 = 5 * 1024 ** 3;
  db.prepare("UPDATE files SET size_bytes = ? WHERE id = ?").run(big64, r.id);
  check("(sanity) the size column holds multi-gigabyte values", (db.prepare("SELECT size_bytes FROM files WHERE id = ?").get(r.id) as { size_bytes: number }).size_bytes === big64);

  // ---- catalogs and uploaders
  const small = path.join(src, "readme.txt"); fs.writeFileSync(small, "hello");
  const byName = addLocalFile(db, uploads, base(small, { catalog: "game disks" }), PLENTY);
  check("a catalog can be named, in any capitalisation", byName.ok && byName.catalogName === "Game Disks");
  const byId = addLocalFile(db, uploads, base(small, { catalog: "2" }), PLENTY);
  check("...or given by id", byId.ok && byId.catalogName === "Game Disks");
  const noCat = addLocalFile(db, uploads, base(small, { catalog: "Nonsense" }), PLENTY);
  check("an unknown catalog is refused, listing the real ones", !noCat.ok && noCat.reason.includes("1 = General Files") && noCat.reason.includes("2 = Game Disks"));
  check("...so is an unknown catalog id", !addLocalFile(db, uploads, base(small, { catalog: "99" }), PLENTY).ok);
  const asTester = addLocalFile(db, uploads, base(small, { uploader: "tester" }), PLENTY);
  check("an uploader can be named (any capitalisation)", asTester.ok && asTester.uploaderHandle === "TESTER");
  const noUser = addLocalFile(db, uploads, base(small, { uploader: "NOBODY" }), PLENTY);
  check("an unknown uploader is refused", !noUser.ok && noUser.reason.includes("NOBODY"));
  const dbNoSysop = newDb(); dbNoSysop.prepare("UPDATE users SET security_level = 1").run();
  check("with no sysop account and no --uploader it refuses rather than guessing", !addLocalFile(dbNoSysop, uploads, base(small), PLENTY).ok);

  // ---- names and descriptions
  const named = addLocalFile(db, uploads, base(small, { name: "Renamed File.txt" }), PLENTY);
  check("--name sets the name members see", named.ok && named.originalName === "Renamed File.txt");
  check("a name with a slash or backslash is refused", !addLocalFile(db, uploads, base(small, { name: "a/b.txt" }), PLENTY).ok && !addLocalFile(db, uploads, base(small, { name: "a\\b.txt" }), PLENTY).ok);
  check("an empty, '.' or '..' name is refused", [" ", ".", ".."].every((n) => !addLocalFile(db, uploads, base(small, { name: n }), PLENTY).ok));
  check("a name over the length limit is refused", !addLocalFile(db, uploads, base(small, { name: "x".repeat(MAX_NAME_LENGTH + 1) }), PLENTY).ok && addLocalFile(db, uploads, base(small, { name: "x".repeat(MAX_NAME_LENGTH) }), PLENTY).ok);
  const ctl = addLocalFile(db, uploads, base(small, { name: "nice\u001b[2Jname.txt" }), PLENTY);
  check("control characters in a name are removed, never stored", ctl.ok && !/[\u0000-\u001f]/.test(ctl.originalName));
  check("a missing, over-long or blank description is refused", !addLocalFile(db, uploads, base(small, { description: "   " }), PLENTY).ok && !addLocalFile(db, uploads, base(small, { description: "d".repeat(LIMITS.LINE_FILE_DESCRIPTION + 1) }), PLENTY).ok && addLocalFile(db, uploads, base(small, { description: "d".repeat(LIMITS.LINE_FILE_DESCRIPTION) }), PLENTY).ok);

  // ---- the source file
  const sdb = newDb();
  check("a missing file is refused", !addLocalFile(sdb, uploads, base(path.join(src, "no-such-file.zip")), PLENTY).ok);
  check("a folder is refused", !addLocalFile(sdb, uploads, base(src), PLENTY).ok);
  const empty = path.join(src, "empty.bin"); fs.writeFileSync(empty, "");
  check("an empty file is refused", !addLocalFile(sdb, uploads, base(empty), PLENTY).ok);
  const inside = addLocalFile(sdb, uploads, base(path.join(uploads, fs.readdirSync(uploads)[0])), PLENTY);
  check("a file already inside the uploads folder is refused (copying it onto itself)", !inside.ok && inside.reason.includes("already inside"));
  check("none of those refusals added anything", rows(sdb) === 0);

  // ---- the disk
  const before = fs.readdirSync(uploads).length;
  const tight = addLocalFile(db, uploads, base(big), () => 1024);
  check("not enough disk space is refused, and nothing is left behind", !tight.ok && tight.reason.includes("free disk space") && fs.readdirSync(uploads).length === before);
  check("the 64 MB safety margin counts (a file that only just fits is refused)", !addLocalFile(db, uploads, base(small), () => 5 + 64 * 1024 * 1024 - 1).ok && addLocalFile(db, uploads, base(small), () => 5 + 64 * 1024 * 1024).ok);

  // ---- --move, and the failure that must NEVER lose the original
  const mv = path.join(src, "move-me.bin"); fs.writeFileSync(mv, crypto.randomBytes(300000));
  const mvHash = sha(mv);
  const moved = addLocalFile(db, uploads, base(mv, { move: true }), PLENTY);
  check("--move adds the file and then deletes the original", moved.ok && moved.moved && !fs.existsSync(mv) && moved.storedName !== null && sha(path.join(uploads, moved.storedName)) === mvHash);

  const keep = path.join(src, "precious.bin"); fs.writeFileSync(keep, crypto.randomBytes(100000));
  const keepHash = sha(keep);
  const fdb = newDb();
  fdb.exec("CREATE TRIGGER refuse BEFORE INSERT ON files BEGIN SELECT RAISE(ABORT, 'simulated database failure'); END;");
  const filesBefore = fs.readdirSync(uploads).length;
  const failed = addLocalFile(fdb, uploads, base(keep, { move: true }), PLENTY);
  check("if the DATABASE refuses the row, the add fails and says so", !failed.ok && failed.reason.includes("simulated database failure") && failed.reason.includes("nothing was added"));
  check("...the copy is removed again (no orphan file in the uploads folder)", fs.readdirSync(uploads).length === filesBefore && rows(fdb) === 0);
  check("...and even with --move the ORIGINAL IS STILL THERE, intact", fs.existsSync(keep) && sha(keep) === keepHash);

  // an uploads folder that cannot be created
  const roDir = path.join(work, "no-such-drive", "x"); // cannot be created: a FILE sits where a folder is needed
  fs.writeFileSync(path.join(work, "no-such-drive"), "i am a file, not a folder");
  const bad = addLocalFile(newDb(), roDir, base(small), PLENTY);
  check("an uploads folder that cannot be created fails cleanly, adding nothing", !bad.ok);

  // ---- every stored name is unique
  const names = new Set<string>();
  const udb = newDb();
  for (let i = 0; i < 40; i++) { const x = addLocalFile(udb, uploads, base(small), PLENTY); if (x.ok && x.storedName) names.add(x.storedName); }
  check("forty adds give forty different stored names and rows", names.size === 40 && rows(udb) === 40);

  // ---- the command line
  const p = (a: string[]) => parseAddFileArgs(a);
  const good = p(["C:\\big files\\a.zip", "--catalog=Game Disks", "--description=A zip of disks", "--move", "--uploader=SYSOP", "--name=Nice.zip", "--dry-run", "--dev-seed"]);
  check("a full command line is read", good.ok && !good.listCatalogs && good.options.source === "C:\\big files\\a.zip" && good.options.catalog === "Game Disks" && good.options.description === "A zip of disks" && good.options.move && good.options.dryRun && good.options.uploader === "SYSOP" && good.options.name === "Nice.zip");
  const minimal = p(["f.zip", "--catalog=1", "--description=x"]);
  check("the minimum is a file, --catalog and --description (move and dry-run default to off)", minimal.ok && !minimal.listCatalogs && !minimal.options.move && !minimal.options.dryRun && minimal.options.uploader === undefined);
  check("--list-catalogs needs nothing else", (() => { const l = p(["--list-catalogs"]); return l.ok && l.listCatalogs; })());
  check("a missing file, catalog or description is an error", !p(["--catalog=1", "--description=x"]).ok && !p(["f.zip", "--description=x"]).ok && !p(["f.zip", "--catalog=1"]).ok);
  check("an empty value is an error, not a blank", !p(["f.zip", "--catalog=", "--description=x"]).ok && !p(["f.zip", "--catalog=1", "--description=  "]).ok);
  check("an unknown option, or two files, is an error", !p(["f.zip", "--catalog=1", "--description=x", "--wat"]).ok && !p(["a.zip", "b.zip", "--catalog=1", "--description=x"]).ok);

  console.log(`\n${checks} checks, ${failures} failed.`);
  if (failures > 0) process.exitCode = 1; else console.log("All add-file checks passed.");
})();
