// Terminal-safety helpers: keep user-supplied text from being able to
// drive the terminal of the person reading it.
//
// THE THREAT (checklist item 2, "Before this goes public"): everything a
// caller types - message bodies, subjects, chat lines, real names - is
// sent raw to OTHER callers' xterm.js terminals. Without filtering, a
// caller could embed escape sequences to clear someone's screen, repaint
// it with fake text (e.g. a fake "session expired, re-enter your
// password" prompt), or change the window title. This is NOT HTML/XSS -
// the output is a terminal - but it is a real class of attack.
//
// TWO LAYERS, deliberately:
//   1. INPUT  - session.ts runs every incoming chunk through
//      stripEscapeSequences() and drops isUnsafeChar() characters, so
//      dangerous text never enters the system.
//   2. OUTPUT - sanitizeForDisplay() cleans stored text again when shown,
//      so anything that reached the database some other way (a manual
//      edit, the future standalone sysop tool, a bug) still can't inject.
//
// What "unsafe" means here: C0 controls (incl. ESC, BEL, NUL), DEL, the
// C1 controls U+0080-U+009F (some terminals treat U+009B as CSI, i.e. an
// 8-bit escape), the Unicode line/paragraph separators, and the bidi
// override/isolate characters (which can make text display BACKWARDS to
// spoof another user's handle). Ordinary printable text - accents, other
// scripts, emoji - is deliberately still allowed.

// Every control/format character we refuse to accept from input.
const UNSAFE_CHAR = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/;

// Same character class as UNSAFE_CHAR, but WITH the /g flag, for use in
// .replace() (a non-global regex passed to .replace() only replaces the
// FIRST match, which would silently under-sanitize anything past it -
// isUnsafeChar()'s .test() calls need the non-global version above, so
// this is kept as a second constant rather than adding /g there).
const UNSAFE_CHAR_GLOBAL = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/g;

// Same set, EXCEPT newline (\n = U+000A), which stored multi-line bodies
// legitimately contain. Used only when cleaning stored text for display.
const UNSAFE_EXCEPT_NEWLINE = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/g;

// A whole ESC-introduced sequence, matched as ONE unit so none of it
// leaks through as visible text. Alternatives, in order:
//   ESC [ ...   CSI  (arrow keys, colors, cursor moves, etc.)
//   ESC ] ...   OSC  (e.g. set window title), ended by BEL or ESC \
//   ESC O x     SS3  (arrow keys in "application" mode)
//   ESC x       any other two-character escape (e.g. Alt+key)
// A lone trailing ESC (nothing after it) isn't matched here; it is then
// dropped by the isUnsafeChar() check like any other control character.
const ESCAPE_SEQUENCE = /\u001B(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001B]*(?:\u0007|\u001B\\)?|O[\s\S]|[\s\S])/g;

/** True if this single character must not be accepted from input. */
export function isUnsafeChar(ch: string): boolean {
  return UNSAFE_CHAR.test(ch);
}

/** Removes entire ESC-introduced sequences from a chunk of raw input.
 *  Doing this on the WHOLE sequence (not just the ESC byte) also fixes an
 *  everyday annoyance: pressing an arrow key sends "ESC [ A", and dropping
 *  only the ESC used to leave a stray "[A" typed into the input. */
export function stripEscapeSequences(raw: string): string {
  return raw.replace(ESCAPE_SEQUENCE, "");
}

/** Cleans stored, user-supplied text for showing on a terminal: removes
 *  every unsafe character (keeping newlines), and converts newlines to
 *  CRLF. That conversion matters on its own: a terminal needs "\r\n" to
 *  return to the left edge, so multi-line text sent with bare "\n" can
 *  render stair-stepped. Safe to call on single-line text too. */
export function sanitizeForDisplay(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(UNSAFE_EXCEPT_NEWLINE, "")
    .replace(/\n/g, "\r\n");
}

/** Like sanitizeForDisplay() but for text that must never contain a line
 *  break at all - filenames and one-line descriptions ("D - Downloads").
 *  Strips every unsafe character INCLUDING newlines (folded to a space
 *  rather than dropped, so "a\nb" can't silently become "ab"). */
export function sanitizeSingleLine(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(UNSAFE_CHAR_GLOBAL, "");
}
