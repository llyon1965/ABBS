// Self-check of the backup tool (run: npm run bk-check). It runs the REAL backup code against
// real SQLite databases in a temporary folder: a backup taken WHILE the database is being
// written to (the case a plain file copy gets wrong), the safety of pruning (it must never
// touch anything that is not a backup, and a nonsense limit must delete nothing), the failure
// paths, and the strict command-line parsing. It exits non-zero if anything is wrong.

import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import { backupDatabase, backupName, BACKUP_PATTERN, parseBackupArgs, prune, verifyBackup } from "./backup";
let checks = 0, failures = 0;
function check(n: string, ok: boolean, d = ""): void { checks++; if (!ok) { failures++; console.log(`FAIL  ${n}${d ? "  (" + d + ")" : ""}`); } }
const tmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), "abbs-bk-"));
const count = (db: Database.Database): number => (db.prepare("SELECT COUNT(*) AS n FROM t").get() as { n: number }).n;

(async () => {
  // ---- names
  const n1 = backupName(new Date(Date.UTC(2026, 9, 2, 3, 4, 5)));
  check("the name is abbs-YYYYMMDD-HHMMSS.sqlite in UTC", n1 === "abbs-20261002-030405.sqlite" && BACKUP_PATTERN.test(n1), n1);
  check("names sort chronologically", backupName(new Date(Date.UTC(2026, 0, 5))) < backupName(new Date(Date.UTC(2026, 10, 1))) && backupName(new Date(Date.UTC(2026, 9, 2, 9))) < backupName(new Date(Date.UTC(2026, 9, 2, 10))));
  check("the pattern accepts nothing else", !["notes.txt", "abbs-latest.sqlite", "abbs-20261002-030405.sqlite.bak", "x-abbs-20261002-030405.sqlite", "abbs-2026102-030405.sqlite", "ABBS-20261002-030405.sqlite"].some((n) => BACKUP_PATTERN.test(n)));

  // ---- a backup taken WHILE the database is being written to
  const work = tmp();
  const dbFile = path.join(work, "live.sqlite");
  const db = new Database(dbFile);
  db.pragma("journal_mode = WAL");
  db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT NOT NULL)");
  const ins = db.prepare("INSERT INTO t (v) VALUES (?)");
  db.transaction(() => { for (let i = 0; i < 3000; i++) ins.run("row " + i); })();
  check("(sanity) the live database is in WAL mode", (db.pragma("journal_mode", { simple: true }) as string) === "wal");

  const dir = path.join(work, "nested", "backups");           // does not exist yet
  const when = new Date(Date.UTC(2026, 9, 2, 3, 4, 5));
  const running = backupDatabase(db, dir, 14, when);
  for (let i = 0; i < 600; i++) { ins.run("during " + i); if (i % 40 === 0) await new Promise((r) => setImmediate(r)); }
  const result = await running;

  check("the backup folder is created if missing (even nested)", fs.existsSync(dir));
  check("the backup has its final name, and no .partial is left behind", path.basename(result.file) === "abbs-20261002-030405.sqlite" && fs.readdirSync(dir).every((f) => !f.endsWith(".partial")), fs.readdirSync(dir).join());
  check("it is a real file with content", result.bytes > 1000 && fs.statSync(result.file).size === result.bytes);
  check("the backup is ONE plain file: nothing else is left in the folder (no -wal or -shm side files), and it is not in WAL mode",
    fs.readdirSync(dir).join() === "abbs-20261002-030405.sqlite" && (() => { const j = new Database(result.file, { readonly: true }); const m = j.pragma("journal_mode", { simple: true }); j.close(); return m === "delete"; })(), fs.readdirSync(dir).join());
  let sound = true; try { verifyBackup(result.file); } catch { sound = false; }
  check("it passes SQLite's own integrity check", sound);

  const copy = new Database(result.file, { readonly: true });
  const n = count(copy);
  const ids = (copy.prepare("SELECT id FROM t ORDER BY id").all() as Array<{ id: number }>).map((r) => r.id);
  const contiguous = ids.every((id, i) => id === i + 1);
  copy.close();
  check("it holds at least everything committed before the backup began", n >= 3000, String(n));
  check("...and is a CONSISTENT snapshot: ids 1..N with no gaps or duplicates, even though writes happened during it", contiguous && n <= 3600, `${n} rows, contiguous=${contiguous}`);
  check("the live database kept every write made during the backup", count(db) === 3600, String(count(db)));

  // a restore really works: copy it back and read it
  const restored = path.join(work, "restored.sqlite");
  fs.copyFileSync(result.file, restored);
  const r = new Database(restored); const restoredCount = count(r); r.close();
  check("a restored copy opens and holds the data", restoredCount === n);

  // ---- never overwrites
  const before = fs.readFileSync(result.file);
  let collided = false; try { await backupDatabase(db, dir, 14, when); } catch (e) { collided = /already exists/.test(String(e)); }
  check("a second backup in the same second is refused and the first is untouched", collided && fs.readFileSync(result.file).equals(before));

  // ---- pruning
  const pdir = tmp();
  for (let d = 1; d <= 20; d++) fs.writeFileSync(path.join(pdir, backupName(new Date(Date.UTC(2026, 8, d, 12)))), "x");
  fs.writeFileSync(path.join(pdir, "notes.txt"), "keep me");
  fs.writeFileSync(path.join(pdir, "abbs-latest.sqlite"), "keep me too");
  fs.writeFileSync(path.join(pdir, "abbs-20260901-120000.sqlite.bak"), "and me");
  fs.mkdirSync(path.join(pdir, "uploads")); fs.writeFileSync(path.join(pdir, "uploads", "f"), "an uploads copy");
  const stale = path.join(pdir, "abbs-20260801-000000.sqlite.partial"); fs.writeFileSync(stale, "old failed run"); const old = new Date(Date.now() - 3 * 3600 * 1000); fs.utimesSync(stale, old, old);
  const fresh = path.join(pdir, "abbs-20261001-000000.sqlite.partial"); fs.writeFileSync(fresh, "someone is writing this right now");
  const deleted = prune(pdir, 5);
  const left = fs.readdirSync(pdir).filter((f) => BACKUP_PATTERN.test(f)).sort();
  check("pruning keeps exactly the newest 5", left.length === 5 && left[0] === backupName(new Date(Date.UTC(2026, 8, 16, 12))) && left[4] === backupName(new Date(Date.UTC(2026, 8, 20, 12))), left.join());
  check("...deleted the 15 older ones (and the stale partial)", deleted.length === 16 && deleted.includes(path.basename(stale)));
  check("...and touched NOTHING that does not match the backup pattern (notes, odd names, folders)", ["notes.txt", "abbs-latest.sqlite", "abbs-20260901-120000.sqlite.bak"].every((f) => fs.existsSync(path.join(pdir, f))) && fs.existsSync(path.join(pdir, "uploads", "f")));
  check("...a fresh .partial (a backup in progress) is left alone", fs.existsSync(fresh));
  for (const keep of [NaN, Infinity, -Infinity]) { const d3 = tmp(); for (let d = 1; d <= 3; d++) fs.writeFileSync(path.join(d3, backupName(new Date(Date.UTC(2026, 8, d)))), "x"); const gone = prune(d3, keep); check(`keep=${keep} deletes NOTHING (a nonsense limit must never destroy backups)`, gone.length === 0 && fs.readdirSync(d3).length === 3); }
  for (const keep of [0, -3, 0.4]) { const d2 = tmp(); for (let d = 1; d <= 3; d++) fs.writeFileSync(path.join(d2, backupName(new Date(Date.UTC(2026, 8, d)))), "x"); prune(d2, keep); check(`keep=${keep} still keeps the newest backup (never zero)`, fs.readdirSync(d2).filter((f) => BACKUP_PATTERN.test(f)).length >= 1); }

  // ---- leftovers from older runs: stale side files go, by exact name pattern only
  const sdir = tmp();
  const agePast = new Date(Date.now() - 3 * 3600 * 1000);
  const stalePart = ["abbs-20260801-000000.sqlite.partial", "abbs-20260801-000000.sqlite.partial-wal", "abbs-20260801-000000.sqlite.partial-shm"];
  for (const f of stalePart) { fs.writeFileSync(path.join(sdir, f), "old"); fs.utimesSync(path.join(sdir, f), agePast, agePast); }
  fs.writeFileSync(path.join(sdir, "abbs-20261001-000000.sqlite.partial-wal"), "in use right now");
  const odd = ["abbs-latest.sqlite.partial-wal", "abbs-20260801-000000.sqlite.partial-journal", "abbs-20260801-000000.sqlite-wal", "notes.partial-wal"];
  for (const f of odd) { fs.writeFileSync(path.join(sdir, f), "not mine"); fs.utimesSync(path.join(sdir, f), agePast, agePast); }
  const sgone = prune(sdir, 14);
  check("stale .partial, .partial-wal and .partial-shm files are removed", stalePart.every((f) => !fs.existsSync(path.join(sdir, f))) && sgone.length === 3, sgone.join());
  check("...a fresh side file (a backup in progress) and anything with another name are left alone", fs.existsSync(path.join(sdir, "abbs-20261001-000000.sqlite.partial-wal")) && odd.every((f) => fs.existsSync(path.join(sdir, f))));

  // ---- failure paths
  const fdir = tmp();
  const dead = new Database(path.join(work, "dead.sqlite")); dead.close();
  let failedCleanly = false; try { await backupDatabase(dead, fdir, 14, new Date()); } catch { failedCleanly = true; }
  check("backing up a closed database fails, and leaves no file behind (neither a partial nor a fake backup)", failedCleanly && fs.readdirSync(fdir).length === 0, fs.readdirSync(fdir).join());
  const junk = path.join(work, "junk.sqlite"); fs.writeFileSync(junk, "this is not a database at all, just some text".repeat(50));
  let rejected = false; try { verifyBackup(junk); } catch { rejected = true; }
  check("verifyBackup rejects a file that is not a database", rejected);
  let missing = false; try { verifyBackup(path.join(work, "does-not-exist.sqlite")); } catch { missing = true; }
  check("...and a file that does not exist", missing);
  const keepdir = tmp(); for (let d = 1; d <= 3; d++) fs.writeFileSync(path.join(keepdir, backupName(new Date(Date.UTC(2026, 7, d)))), "x");
  const live2 = new Database(path.join(work, "live2.sqlite")); live2.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
  const res = await backupDatabase(live2, keepdir, 2, new Date(Date.UTC(2026, 9, 1)));
  check("taking a backup prunes in the same run, newest first (the new one is kept)", fs.existsSync(res.file) && fs.readdirSync(keepdir).filter((f) => BACKUP_PATTERN.test(f)).length === 2 && res.pruned.length === 2);

  // ---- the command line
  const D = { dir: "DEFAULT", keep: 14 };
  const parsed = (a: string[]) => { const r = parseBackupArgs(a, D); return r.ok ? `${r.dir}|${r.keep}` : "ERROR"; };
  check("no options: the defaults", parsed([]) === "DEFAULT|14");
  check("--dir and --keep are read", parsed(["--dir=E:\\backups", "--keep=30"]) === "E:\\backups|30" && parsed(["--keep=1"]) === "DEFAULT|1" && parsed(["--keep=9999"]) === "DEFAULT|9999");
  check("--dev-seed is accepted and ignored", parsed(["--dev-seed"]) === "DEFAULT|14" && parsed(["--dev-seed", "--keep=5"]) === "DEFAULT|5");
  check("a --keep that is not a clear positive whole number is an ERROR, never a guess", ["abc", "0", "-1", "1.5", "", "10000", "1e3", " ", "NaN", "Infinity", "\u0663"].every((v) => parsed([`--keep=${v}`]) === "ERROR"));
  check("an empty --dir, or an unknown option, is an error", parsed(["--dir="]) === "ERROR" && parsed(["--dir=  "]) === "ERROR" && parsed(["--wat"]) === "ERROR" && parsed(["keep=5"]) === "ERROR" && parsed(["--keep"]) === "ERROR");

  db.close(); live2.close();
  console.log(`\n${checks} checks, ${failures} failed.`);
  if (failures > 0) process.exitCode = 1; else console.log("All backup checks passed.");
})();
