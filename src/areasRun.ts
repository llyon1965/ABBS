// Manages the message boards, the file catalogues and the CATEGORIES they are grouped under.
// SYSOP ONLY: there is deliberately no in-app way to do this. See areas.ts for what each command does.
//
//   node dist/areasRun.js list
//   node dist/areasRun.js category add board "The BBS"
//   node dist/areasRun.js board move 1 "The BBS"
//   node dist/areasRun.js board add "Chat Room" --category="The BBS" --post=1
//   node dist/areasRun.js board hide 7
//
// Changes take effect at once: the BBS reads the lists from the database each time a caller opens them,
// so no restart is needed. Every change is also written, one line each, to data/area-admin.log.
// On a LOCAL DEVELOPMENT database add --dev-seed (as with the other tools).

import fs from "fs";
import path from "path";
import { AREA_USAGE, runAreaCommand } from "./areas";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0] === "--help" || args[0] === "help") {
    console.log(AREA_USAGE);
    return;
  }

  // Loaded only now, so importing areas.ts (for the self-check) never opens the real database.
  const { getDb } = await import("./db");
  const result = runAreaCommand(getDb(), args);
  if (!result.ok) {
    console.error(result.reason);
    process.exit(1);
  }
  console.log(result.message);

  if (result.changed) {
    const quoted = args.filter((a) => a !== "--dev-seed").map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ");
    const line = `${new Date().toISOString()}  ${quoted}  ->  ${result.message}\n`;
    try {
      fs.appendFileSync(path.join(__dirname, "..", "data", "area-admin.log"), line);
    } catch (err) {
      console.error(`(The change was made, but the log line could not be written: ${(err as Error).message})`);
    }
    console.log("The BBS shows this to callers now; no restart is needed.");
  }
}

main().catch((err) => {
  console.error(`AREA TOOL FAILED: ${(err as Error).message}`);
  process.exit(1);
});
