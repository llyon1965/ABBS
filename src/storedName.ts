// The name an uploaded file is stored under on disk (hardening, found during the
// deployment review): 32 random hex characters and NOTHING ELSE.
//
// The old code kept the extension of the MEMBER'S file name (up to 10 characters), so an
// upload called "x.cgi", "x.pl" or "x.asp" was stored as "<random>.cgi" and so on. On a web
// server that treats those extensions as programs (the production Apache here has
// ExecCGI on and "AddHandler cgi-script .cgi .pl .asp"), a stored upload with such a name
// is a latent remote-code-execution risk if the upload directory is ever reachable by the
// web server instead of only by this app. With no extension there is nothing for a web
// server to act on, and a download is always sent as an opaque file (the original name
// is kept only as DATA in the database and given to the browser in Content-Disposition).

import crypto from "crypto";

export const STORED_NAME_PATTERN = /^[0-9a-f]{32}$/;

/** A fresh random stored name. It takes no arguments on purpose: nothing the member sent can influence it. */
export function makeStoredName(): string {
  return crypto.randomBytes(16).toString("hex");
}
