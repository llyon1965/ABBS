// The async input layer that lets a ported game be written as plain,
// top-to-bottom async code - just like the original BASIC's own
// straight-line "ask a question, GOSUB 46 to wait for the answer, ask
// the next one" style - instead of inventing a new named Session mode
// and submit*() handler for every single question a game asks (which
// would not scale across 13+ games and would read nothing like the
// original).
//
// HOW IT WORKS: Session, while in its generic "game" mode, owns exactly
// one GameIO instance and forwards every submitted line to it via
// submitLine(). A game's own async run(io) function calls
// `await io.readLine(...)`, which returns a Promise that stays pending
// until the NEXT line arrives - the await suspends the async function
// exactly where a GOSUB 46 would have paused the original BASIC, with no
// state machine of our own needed. When run() returns, the game is over;
// Session (which is awaiting that same promise) returns to the main menu.
//
// This is deliberately the ONLY piece of machinery every future game
// needs - see games/index.ts for how a new game registers itself.

/** What one ported game exposes to be listed and launched. */
export interface GameDescriptor {
  name: string;
  description: string;
  run: (io: GameIO) => Promise<void>;
}

export class GameIO {
  private pendingResolve: ((line: string) => void) | null = null;

  /** `send` is the Session's own send() - GameIO never touches the
   *  WebSocket directly, keeping it independent of Session/session.ts
   *  (no circular import, and testable in isolation later if wanted). */
  constructor(
    private readonly send: (text: string) => void,
    /** The caller's handle, for games that address the player by name
     *  (e.g. Darts: "NAME's throw"). Handles are pattern-restricted to
     *  [A-Za-z0-9_], so it is safe to print without extra escaping. */
    readonly playerName = "Player",
    /** Where a game's result goes (the Session records it for the logged-in member and returns a one-line
     *  note for the caller, or null for nothing to say). Absent in tests and tools. */
    private readonly scoreSink?: (key: string, value: number) => string | null
  ) {}

  /** A game calls this once with its result (the board key from scores.ts, and the number). It never throws and
   *  never blocks: a refused or failed record is simply ignored. Any note is printed for the caller. */
  reportScore(key: string, value: number): void {
    try {
      const note = this.scoreSink?.(key, value);
      if (note) this.println(note);
    } catch {
      // a scoreboard problem must never break a game
    }
  }

  /** Writes text with no added newline - use for prompts and for partial
   *  output built up across multiple calls (e.g. printing stars one at a
   *  time). */
  print(text: string): void {
    this.send(text);
  }

  /** Writes one line, terminated with CRLF (a bare "\n" would not return
   *  to the terminal's left edge - see textSafety.ts's sanitizeForDisplay
   *  for the same issue on the user-text side). Called with no argument,
   *  prints a single blank line. */
  println(text = ""): void {
    this.send(text + "\r\n");
  }

  /**
   * Shows `prompt` (if given) and waits for the caller's next line.
   * Returns the RAW line (not trimmed) - games decide their own
   * whitespace handling, matching how the original BASIC's LN$ was
   * passed to callers untouched.
   */
  readLine(prompt?: string): Promise<string> {
    if (prompt) this.print(prompt);
    return new Promise((resolve) => {
      this.pendingResolve = resolve;
    });
  }

  /** Loops until the caller answers Y/N (case-insensitive, "YES"/"NO"
   *  also accepted) - the async equivalent of the original's GOSUB 76/78
   *  used throughout every game in GAMES_128_1.bas. */
  async readYesNo(prompt: string): Promise<boolean> {
    for (;;) {
      const answer = (await this.readLine(prompt)).trim().toUpperCase();
      if (answer === "Y" || answer === "YES") return true;
      if (answer === "N" || answer === "NO") return false;
      this.println("Please answer Y or N.");
    }
  }

  /**
   * Asks for a whole number - the async equivalent of the original's
   * "GOSUB 46 : GOSUB 930 : IF FL THEN RETURN" idiom (GOSUB 930 is a
   * parser that flags failure on an empty line, a line over 11
   * characters, or any non-digit). Returns null on failure, which every
   * original game treats as "the caller wants out" - so a game's usual
   * response to null is to end (or, for Paper/Rock/Scissors, to show the
   * final score). The 11-character cap also keeps values comfortably
   * inside JavaScript's exact-integer range.
   */
  async readNumber(prompt: string): Promise<number | null> {
    const raw = (await this.readLine(prompt)).trim();
    if (raw === "" || raw.length > 11 || !/^\d+$/.test(raw)) return null;
    return parseInt(raw, 10);
  }

  /**
   * Like readNumber() but also accepts a leading minus sign and a decimal
   * point - the variant of the original's number parser ("GOSUB 930") used
   * in GAMES_128_4.bas, whose character check allows "." and "-". Same
   * failure rule: blank, non-numeric, or over 11 characters returns null,
   * which every game treats as "the caller wants out".
   */
  async readDecimal(prompt: string): Promise<number | null> {
    const raw = (await this.readLine(prompt)).trim();
    if (raw === "" || raw.length > 11 || !/^-?(\d+\.?\d*|\.\d+)$/.test(raw)) return null;
    return Number(raw);
  }

  /**
   * Asks the caller to pick a whole number from `min` to `max`. A blank
   * line means "I want out" and returns null; anything else that isn't
   * in range says "Try again..." (the original's own wording) and asks
   * again. Used by the menu-style prompts in the story games.
   */
  async readChoice(prompt: string, min: number, max: number): Promise<number | null> {
    for (;;) {
      const raw = (await this.readLine(prompt)).trim();
      if (raw === "") return null;
      if (/^\d{1,3}$/.test(raw)) {
        const n = parseInt(raw, 10);
        if (n >= min && n <= max) return n;
      }
      this.println("Try again...");
    }
  }

  /** Called by Session for every line submitted while this game is
   *  active. Resolves whatever readLine() is currently pending, if any -
   *  a line arriving with nothing awaiting it (shouldn't normally happen)
   *  is silently dropped rather than queued, since a game only ever waits
   *  for one thing at a time. */
  submitLine(line: string): void {
    const resolve = this.pendingResolve;
    this.pendingResolve = null;
    resolve?.(line);
  }
}
