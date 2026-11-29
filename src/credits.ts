// The credits shown by "V - Version and credits" (hardening item: credits screen).
// Plain text, PURE (no I/O, no imports), so a self-check (`npm run hd-check`) can verify
// it: that every line fits an 80-column terminal, that every credit the audit found is
// present, and that nothing private from the original source is repeated.
//
// WHERE EACH STATEMENT COMES FROM - see PROVENANCE.md for the evidence:
//   * the BBS: copyright notices of Nick Smith in the original source (1985-1990) and
//     the 2007 public-domain announcement by Andrew Wiskow, on Smith's behalf;
//   * "converted by Nick Smith": Hacker Master, Hangman and Wordstar carry exactly that
//     credit in the original game source;
//   * the classics: the original source names NO author for them, so the screen says
//     only that they follow well-known published BASIC programs and that the credit
//     belongs to those authors. It deliberately names no individual, because naming one
//     would be a claim the source does not support;
//   * Quadrant Conflict: new in this port (no original code or text).
//
// Deliberately NOT here: the phone numbers, street address and PO box of the original
// author that appear in the original source. Those are a private individual's details
// from 1988-1990 and have no place on a public screen.

export const ORIGINAL_NAME = "All American BBS 128";
export const ORIGINAL_VERSION = "12.5B";
export const ORIGINAL_AUTHOR = "Nick Smith";
export const ORIGINAL_YEARS = "1985-1990";
export const ORIGINAL_RELEASE_NOTE = "released to the public domain in 2007";

/** The credits, one terminal line each (an 80-column terminal: every line is checked to fit). */
export const CREDITS_LINES: readonly string[] = [
  "THE ORIGINAL",
  `  ${ORIGINAL_NAME} v${ORIGINAL_VERSION}, (c) ${ORIGINAL_YEARS} ${ORIGINAL_AUTHOR}.`,
  "  Its final Commodore 64 and 128 versions and their source code were",
  "  released to the public domain in 2007, announced by Andrew Wiskow of",
  "  Cottonwood BBS on Nick Smith's behalf. Our thanks to them both.",
  "",
  "THE GAMES",
  "  The games are re-created in new code from how the originals played.",
  "  - Hacker Master, Hangman and Wordstar were converted for the original",
  "    BBS by Nick Smith.",
  "  - Many classics (Hammurabi, Lunar, Hurkle, Basketball, Star Trek and",
  "    others) follow well-known BASIC programs of the 1970s and 80s, shared",
  "    in Creative Computing, People's Computer Company and David H. Ahl's",
  "    BASIC Computer Games. The original BBS does not name their authors;",
  "    the credit belongs to them and to that community.",
  "  - NUKEM!, All American Wrestling and a number of others come from the",
  "    original BBS's own game files, which do not name their authors.",
  "  - Quadrant Conflict is new, written for this port in the spirit of the",
  "    classic BBS space-trading games.",
  "",
  "SOFTWARE USED",
  "  Node.js, Express, ws, better-sqlite3, bcryptjs, multer and obscenity, and",
  "  xterm.js in your browser - all open-source (MIT) software.",
  "  The screen font is Pet Me 128 2Y by Kreative Software (kreativekorp.com).",
  "",
  "  If a credit is missing or wrong, please tell the sysop with Feedback (F).",
];

/** The credits as one string with terminal (CRLF) line endings, ready to send(). */
export function getCreditsText(): string {
  return CREDITS_LINES.join("\r\n") + "\r\n";
}
