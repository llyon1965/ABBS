// Sets a TEMPORARY password for a member who has forgotten theirs. SYSOP ONLY, at the server: there is
// deliberately no in-app and no web-page way to do this. See passwordReset.ts for what it does and the
// guard-rails.
//
//   node dist/passwordResetRun.js SomeHandle              (dry run: shows who it would reset, changes nothing)
//   node dist/passwordResetRun.js SomeHandle --confirm    (really reset; the temporary password is shown ONCE)
//
//   --allow-sysop   allow the target to be a sysop account (level 9 or more); refused without it
//   --dev-seed      LOCAL DEVELOPMENT database only (as with the other tools)
//
// Before you run it with --confirm, make sure the request really comes from the member (the email address they
// registered with, a phone call, in person): whoever holds the temporary password can use the account.
// The member logs in with it and changes it at once (Your status -> Change password). No restart is needed.
// If someone else may have been logged in as the member, restart the BBS to end their session.
// In production use `node dist/passwordResetRun.js`: tsx is not installed there.

import os from "os";
import { appendAreaLog, areaLogLine } from "./areaLog";
import { resetPassword } from "./passwordReset";

const USAGE = [
  "Usage: node dist/passwordResetRun.js <handle> [--confirm] [--allow-sysop] [--dev-seed]",
  "",
  "  <handle>       the member who has forgotten their password (any capitalisation)",
  "  --confirm      really do it (without it, this is a dry run that changes nothing)",
  "  --allow-sysop  allow the account to be a sysop (level 9 or more)",
  "  --dev-seed     for a LOCAL DEVELOPMENT database only",
].join("\n");

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const flags = args.filter((a) => a.startsWith("--"));
  const names = args.filter((a) => !a.startsWith("--"));
  const known = new Set(["--confirm", "--allow-sysop", "--dev-seed"]);
  const unknown = flags.filter((f) => !known.has(f));
  if (unknown.length > 0 || names.length !== 1) {
    if (unknown.length > 0) console.error(`Unknown option: ${unknown.join(" ")}\n`);
    console.error(USAGE);
    process.exit(1);
  }

  // Loaded only now, so importing passwordReset.ts (for tests) never opens the real database.
  const { getDb } = await import("./db");
  const confirm = flags.includes("--confirm");
  const result = resetPassword(getDb(), names[0], { confirm, allowSysop: flags.includes("--allow-sysop") });
  if (!result.ok) {
    console.error(result.reason);
    process.exit(1);
  }

  console.log(`${confirm ? "PASSWORD RESET" : "DRY RUN - would reset"}: ${result.handle}  (level ${result.level})`);
  console.log("");
  console.log("  To check it is really them (only you can see this):");
  console.log(`    Real name        : ${result.realName ?? "(none)"}`);
  console.log(`    Email            : ${result.email ?? "(none)"}`);
  console.log(`    Registered       : ${result.createdAt ?? "(unknown)"}`);
  console.log(`    Last login       : ${result.lastLoginAt ?? "(never)"}`);
  console.log(`    Failed logins    : ${result.failuresCleared} ${confirm ? "cleared" : "(would be cleared)"}`);
  console.log("");

  if (!confirm || result.password === null) {
    console.log("This was a DRY RUN: nothing has been changed.");
    console.log("Once you are sure it is the member, run the same command again with --confirm added.");
    return;
  }

  console.log("  TEMPORARY PASSWORD (shown once; it is not stored anywhere readable):");
  console.log("");
  console.log(`      ${result.password}`);
  console.log("");
  console.log("Give it to the member by the same route they contacted you on, and tell them to log in and change it");
  console.log("(Your status -> Change password). Then clear this screen (type: clear) so it is not left in the scrollback.");

  // The log gets the handle and what was done, never the password.
  const logError = appendAreaLog(
    areaLogLine(new Date(), `cli:${os.userInfo().username}`, `password-reset ${result.handle}`, `temporary password set; ${result.failuresCleared} failed login(s) cleared`)
  );
  if (logError) console.error(`WARNING: the reset was done but could not be written to area-admin.log: ${logError}`);
}

main().catch((err) => {
  console.error(`PASSWORD RESET FAILED: ${(err as Error).message}`);
  process.exit(1);
});
