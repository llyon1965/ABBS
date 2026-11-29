// The path of an incoming HTTP request, parsed safely (hardening, found during the
// deployment review).
//
// server.ts used to find the path with  new URL(request.url, `http://${request.headers.host}`)
// - which BUILDS A URL FROM THE REQUEST'S Host HEADER. That header is whatever the sender
// typed, and `new URL()` THROWS on a malformed one (for example "a b"). Thrown inside the
// WebSocket "upgrade" handler it was an uncaught exception: ONE crafted request killed the
// whole server (verified). Only the PATH is needed, so the base is a fixed constant and the
// Host header is never read here.
//
// Only an ordinary origin-form target ("/something") is accepted. "//host/path" (which
// URL parsing would read as a different host), "http://host/path" (absolute-form) and
// anything that does not start with "/" are refused, as is anything that fails to parse.

/** The pathname of the request target, or null if it is not an ordinary path. Never throws. */
export function requestPathname(rawUrl: string | undefined): string | null {
  if (typeof rawUrl !== "string" || !/^\/(?!\/)/.test(rawUrl)) return null;
  try {
    return new URL(rawUrl, "http://localhost").pathname;
  } catch {
    return null;
  }
}
