// Starts the ADMIN WEB PAGE (see adminApp.ts for what it is and how it is protected).
//
//   ADMIN_ENABLE=1 node dist/adminServer.js
//
// OFF BY DEFAULT: without ADMIN_ENABLE=1 it prints why and exits, so installing the program never opens an admin
// door by accident. It listens on 127.0.0.1 ONLY (there is no setting to change that: the web server in front,
// nginx, is what the LAN talks to) and is meant to run as a second systemd service beside the BBS (DEPLOY notes:
// debian/abbs-admin.service and ADMIN.md).
//
// Settings (environment variables):
//   ADMIN_ENABLE=1            required
//   ADMIN_PORT=3200           the loopback port nginx forwards to (default 3200)
//   ADMIN_BASE_PATH=/abbsadmin  where the page is mounted (default /abbsadmin; must not be the site root)
//   ADMIN_UPLOAD_MAX_MB=100   the largest file the page will accept (default 100; 0 switches file upload off)

import fs from "fs";
import path from "path";
import { parseBasePath } from "./basePath";

async function main(): Promise<void> {
  if (process.env.ADMIN_ENABLE !== "1") {
    console.error(
      "The admin web page is switched off. To run it, set ADMIN_ENABLE=1 (see ADMIN.md). " +
        "It listens on 127.0.0.1 only and needs a SYSOP login."
    );
    process.exit(1);
  }

  const port = parseInt(process.env.ADMIN_PORT ?? "3200", 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`ADMIN_PORT "${process.env.ADMIN_PORT}" is not a port number.`);
    process.exit(1);
  }
  const uploadMb = parseInt(process.env.ADMIN_UPLOAD_MAX_MB ?? "100", 10);
  if (!Number.isInteger(uploadMb) || uploadMb < 0 || uploadMb > 2000) {
    console.error(`ADMIN_UPLOAD_MAX_MB "${process.env.ADMIN_UPLOAD_MAX_MB}" must be a whole number from 0 (off) to 2000.`);
    process.exit(1);
  }
  const basePath = parseBasePath(process.env.ADMIN_BASE_PATH ?? "/abbsadmin");
  if (!basePath.ok || basePath.value === "") {
    console.error(basePath.ok ? "ADMIN_BASE_PATH must not be the site root (use something like /abbsadmin)." : basePath.reason);
    process.exit(1);
  }

  // Loaded only now: importing the database module opens (and, on a first run, creates) the BBS database.
  const { getDb, findUserByHandle, verifyPassword, isLoginBlocked, recordLoginAttempt } = await import("./db");
  type UserRecord = NonNullable<ReturnType<typeof findUserByHandle>>;
  const { createAdminApp } = await import("./adminApp");
  const { appendAreaLog } = await import("./areaLog");

  let version = "?";
  try {
    version = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")).version ?? "?";
  } catch {
    // the version is only shown in the page footer
  }

  const app = createAdminApp(
    {
      db: getDb(),
      findUser: (handle) => findUserByHandle(handle),
      verifyPassword: (user, password) => verifyPassword(user as UserRecord, password),
      isLoginBlocked,
      recordLoginAttempt,
      writeLog: (line) => {
        const problem = appendAreaLog(line);
        if (problem) console.error(`Could not write the area log: ${problem}`);
      },
      warn: (message) => console.error(message),
      now: () => Date.now(),
      version,
    },
    {
      basePath: basePath.value,
      uploadDir: path.join(__dirname, "..", "data", "uploads"),
      // The same uploads folder the BBS and the add-file tool use; files arrive first in data/incoming.
      upload:
        uploadMb === 0
          ? undefined
          : {
              uploadDir: path.join(__dirname, "..", "data", "uploads"),
              tmpDir: path.join(__dirname, "..", "data", "incoming"),
              maxBytes: uploadMb * 1024 * 1024,
            },
    }
  );

  app.listen(port, "127.0.0.1", () => {
    console.log(`Admin page listening on 127.0.0.1:${port}${basePath.value}/ (LAN only, via nginx; SYSOP login required).`);
  });
}

main().catch((err) => {
  console.error(`ADMIN PAGE FAILED TO START: ${(err as Error).message}`);
  process.exit(1);
});
