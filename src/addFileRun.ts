// Adds a file to a download catalog from the server's own disk, bypassing the members'
// 10 MB upload limit. SYSOP ONLY: there is deliberately no in-app way to do this.
// See addFile.ts for what it does, why it is safe, and why simply dropping a file into
// data\uploads would NOT work (the files are stored under random names; the real name,
// description and catalog live in the database).
//
//   node dist\addFile.js "D:\incoming\Big Game Collection.zip" --catalog="Game Disks" --description="Forty disk images"
//
//   --catalog=NAME|ID   which download catalog (required; --list-catalogs shows them)
//   --description=TEXT  the one-line description members see (required, 80 characters at most)
//   --name=NAME         the name members download it as (default: the file's own name)
//   --uploader=HANDLE   who is shown as the uploader (default: the first sysop account)
//   --move              delete the original once the file is safely added (default: copy)
//   --dry-run           check everything and report, but change nothing
//   --list-catalogs     print the catalogs and exit
//
// The file appears in the BBS at once; no restart is needed. On a LOCAL DEVELOPMENT database add
// --dev-seed (as with the other tools). In production use `node dist\addFile.js`: tsx is not installed there.

import path from "path";
import { addLocalFile, parseAddFileArgs } from "./addFile";

const USAGE = [
  'Usage: node dist\\addFile.js "<path to file>" --catalog=<name or id> --description="<text>"',
  "         [--name=<name>] [--uploader=<handle>] [--move] [--dry-run]",
  "       node dist\\addFile.js --list-catalogs",
].join("\n");

const megabytes = (bytes: number): string => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

async function main(): Promise<void> {
  const args = parseAddFileArgs(process.argv.slice(2));
  if (!args.ok) {
    console.error(args.reason);
    console.error(USAGE);
    process.exit(1);
  }

  // Loaded only now, so importing addFile.ts (for tests) never opens the real database.
  const { getDb } = await import("./db");
  const db = getDb();

  if (args.listCatalogs) {
    const catalogs = db.prepare("SELECT id, name, read_level, post_level FROM catalogs ORDER BY id").all() as Array<{
      id: number;
      name: string;
      read_level: number;
      post_level: number;
    }>;
    if (catalogs.length === 0) console.log("There are no catalogs.");
    for (const c of catalogs) console.log(`${String(c.id).padStart(3)}  ${c.name}   (read level ${c.read_level}, upload level ${c.post_level})`);
    return;
  }

  const uploadDir = path.join(__dirname, "..", "data", "uploads");
  const result = addLocalFile(db, uploadDir, args.options);
  if (!result.ok) {
    console.error(result.reason);
    process.exit(1);
  }

  if (result.dryRun) {
    console.log("DRY RUN - nothing has been changed. It WOULD add:");
  } else {
    console.log(`Added file #${result.id}.`);
  }
  console.log(`  Name members see : ${result.originalName}`);
  console.log(`  Size             : ${megabytes(result.sizeBytes)} (${result.sizeBytes} bytes)`);
  console.log(`  Catalog          : ${result.catalogName}`);
  console.log(`  Shown as from    : ${result.uploaderHandle}`);
  if (!result.dryRun) {
    console.log(`  Stored as        : data\\uploads\\${result.storedName}`);
    console.log(result.moved ? "  The original was deleted (--move)." : "  The original was left where it was (copied, not moved).");
    console.log("It is available in the BBS now; no restart is needed.");
  } else {
    console.log("Run the same command without --dry-run to do it.");
  }
  if (result.warning) console.error(`WARNING: ${result.warning}`);
}

main().catch((err) => {
  console.error(`ADD FILE FAILED: ${(err as Error).message}`);
  process.exit(1);
});
