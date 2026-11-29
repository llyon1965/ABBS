// The arithmetic behind the posting rate limits. PURE: no database, no clock.
// rateLimit.ts counts the recent activity out of the database and hands the
// result here; keeping the decision separate lets it be tested on its own.

export interface Rule {
  /** The length of the rolling window, in seconds. */
  readonly seconds: number;
  /** The most actions allowed inside it. */
  readonly max: number;
}

/** One rule's situation for one member. */
export interface WindowState {
  rule: Rule;
  /** How many actions fall inside the window right now. */
  count: number;
  /** How many seconds ago the action happened that must age out of the window
   *  before another is allowed (the `max`-th most recent). Only meaningful when
   *  `count >= rule.max`. */
  blockingAgeSeconds: number;
}

/**
 * How many seconds the member must wait before acting again: 0 if every rule
 * is satisfied, otherwise the LONGEST wait among the rules that are full (all
 * of them must be satisfied, so the slowest one decides). A full rule always
 * costs at least one second.
 */
export function waitSeconds(states: WindowState[]): number {
  let wait = 0;
  let violated = false;
  for (const s of states) {
    if (s.count < s.rule.max) continue;
    violated = true;
    wait = Math.max(wait, s.rule.seconds - s.blockingAgeSeconds);
  }
  return violated ? Math.max(1, Math.ceil(wait)) : 0;
}

/** "45 seconds", "3 minutes", "2 hours" - rounded UP, so the message never
 *  promises a wait shorter than the real one. */
export function describeWait(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  if (s < 60) return `${s} second${s === 1 ? "" : "s"}`;
  if (s <= 3600) {
    const m = Math.ceil(s / 60);
    return `${m} minute${m === 1 ? "" : "s"}`;
  }
  const h = Math.ceil(s / 3600);
  return `${h} hour${h === 1 ? "" : "s"}`;
}
