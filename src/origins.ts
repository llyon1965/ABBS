// WebSocket Origin checking - checklist item 6 ("WebSocket origin check")
// of the project roadmap's "Before this goes public" list.
//
// THE THREAT: browsers do not restrict which website may open a WebSocket
// to a given server. Without a check, a malicious page could run
// JavaScript that opens a WebSocket to this BBS from a visitor's browser.
// The connection would come from a real user's machine, slipping past
// every per-IP limit. Browsers attach an Origin header (the site the page
// came from) to every WebSocket handshake, so the defense is to refuse any
// Origin that isn't ours.
//
// WHAT THIS DOES NOT DO: it is not authentication. A script (curl, a
// Node program, etc.) can send any Origin it likes, so this protects
// against attacks that ride on a victim's BROWSER, not against someone
// running their own tooling. Rate limits and lockouts cover that side.
//
// Matching is EXACT on scheme + host + port (after lowercasing and
// dropping a trailing slash), so "https://x.com", "http://x.com" and
// "https://www.x.com" are three different origins. A missing Origin
// header, or the literal string "null" (file:// pages, sandboxed
// frames), is refused: the only client is a browser page, which always
// sends a real Origin.

/** Lowercases, trims, and drops trailing slashes so equivalent spellings
 *  compare equal. (A real Origin header never has a path, but the
 *  ALLOWED_ORIGINS setting is hand-typed and might.) */
export function normalizeOrigin(origin: string): string {
  return origin.trim().toLowerCase().replace(/\/+$/, "");
}

// The origins a production deployment is served from. Both the "www" and
// the bare domain are listed because a visitor can reach the site either
// way, and they are distinct origins to a browser.
const PRODUCTION_ORIGINS = ["https://www.bbssupersite.com", "https://bbssupersite.com"];

/**
 * Builds the allowed-origin list.
 *
 * - `envValue` (the ALLOWED_ORIGINS setting, comma-separated), if it has
 *   any entries, REPLACES the production defaults - explicit
 *   configuration wins.
 * - In dev mode, localhost forms on the dev port are appended so local
 *   development works. They are deliberately NOT included otherwise, so a
 *   real deployment can't accidentally accept them. The bracketed IPv6
 *   form is what a browser sends for http://[::1]:PORT/.
 */
export function buildAllowedOrigins(options: {
  devMode: boolean;
  port: number;
  envValue: string | undefined;
}): string[] {
  const fromEnv = (options.envValue ?? "")
    .split(",")
    .map(normalizeOrigin)
    .filter((o) => o.length > 0);

  const base = fromEnv.length > 0 ? fromEnv : PRODUCTION_ORIGINS;

  const dev = options.devMode
    ? [
        `http://localhost:${options.port}`,
        `http://127.0.0.1:${options.port}`,
        `http://[::1]:${options.port}`,
      ]
    : [];

  return Array.from(new Set([...base, ...dev]));
}

/** Is this handshake's Origin header on the allowed list? A missing
 *  header is refused (see the header comment). */
export function isOriginAllowed(origin: string | undefined, allowed: string[]): boolean {
  if (!origin) return false;
  return allowed.includes(normalizeOrigin(origin));
}
