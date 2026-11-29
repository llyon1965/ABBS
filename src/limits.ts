// Central place for every input-size and resource limit - checklist
// item 5 ("Input size limits") of the project roadmap's "Before this goes
// public" list. Kept in ONE file so they can be reviewed and tuned
// together instead of being scattered as magic numbers.
//
// Posting RATE limits and the IDLE timeout live here too (the last sections
// of this file); the logic that uses them is in rateRules.ts / rateLimit.ts
// and idle.ts.

export const LIMITS = {
  // ---- network ----

  // Largest single WebSocket message the server will accept (bytes).
  // Keystrokes are a byte or two; a pasted block is the realistic maximum.
  // The `ws` library's own default is 100 MiB, which would let one client
  // hand the server a huge blob to chew through character by character.
  // Exceeding this closes the connection (WebSocket code 1009).
  WS_MESSAGE_BYTES: 64 * 1024,

  // Simultaneous open connections allowed from one IP address. Each one
  // holds a live Session in memory. Refused with HTTP 429 BEFORE the
  // WebSocket handshake completes. Generous enough for a household or
  // office sharing one address.
  CONNECTIONS_PER_IP: 10,

  // ---- per-line input lengths (characters) ----

  // Handle-type lines. Real handles are 3-16 characters (see
  // HANDLE_PATTERN); the extra slack lets a slightly-too-long entry reach
  // the validation code and get a proper error message.
  LINE_HANDLE: 32,

  // Passwords: 72 is bcrypt's own limit. Anything longer is silently
  // TRUNCATED by bcrypt, which would make two different long passwords
  // equivalent - so input simply stops accepting characters at 72.
  LINE_PASSWORD: 72,

  // Yes/No answers, menu numbers, one-letter commands.
  LINE_SHORT: 16,

  LINE_REALNAME: 64,
  LINE_SUBJECT: 80,

  // Email address at registration.
  LINE_EMAIL: 100,

  // One line of a message body, or one chat line.
  LINE_TEXT: 200,

  // ---- message bodies (posts, private messages, feedback) ----

  // Whichever of these is hit first stops further lines being added.
  // The terminating "." line still works, so the caller can always finish.
  BODY_LINES: 100,
  BODY_CHARS: 8000,

  // ---- file transfer ("D - Downloads") ----

  // Largest single uploaded file (bytes). Enforced by multer server-side
  // (see server.ts) - a caller can't bypass this from the browser upload
  // form.
  FILE_UPLOAD_MAX_BYTES: 10 * 1024 * 1024,

  // One-line file description, same length class as a board post subject.
  LINE_FILE_DESCRIPTION: 80,

  // ---- idle timeout (see idle.ts) ----

  // A logged-in connection with no keystroke for this long is logged off
  // (the original did the same: "LOGOFF IN 1 MIN. IF YOU DON'T HIT A KEY!").
  // The server warns the caller IDLE_WARNING_SECONDS before it happens.
  // Generous because a web terminal is often left open while someone reads.
  IDLE_LOGGED_IN_SECONDS: 15 * 60,
  IDLE_WARNING_SECONDS: 60,

  // A connection that never logs in (sitting at the Handle/Password prompt)
  // is dropped sooner: it holds a session and a connection slot for nothing.
  IDLE_BEFORE_LOGIN_SECONDS: 3 * 60,

  // ---- posting rate limits (see rateRules.ts / rateLimit.ts) ----
  //
  // How much one member may post in a rolling window. A member at or above
  // RATE_EXEMPT_LEVEL (the sysop) is not limited. Each list is a set of
  // windows, all of which must be respected (a short burst limit and a
  // longer daily one). Counted straight from the stored posts, messages and
  // files, so they survive restarts and cannot drift.
  RATE_EXEMPT_LEVEL: 9,

  // Message board posts.
  RATE_POSTS: [
    { seconds: 10 * 60, max: 5 },
    { seconds: 24 * 60 * 60, max: 50 },
  ],

  // Private messages, INCLUDING feedback to the sysop.
  RATE_MESSAGES: [
    { seconds: 10 * 60, max: 10 },
    { seconds: 24 * 60 * 60, max: 100 },
  ],

  // ...and how many of those may go to any ONE member (harassment limit).
  RATE_MESSAGES_PER_RECIPIENT: [{ seconds: 24 * 60 * 60, max: 20 }],

  // File uploads.
  RATE_UPLOADS: [
    { seconds: 10 * 60, max: 3 },
    { seconds: 24 * 60 * 60, max: 20 },
  ],

  // ---- personal-data retention (see dataRetention.ts and retention.ts) ----
  //
  // Decided with the project owner. IP addresses are needed only briefly (the
  // login lockout looks back 15 minutes, the registration limit 24 hours), so
  // they are kept for a month - far longer than anything strictly needs (30 times
  // the longest need), but short enough to be sensible and long enough to look
  // into abuse - and then removed. Private messages go after six months. Board
  // posts, uploads, game records, real names and emails are KEPT (until a member
  // is erased by the sysop with `npm run account-erase`).
  RETENTION_LOGIN_ATTEMPT_DAYS: 30,
  RETENTION_REGISTERED_IP_DAYS: 30,
  RETENTION_PRIVATE_MESSAGE_DAYS: 180,
  // How often the cleanup runs (it also runs once at startup).
  RETENTION_RUN_HOURS: 24,
} as const;
