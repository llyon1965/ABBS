// Erases one member's personal data (run: npm run account-erase -- <handle> ...).
// SYSOP ONLY - there is deliberately no in-app way to do this. See
// dataRetention.eraseAccount for exactly what is deleted, anonymised, released and
// left; the logic is tested by `npm run rt-check`.
//
// SAFE BY DEFAULT: without --confirm this is a DRY RUN. It does every step inside a
// transaction, reports what WOULD change, then undoes it all.
//
//   npm run account-erase -- SomeHandle                  (dry run: shows what would happen)
//   npm run account-erase -- SomeHandle --confirm        (really erase)
//   npm run account-erase -- SomeHandle --confirm --delete-posts   (also delete their board posts)
//
// On a LOCAL DEVELOPMENT database (the SYSOP still has the development password, as
// with `npm run dev`) add --dev-seed to every command above, otherwise db.ts refuses
// to open the database - that safety check is deliberate and protects a public server.
//
// Stop the server first if you can. The database allows both to run at once, but a
// member who is LOGGED IN at the moment keeps their session until they disconnect.

import { eraseAccount } from "./dataRetention";
import { getDb } from "./db";

const USAGE = [
  "Usage: npm run account-erase -- <handle> [--confirm] [--delete-posts] [--dev-seed]",
  "",
  "  <handle>        the member to erase (any capitalisation)",
  "  --confirm       really do it (without it, this is a dry run that changes nothing)",
  "  --delete-posts  also delete the member's board posts (by default they stay,",
  "                  under the anonymous name 'deleted_<id>')",
  "  --dev-seed      for a LOCAL DEVELOPMENT database only: allow it to open a database whose",
  "                  SYSOP still has the well-known development password (the same flag",
  "                  'npm run dev' passes). Never use it against a public server's data.",
].join("\n");

function main(): void {
  const args = process.argv.slice(2);
  const flags = args.filter((a) => a.startsWith("--"));
  const names = args.filter((a) => !a.startsWith("--"));

  const known = new Set(["--confirm", "--delete-posts", "--dev-seed"]);
  const unknown = flags.filter((f) => !known.has(f));
  if (unknown.length > 0 || names.length !== 1) {
    if (unknown.length > 0) console.error(`Unknown option: ${unknown.join(" ")}\n`);
    console.error(USAGE);
    process.exit(1);
  }

  const confirm = flags.includes("--confirm");
  const result = eraseAccount(getDb(), names[0], { deletePosts: flags.includes("--delete-posts"), dryRun: !confirm });

  if (!result.ok) {
    console.error(result.reason);
    process.exit(1);
  }

  console.log(`${confirm ? "ERASED" : "DRY RUN - would erase"}: ${result.oldHandle}  ->  ${result.newHandle}`);
  console.log("");
  for (const step of result.steps) console.log(`  ${String(step.count).padStart(5)}  ${step.what}`);
  console.log("");

  if (!confirm) {
    console.log("This was a DRY RUN: nothing has been changed.");
    console.log("To do it for real, run the same command again with --confirm added.");
    return;
  }
  console.log("Done. If this member was logged in when you ran this, they keep their session until they");
  console.log("disconnect (restart the server to end it at once). Uploaded files, if any, now show the");
  console.log(`anonymous name; remove them by hand if wanted (UPDATE/DELETE on the files table, and the file`);
  console.log("in data/uploads/).");
}

main();
