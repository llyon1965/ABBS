// Colour and PETSCII-style framing for the screens the SERVER writes (retro look, stages 2a and 2b -
// see DESIGN-RETRO-STAGE2.md). PURE (no I/O, no imports) so a self-check (`npm run hd-check`) can test it.
//
// How it works: the server sends the 16 ordinary ANSI colour codes (SGR 30-37 and 90-97); the
// browser's terminal theme (public/terminal.js) paints those 16 slots with the colours of the
// Commodore 128's 80-column chip (VDC, digital RGBI). So this file only ever chooses a SLOT;
// the actual colour values live in ONE place, terminal.js. The frames and the logo are ordinary
// Unicode box-drawing and block characters, which Pet Me draws in the C64 style (all of U+2500-259F
// are in the font; the plain fallback font has them too).
//
// THE SAFETY RULES (each one is checked by hd-check):
//   1. Colour is added ONLY to text the server itself writes. Member text (posts, mail, chat,
//      handles) and sysop-edited texts still go through textSafety.ts, which removes every
//      escape character, so no member can colour or move the cursor of another member's screen.
//      frame() also removes control characters from whatever it is given.
//   2. Every coloured piece ends with a reset, so a screen can never leave colour switched on.
//   3. Colour is decoration only: stripSgr(coloured text) is exactly the plain text.
//   4. Line widths are measured WITHOUT the colour codes (visibleWidth), and every frame line is
//      exactly FRAME_WIDTH (80) columns, whatever the title.

const ESC = String.fromCharCode(27);
const RESET = `${ESC}[0m`;

/** The 16 C128 80-column (VDC) colours, each mapped to the ANSI slot terminal.js paints with its colour. */
export const COLOUR = {
  black: 30,
  darkRed: 31,
  darkGreen: 32,
  brown: 33, // VDC "dark yellow"
  darkBlue: 34,
  darkPurple: 35,
  darkCyan: 36,
  lightGray: 37,
  darkGray: 90,
  lightRed: 91,
  lightGreen: 92,
  lightYellow: 93,
  lightBlue: 94,
  lightPurple: 95,
  lightCyan: 96,
  white: 97,
} as const;

export type ColourName = keyof typeof COLOUR;

/** Roles used by the screens: change a look here, in one place. */
export const ROLE = {
  heading: COLOUR.lightYellow,
  key: COLOUR.white,
  frame: COLOUR.darkCyan,
  error: COLOUR.lightRed,
  good: COLOUR.lightGreen,
  dim: COLOUR.darkGray,
  prompt: COLOUR.white,
  notice: COLOUR.lightYellow,
  logoTop: COLOUR.lightYellow,
  logoBottom: COLOUR.lightCyan,
  // games (stage 2c)
  bad: COLOUR.lightRed,
  warn: COLOUR.lightYellow,
  shield: COLOUR.lightBlue,
} as const;

/** Wraps text in a colour and ALWAYS resets afterwards. Empty text stays empty. */
export function paint(colour: number, text: string): string {
  if (text === "") return "";
  return `${ESC}[${colour}m${text}${RESET}`;
}

// Every ESC [ ... m (colour/attribute) sequence. Only SGR codes are ever produced by this file.
const SGR = new RegExp(ESC + "\\[[0-9;]*m", "g");

/** Removes the colour codes, leaving the plain text. */
export function stripSgr(text: string): string {
  return text.replace(SGR, "");
}

/** How many terminal columns the text takes, ignoring colour codes (for 80-column checks). */
export function visibleWidth(text: string): number {
  return Array.from(stripSgr(text)).length;
}

/** True if every colour start in the text is closed by a reset before the text ends. */
export function endsReset(text: string): boolean {
  const all = text.match(SGR) ?? [];
  if (all.length === 0) return true;
  return all[all.length - 1] === RESET;
}

// ---------------------------------------------------------------- gauges

const GAUGE_FULL = "█"; // full block
const GAUGE_EMPTY = "░"; // light shade

/** A shaded-block gauge, always exactly `width` cells: filled cells then empty cells. Colour: green above
 *  half, yellow from a quarter to half, red below a quarter (only the filled part is coloured; stripSgr
 *  leaves the same characters, so a plain screen still shows the shape). Never throws: a bad value or max
 *  gives an empty bar. A value above zero always shows at least one filled cell, and a value below the
 *  maximum always shows at least one empty cell, so "nearly full" never looks full. Callers print the real
 *  number beside it. */
export function gauge(value: number, max: number, width = 10): string {
  const w = Math.max(1, Math.min(60, Math.floor(Number.isFinite(width) ? width : 10)));
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0 || value <= 0) {
    return GAUGE_EMPTY.repeat(w);
  }
  const v = Math.min(value, max);
  let filled = Math.round((v / max) * w);
  if (filled < 1) filled = 1;
  if (v < max && filled > w - 1) filled = w - 1;
  if (v >= max) filled = w;
  const share = v / max;
  const colour = share > 0.5 ? ROLE.good : share >= 0.25 ? ROLE.warn : ROLE.bad;
  return paint(colour, GAUGE_FULL.repeat(filled)) + GAUGE_EMPTY.repeat(w - filled);
}

// ---------------------------------------------------------------- frames

/** Width of the screen, in columns. Every frame line is exactly this wide. */
export const FRAME_WIDTH = 80;

/** The characters textSafety.ts also refuses: C0 and C1 controls (including ESC), DEL, the Unicode line and
 *  paragraph separators, and the bidi override/isolate characters. Written as number ranges (not a regex of
 *  escapes) so the source file contains no invisible characters. */
function isUnsafe(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x2028 ||
    code === 0x2029 ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

function clean(text: string): string[] {
  return Array.from(text).filter((ch) => !isUnsafe(ch.codePointAt(0) ?? 0));
}

/** The section heading: a heavy-line frame, three lines, joined by CRLF, with NO trailing line break.
 *  Heavy lines (the browser's canvas renderer draws them itself, gap-free and chunky like PETSCII).
 *  Characters: U+250F, U+2501, U+2513, U+2503, U+2517, U+251B.
 *  The title is on the left (yellow); an optional handle (white) and level (default colour) sit on the
 *  right. Long titles are cut so the line is always exactly FRAME_WIDTH columns. Control characters in
 *  any argument are removed, so a hostile board name cannot inject anything. */
export function frame(title: string, handle = "", level = ""): string {
  const inner = FRAME_WIDTH - 2; // between the two side bars
  const room = inner - 2; // one space inside each bar
  const h = clean(handle).slice(0, 20);
  const l = clean(level).slice(0, 12);
  const rightLen = h.length + (l.length > 0 ? 2 + l.length : 0);
  const maxTitle = Math.max(0, room - rightLen - (rightLen > 0 ? 1 : 0));
  const t = clean(title).slice(0, maxTitle);
  const gap = room - t.length - rightLen;
  const bar = (ch: string) => paint(ROLE.frame, ch);
  const top = paint(ROLE.frame, "┏" + "━".repeat(inner) + "┓");
  const bottom = paint(ROLE.frame, "┗" + "━".repeat(inner) + "┛");
  const middle =
    bar("┃") +
    " " +
    paint(ROLE.heading, t.join("")) +
    " ".repeat(gap) +
    paint(ROLE.key, h.join("")) +
    (l.length > 0 ? "  " + l.join("") : "") +
    " " +
    bar("┃");
  return [top, middle, bottom].join("\r\n");
}

/** A single horizontal rule across the screen (above the Command> prompt). No line break. */
export function rule(): string {
  return paint(ROLE.frame, "─".repeat(FRAME_WIDTH - 2));
}

// ---------------------------------------------------------------- the login logo

// Block-letter glyphs, 5 columns by 5 rows (original artwork, drawn from the Unicode block character).
const GLYPHS: Record<string, readonly string[]> = {
  A: [" ███ ", "█   █", "█████", "█   █", "█   █"],
  L: ["█    ", "█    ", "█    ", "█    ", "█████"],
  M: ["█   █", "██ ██", "█ █ █", "█   █", "█   █"],
  E: ["█████", "█    ", "████ ", "█    ", "█████"],
  R: ["████ ", "█   █", "████ ", "█  █ ", "█   █"],
  I: ["█████", "  █  ", "  █  ", "  █  ", "█████"],
  C: [" ████", "█    ", "█    ", "█    ", " ████"],
  N: ["█   █", "██  █", "█ █ █", "█  ██", "█   █"],
  B: ["████ ", "█   █", "████ ", "█   █", "████ "],
  S: [" ████", "█    ", " ███ ", "    █", "████ "],
  "1": ["  █  ", " ██  ", "  █  ", "  █  ", " ███ "],
  "2": [" ███ ", "█   █", "  ██ ", " █   ", "█████"],
  "8": [" ███ ", "█   █", " ███ ", "█   █", " ███ "],
};

/** The five rows of a word in block letters (letters one column apart, a space is three columns). */
export function blockWord(text: string): string[] {
  const rows = ["", "", "", "", ""];
  for (const ch of text) {
    if (ch === " ") {
      for (let i = 0; i < 5; i++) rows[i] += "   ";
      continue;
    }
    const g = GLYPHS[ch];
    if (!g) throw new Error(`no block letter for "${ch}"`);
    for (let i = 0; i < 5; i++) rows[i] += g[i] + " ";
  }
  return rows.map((r) => r.replace(/\s+$/, ""));
}

/** The spaces that centre a block as wide as its widest row. The same indent is used for every row of the
 *  block, so the letters stay lined up with each other. */
function centred(rows: readonly string[]): string {
  const widest = Math.max(...rows.map((r) => Array.from(r).length));
  return " ".repeat(Math.max(0, Math.floor((FRAME_WIDTH - widest) / 2)));
}

export const TAGLINE = "A Commodore 128 bulletin board, now in your browser";

/** The login screen's logo, ready to send: a blank line, ALL AMERICAN (yellow), BBS 128 (cyan), the tagline,
 *  and a blank line, every line CRLF-terminated. */
export function logoScreen(): string {
  const top = blockWord("ALL AMERICAN");
  const bottom = blockWord("BBS 128");
  let out = "\r\n";
  for (const row of top) out += centred(top) + paint(ROLE.logoTop, row) + "\r\n";
  out += "\r\n";
  for (const row of bottom) out += centred(bottom) + paint(ROLE.logoBottom, row) + "\r\n";
  out += "\r\n" + centred([TAGLINE]) + paint(ROLE.key, TAGLINE) + "\r\n\r\n";
  return out;
}

// ---------------------------------------------------------------- the login sequence

/** The four-line C128 start-up banner. Each line is centred on the screen. */
export const BOOT_LINES: readonly string[] = [
  "COMMODORE BASIC V7.0 122365 BYTES FREE",
  "(C)1986 COMMODORE ELECTRONICS, LTD.",
  "(C)1977 MICROSOFT CORP.",
  "ALL RIGHTS RESERVED",
];

/** The typed-in lines after the banner, as on a real C128: they stay at the left edge. */
export const BOOT_COMMANDS: readonly string[] = ["READY", 'DLOAD "ALL AMERICAN BBS"', "", "RUN"];

/** Everything sent when a caller connects, up to (not including) the Handle prompt: the C128 start-up
 *  banner (centred), READY / DLOAD / RUN, then the logo. Every line is CRLF-terminated; it ends with a
 *  blank line so the Handle: prompt sits below the logo. */
export function loginScreen(): string {
  let out = "\r\n";
  for (const line of BOOT_LINES) out += " ".repeat(Math.max(0, Math.floor((FRAME_WIDTH - Array.from(line).length) / 2))) + line + "\r\n";
  out += "\r\n";
  for (const line of BOOT_COMMANDS) out += line + "\r\n";
  return out + logoScreen();
}
