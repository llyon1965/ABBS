// Short-lived, single-use tokens that bridge the WebSocket terminal
// session and the plain HTTP download/upload endpoints (see server.ts).
//
// WHY THIS EXISTS: xterm.js can only show text - it can't do a binary
// file transfer itself. So "D - Downloads" hands the caller a plain link
// instead: picking a file in the terminal creates a token here, prints a
// URL containing it, and the caller's BROWSER (not the terminal) does the
// actual GET or POST. The token is what proves that link came from a
// real, already-authenticated terminal session, rather than being a URL
// anyone could guess or construct.
//
// Deliberately in-memory (like sessions.ts's chat registry), not a
// database table: these are meant to live for a few minutes and then be
// gone, and losing them on a server restart is the correct behavior, not
// a bug - a stale link should just stop working.

import crypto from "crypto";

const TOKEN_LIFETIME_MS = 5 * 60 * 1000; // 5 minutes

function randomToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export interface DownloadTokenData {
  fileId: number;
  userId: number;
  expiresAt: number;
}

export interface UploadTokenData {
  catalogId: number;
  userId: number;
  description: string;
  expiresAt: number;
}

const downloadTokens = new Map<string, DownloadTokenData>();
const uploadTokens = new Map<string, UploadTokenData>();

/** Creates a one-time download link's token. Returns the token string to
 *  embed in a URL, e.g. `${origin}${BASE_PATH}/dl/${token}`. */
export function createDownloadToken(fileId: number, userId: number): string {
  const token = randomToken();
  downloadTokens.set(token, { fileId, userId, expiresAt: Date.now() + TOKEN_LIFETIME_MS });
  return token;
}

/** Looks up and IMMEDIATELY CONSUMES a download token (single-use) -
 *  call this only when actually about to stream the file, not to "peek".
 *  Returns undefined if the token is unknown or expired. */
export function consumeDownloadToken(token: string): DownloadTokenData | undefined {
  const data = downloadTokens.get(token);
  downloadTokens.delete(token);
  if (!data || data.expiresAt < Date.now()) return undefined;
  return data;
}

/** Creates a one-time upload link's token. The catalog, uploader, and
 *  description are captured NOW (from the terminal session) so the HTML
 *  upload form the browser sees only ever has to ask for the file
 *  itself - it has no way to change what catalog or description the
 *  upload lands under. */
export function createUploadToken(
  catalogId: number,
  userId: number,
  description: string
): string {
  const token = randomToken();
  uploadTokens.set(token, { catalogId, userId, description, expiresAt: Date.now() + TOKEN_LIFETIME_MS });
  return token;
}

/** Looks up an upload token WITHOUT consuming it - used to decide
 *  whether to render the upload form at all (GET). Returns undefined if
 *  unknown or expired. */
export function peekUploadToken(token: string): UploadTokenData | undefined {
  const data = uploadTokens.get(token);
  if (!data || data.expiresAt < Date.now()) return undefined;
  return data;
}

/** Consumes an upload token (single-use) - call this after the file has
 *  actually been saved to disk, on the POST that completes the upload. */
export function consumeUploadToken(token: string): void {
  uploadTokens.delete(token);
}

/** Periodic sweep so an abandoned token (link generated, never used)
 *  doesn't sit in memory forever. Not load-bearing for correctness -
 *  every lookup above already checks expiresAt itself - just housekeeping. */
setInterval(() => {
  const now = Date.now();
  for (const [token, data] of downloadTokens) {
    if (data.expiresAt < now) downloadTokens.delete(token);
  }
  for (const [token, data] of uploadTokens) {
    if (data.expiresAt < now) uploadTokens.delete(token);
  }
}, 60 * 1000).unref(); // unref: don't keep the process alive just for this timer
