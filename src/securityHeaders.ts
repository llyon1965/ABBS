// HTTP security headers for every response (hardening). Now that nothing is loaded
// from another site, the browser can be told to REFUSE to load anything that is not
// from this server - so even if a page were ever tricked into including a hostile
// script, the browser would not run it.
//
// The policy, directive by directive:
//   default-src 'self'      anything not listed below may come only from this server
//   script-src 'self'       scripts only from this server: NO inline scripts, NO eval
//                           (the page's own script lives in terminal.js for this reason)
//   style-src 'self' 'unsafe-inline'
//                           inline styles are allowed because xterm.js creates them;
//                           style cannot run code, so this is the one safe relaxation
//   img-src 'self' data:    images from here (data: for the terminal's own small ones)
//   connect-src 'self' ws: wss:
//                           the page may open its WebSocket; ws:/wss: are named
//                           explicitly because older Safari does not treat them as
//                           'self'. The scheme-only form lets script connect to any
//                           WebSocket host, which is acceptable only because script-src
//                           already prevents untrusted script from running at all
//   font-src 'self'         (the terminal uses system fonts, so none are loaded)
//   object-src 'none'       no plug-ins
//   base-uri 'none'         nobody may redirect relative URLs with a <base> tag
//   form-action 'self'      forms (the upload form) may post only to this server
//   frame-ancestors 'none'  this site cannot be put inside someone else's page
//                           (clickjacking)

import type { RequestHandler } from "express";

export const CONTENT_SECURITY_POLICY: string = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self' ws: wss:",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/** The headers added to every response, as name/value pairs (exported so they can be tested). */
export const SECURITY_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ["Content-Security-Policy", CONTENT_SECURITY_POLICY],
  // Stop a browser guessing that a file is something other than what we said it is.
  ["X-Content-Type-Options", "nosniff"],
  // Upload and download links carry a one-time token in the URL: never pass it on in a Referer header.
  ["Referrer-Policy", "no-referrer"],
  // The older equivalent of frame-ancestors, for browsers that predate it.
  ["X-Frame-Options", "DENY"],
];

export function securityHeaders(): RequestHandler {
  return (_req, res, next) => {
    for (const [name, value] of SECURITY_HEADERS) res.setHeader(name, value);
    next();
  };
}
