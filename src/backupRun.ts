// Takes a backup of the database (run: npm run backup, after npm run build; in production:
//     node dist\backupRun.js [--dir=PATH] [--keep=N]
// ). See backup.ts for what it does and why it is safe. Run it from a scheduled task, nightly.
//
//   --dir=PATH   where backups go (default: data\backups). Prefer a DIFFERENT DISK.
//   --keep=N     how many backups to keep (default 14).
//
// It backs up ONLY the database. The uploaded files (data\uploads) need copying separately:
// see DEPLOY.md. On a LOCAL DEVELOPMENT database add --dev-seed (as with the other tools).

import path from "path";
import { backupDatabase, parseBackupArgs } from "./backup";

async function main(): Promise<void> {
  const args = parseBackupArgs(process.argv.slice(2), { dir: path.join(__dirname, "..", "data", "backups"), keep: 14 });
  if (!args.ok) {
    console.error(args.reason);
    console.error("Usage: node dist\\backupRun.js [--dir=PATH] [--keep=N]");
    process.exit(1);
  }

  // Loaded only now, so importing backup.ts (for tests) never opens the real database.
  const { getDb } = await import("./db");
  const result = await backupDatabase(getDb(), args.dir, args.keep);
  console.log(`Backup written: ${result.file} (${(result.bytes / 1024).toFixed(0)} KB)`);
  if (result.pruned.length > 0) console.log(`Removed ${result.pruned.length} old backup file(s); keeping the newest ${args.keep}.`);
}

main().catch((err) => {
  console.error(`BACKUP FAILED: ${(err as Error).message}`);
  process.exit(1);
});
