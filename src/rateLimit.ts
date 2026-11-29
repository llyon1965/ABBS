// Posting RATE limits (checklist item: "posting rate limits"). How fast a member
// may post to a board, send private messages (and feedback), or upload files.
//
// The recent activity is COUNTED straight out of the tables that already hold
// it (posts, private_messages, files - each has a UTC timestamp), so there is
// nothing extra to store, nothing to migrate, the limits survive a restart, and
// the counts can never drift out of step with the real data. The numbers are in
// limits.ts; the decision arithmetic is in rateRules.ts (pure, and tested by
// `npm run hd-check`).
//
// A member at or above LIMITS.RATE_EXEMPT_LEVEL (the sysop) is never limited.

import { getDb } from "./db";
import { LIMITS } from "./limits";
import { describeWait, Rule, waitSeconds, WindowState } from "./rateRules";

export type RateKind = "post" | "message" | "upload";

export type RateResult = { ok: true } | { ok: false; message: string; waitSeconds: number };

// Table and column names here are OUR constants, never user input, so they are
// safe to put in the SQL text; every value goes through a bound parameter.
const SOURCES: Record<RateKind, { table: string; userCol: string; timeCol: string; rules: readonly Rule[]; what: string }> = {
  post: { table: "posts", userCol: "author_id", timeCol: "created_at", rules: LIMITS.RATE_POSTS, what: "posting messages" },
  message: {
    table: "private_messages",
    userCol: "from_user_id",
    timeCol: "created_at",
    rules: LIMITS.RATE_MESSAGES,
    what: "sending messages",
  },
  upload: { table: "files", userCol: "uploader_id", timeCol: "uploaded_at", rules: LIMITS.RATE_UPLOADS, what: "uploading files" },
};

function stateFor(
  kind: RateKind,
  userId: number,
  rule: Rule,
  recipientId?: number
): WindowState {
  const db = getDb();
  const src = SOURCES[kind];
  const extra = recipientId === undefined ? "" : " AND to_user_id = ?";
  const window = `-${rule.seconds} seconds`;
  const args: Array<number | string> = [userId, window];
  if (recipientId !== undefined) args.push(recipientId);

  const count = (
    db
      .prepare(`SELECT COUNT(*) AS n FROM ${src.table} WHERE ${src.userCol} = ? AND ${src.timeCol} >= datetime('now', ?)${extra}`)
      .get(...args) as { n: number }
  ).n;
  if (count < rule.max) return { rule, count, blockingAgeSeconds: 0 };

  // The window is full: find out how long ago the action was that has to age
  // out before another is allowed (the max-th most recent one).
  const row = db
    .prepare(
      `SELECT CAST(strftime('%s','now') AS INTEGER) - CAST(strftime('%s', ${src.timeCol}) AS INTEGER) AS age ` +
        `FROM ${src.table} WHERE ${src.userCol} = ? AND ${src.timeCol} >= datetime('now', ?)${extra} ` +
        `ORDER BY ${src.timeCol} DESC, id DESC LIMIT 1 OFFSET ?`
    )
    .get(...args, rule.max - 1) as { age: number } | undefined;
  return { rule, count, blockingAgeSeconds: row?.age ?? 0 };
}

/**
 * May this member do this now? `level` is their security level (for the
 * exemption); `recipientId` is who a private message is going to (so one member
 * cannot be flooded). Returns a message ready to show them when the answer is no.
 */
export function checkRate(kind: RateKind, userId: number, level: number, recipientId?: number): RateResult {
  if (level >= LIMITS.RATE_EXEMPT_LEVEL) return { ok: true };

  const states: WindowState[] = SOURCES[kind].rules.map((rule) => stateFor(kind, userId, rule));
  if (kind === "message" && recipientId !== undefined) {
    for (const rule of LIMITS.RATE_MESSAGES_PER_RECIPIENT) states.push(stateFor(kind, userId, rule, recipientId));
  }

  const wait = waitSeconds(states);
  if (wait === 0) return { ok: true };
  return {
    ok: false,
    waitSeconds: wait,
    message: `You're ${SOURCES[kind].what} too quickly. Please wait ${describeWait(wait)} and try again.`,
  };
}
