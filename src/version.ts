// Version and credit information for "V - Version".
//
// The version number lives in exactly ONE place: package.json. It's read
// once at startup rather than duplicated here, so bumping "version" in
// package.json (and nothing else) updates what "V" shows. (Read via fs
// rather than `import pkg from "../package.json"` because tsconfig's
// rootDir is "src" - importing a file outside it would break `npm run
// build`. __dirname is `src/` under tsx and `dist/` after a build; in
// both cases package.json is one level up.)
//
// Versioning scheme: semantic versioning (MAJOR.MINOR.PATCH). 1.0.0 is
// this first complete port. Rough guide going forward: PATCH for bug
// fixes, MINOR for new features (e.g. when the file library or games
// arrive), MAJOR only for changes that break existing data/behavior.
//
// The credit wording is kept as plain text in credits.ts so it can be corrected in one
// place, and checked by `npm run hd-check`. The 2007 public-domain release it reports
// is documented, with its source and its limits, in PROVENANCE.md (the original post by
// Andrew Wiskow, 1 May 2007). It is Wiskow's account of Nick Smith's permission, not a
// statement by Smith himself - and the original source says the OPPOSITE in 1988 - so
// read PROVENANCE.md before relying on it.

import fs from "fs";
import path from "path";

function readAppVersion(): string {
  try {
    const raw = fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8");
    const pkg = JSON.parse(raw) as { version?: unknown };
    return typeof pkg.version === "string" ? pkg.version : "unknown";
  } catch {
    // package.json missing/unreadable (e.g. a deployment that didn't ship
    // it) - don't crash the whole app over a display string.
    return "unknown";
  }
}

export const APP_VERSION = readAppVersion();

// The original program this is a port of. The names live in credits.ts and are
// re-exported here so anything that imports them from this file keeps working.
// "v12.5B" comes from the original's own version string (AA_BBS_128 line 376:
// "The AA BBS 128 V12.5B").
import { getCreditsText } from "./credits";
export {
  ORIGINAL_NAME,
  ORIGINAL_VERSION,
  ORIGINAL_AUTHOR,
  ORIGINAL_YEARS,
  ORIGINAL_RELEASE_NOTE,
} from "./credits";

export const PORT_AUTHOR = "Lance Lyon";
export const PORT_YEAR = "2026";
export const PORT_DESCRIPTION = "Browser port (Node.js / TypeScript)";

/** The full text shown by "V": the version, who made this port, then the credits
 *  (credits.ts). Returned as one string with terminal (CRLF) line endings so the
 *  caller can send() it directly. */
export function getVersionScreen(): string {
  return (
    `\r\n=== VERSION AND CREDITS ===\r\n` +
    `\r\n` + 
    `  All American BBS - Browser Port\r\n` +
    `  Version ${APP_VERSION}\r\n` +
    `\r\n` +
    `  ${PORT_DESCRIPTION}, ${PORT_YEAR}\r\n` +
    `  by ${PORT_AUTHOR}\r\n` +
    `\r\n` +
    getCreditsText()
  );
}
