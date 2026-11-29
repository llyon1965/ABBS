// The idle-logoff rules (checklist item: "idle timeout"). PURE: no sockets, no
// clock - the caller passes in how long the connection has been quiet. See
// limits.ts for the numbers and the reasoning, and server.ts for where it is used.
//
// Until now the server only PINGED connections (to detect dead ones and keep a
// reverse proxy from cutting a quiet session); nothing logged off a human who
// had simply wandered away, so a forgotten browser tab held a session, a
// connection slot and (when logged in) a place in the "who's online" list
// forever.

import { LIMITS } from "./limits";

export interface IdleConfig {
  /** Quiet this long, logged in: log off. */
  loggedInCloseMs: number;
  /** ...and warn this long before that. */
  warnLeadMs: number;
  /** Quiet this long before logging in: drop the connection. */
  beforeLoginCloseMs: number;
}

export type IdleAction = "none" | "warn" | "close";

/**
 * The timings. `overrideSeconds` (the IDLE_TIMEOUT_SECONDS environment
 * variable, for testing) replaces the logged-in limit; the warning lead and the
 * pre-login limit shrink with it so a short test timeout still behaves sensibly.
 */
export function idleConfig(overrideSeconds?: number): IdleConfig {
  const seconds = overrideSeconds && overrideSeconds > 0 ? overrideSeconds : LIMITS.IDLE_LOGGED_IN_SECONDS;
  const loggedIn = seconds * 1000;
  return {
    loggedInCloseMs: loggedIn,
    warnLeadMs: Math.min(LIMITS.IDLE_WARNING_SECONDS * 1000, loggedIn / 2),
    beforeLoginCloseMs: Math.min(LIMITS.IDLE_BEFORE_LOGIN_SECONDS * 1000, loggedIn),
  };
}

/** What to do about a connection that has been quiet for `idleMs`. `warned` is
 *  whether the warning has already been sent (it is sent once). Before login
 *  there is no warning - the connection is simply dropped. */
export function idleAction(idleMs: number, loggedIn: boolean, warned: boolean, cfg: IdleConfig): IdleAction {
  const closeAt = loggedIn ? cfg.loggedInCloseMs : cfg.beforeLoginCloseMs;
  if (idleMs >= closeAt) return "close";
  if (loggedIn && !warned && idleMs >= closeAt - cfg.warnLeadMs) return "warn";
  return "none";
}

/** Whole seconds until the logoff (at least 1, for the warning text). */
export function secondsUntilClose(idleMs: number, loggedIn: boolean, cfg: IdleConfig): number {
  const closeAt = loggedIn ? cfg.loggedInCloseMs : cfg.beforeLoginCloseMs;
  return Math.max(1, Math.round((closeAt - idleMs) / 1000));
}
