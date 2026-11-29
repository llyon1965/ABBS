// Word-filter scan (run: npm run wf-scan). READ-ONLY. The word filter only checks
// text typed from now on, so anything already in the database is left alone;
// this lists the existing handles, board posts, file descriptions and wrestler
// names that the filter would refuse today, so the sysop can decide what to do
// about them (the SQL to do so is printed at the end). Private messages are not
// scanned: they are deliberately not filtered.
//
// It changes nothing. Run it once after adding the filter, and again whenever
// the lists in data/wordfilter.json are edited.

import { getDb } from "./db";
import { containsBadWord } from "./wordFilter";

interface Source {
  label: string;
  table: string;
  idColumn: string;
  columns: string[];
  /** A SQL example for dealing with one hit. */
  fix: string;
}

const SOURCES: Source[] = [
  {
    label: "Handles",
    table: "users",
    idColumn: "id",
    columns: ["handle"],
    fix: "UPDATE users SET handle = 'NewHandle' WHERE id = <id>;",
  },
  {
    label: "Board posts",
    table: "posts",
    idColumn: "id",
    columns: ["subject", "body"],
    fix: "DELETE FROM posts WHERE id = <id>;",
  },
  {
    label: "File descriptions",
    table: "files",
    idColumn: "id",
    columns: ["description"],
    fix: "UPDATE files SET description = 'Renamed' WHERE id = <id>;",
  },
  {
    label: "Wrestler names",
    table: "wrestlers",
    idColumn: "user_id",
    columns: ["name"],
    fix: "UPDATE wrestlers SET name = 'New Name' WHERE user_id = <id>;",
  },
];

const MAX_SHOWN_PER_SOURCE = 50;

/** A short, single-line excerpt, so a long post does not flood the screen. */
function excerpt(text: string): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > 70 ? oneLine.slice(0, 67) + "..." : oneLine;
}

function main(): void {
  const db = getDb();
  let totalHits = 0;
  const sourcesWithHits: Source[] = [];

  for (const source of SOURCES) {
    const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(source.table);
    if (!exists) {
      console.log(`${source.label}: (no ${source.table} table yet - skipped)`);
      continue;
    }

    let rows: Array<Record<string, unknown>>;
    try {
      rows = db
        .prepare(`SELECT ${source.idColumn} AS id, ${source.columns.join(", ")} FROM ${source.table}`)
        .all() as Array<Record<string, unknown>>;
    } catch (err) {
      console.log(`${source.label}: could not be read (${(err as Error).message}) - skipped`);
      continue;
    }

    const hits: string[] = [];
    for (const row of rows) {
      for (const column of source.columns) {
        const value = row[column];
        if (typeof value === "string" && containsBadWord(value)) {
          hits.push(`  #${row.id}  ${column}: ${excerpt(value)}`);
        }
      }
    }

    console.log(`${source.label}: ${rows.length} checked, ${hits.length} would be refused`);
    for (const line of hits.slice(0, MAX_SHOWN_PER_SOURCE)) console.log(line);
    if (hits.length > MAX_SHOWN_PER_SOURCE) console.log(`  ...and ${hits.length - MAX_SHOWN_PER_SOURCE} more`);
    if (hits.length > 0) sourcesWithHits.push(source);
    totalHits += hits.length;
  }

  console.log("");
  if (totalHits === 0) {
    console.log("Nothing found: no existing text would be refused.");
    return;
  }
  console.log(`${totalHits} item${totalHits === 1 ? "" : "s"} would be refused if typed today. Nothing has been changed.`);
  console.log("Look each one over (the filter can misjudge) and, where you decide to act, stop the server and run SQL such as:");
  for (const source of sourcesWithHits) console.log(`  ${source.fix}`);
}

main();
