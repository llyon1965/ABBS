// Full-screen message editor (retro look): the browser port of the BBS-PC! "BBSFSE" editor.
//
// PURE: no I/O. The session hands this class the raw input chunk it received and sends back the text
// it returns, so `npm run hd-check` can drive it without a terminal.
//
// THE SAFETY RULES (each is checked by hd-check):
//   1. Only printable characters ever enter the text. Every control character, escape sequence and
//      character outside the basic plane is dropped by parseEditorInput(), so a typed or pasted
//      escape code can never be stored and later shown to another member.
//   2. Of the escape codes the editor itself writes, only cursor positioning (CSI r;cH), clear screen
//      (CSI 2J) and clear to end of line (CSI K) are used, plus colour from screen.ts.
//   3. The text is limited by the same line-count and character limits as the line editor.
//
// Screen layout (24 rows, 80 columns, a fixed window): rows 1-3 the heading frame, row 4 the status
// line, rows 5-22 the editing window (18 lines of up to 78 characters), row 23 the key reminder,
// row 24 notices and the abort question.
//
// Keys avoid the ones a browser keeps for itself (Ctrl+W, T, N, R, V close, open or reload the page).

import { frame, paint, ROLE } from "./screen";
import { isUnsafeChar, sanitizeSingleLine } from "./textSafety";

const ESC = String.fromCharCode(27);

export const EDITOR_LINE_LEN = 78;
export const EDITOR_WINDOW_ROWS = 18;
const STATUS_ROW = 4;
const FIRST_ROW = 5;
const FOOTER_ROW = 23;
const NOTICE_ROW = 24;
const TAB_WIDTH = 6;
const ABORT_QUESTION = "Abort and discard this message? (Y/N) ";

export type EditorCommand =
  | "up" | "down" | "left" | "right" | "home" | "end" | "pgup" | "pgdn" | "del" | "bs"
  | "enter" | "tab" | "delline" | "toggle" | "centre" | "save" | "help" | "redraw"
  | "wleft" | "wright" | "esc";

export type EditorKey = { kind: "char"; ch: string } | { kind: "cmd"; cmd: EditorCommand };
export type EditorOutcome = "save" | "abort" | undefined;

/** Turns a raw chunk of input into keys. Whole escape sequences are consumed (so none of their
 *  characters leak out as typed text); only the keys the editor knows become commands. */
export function parseEditorInput(raw: string): EditorKey[] {
  const out: EditorKey[] = [];
  const cs = Array.from(raw);
  const cmd = (c: EditorCommand) => out.push({ kind: "cmd", cmd: c });

  for (let i = 0; i < cs.length; i++) {
    const c = cs[i];
    const code = c.codePointAt(0) ?? 0;

    if (c === ESC) {
      const n = cs[i + 1];
      if (n === undefined || n === ESC) {
        cmd("esc");
        continue;
      }
      if (n === "[") {
        let j = i + 2;
        let params = "";
        while (j < cs.length && /[0-?]/.test(cs[j])) params += cs[j++];
        while (j < cs.length && /[ -/]/.test(cs[j])) j++;
        const fin = cs[j];
        if (fin === undefined) break;
        i = j;
        const modified = /;[35]$/.test(params); // Ctrl or Alt with an arrow: move by word
        switch (fin) {
          case "A": cmd("up"); break;
          case "B": cmd("down"); break;
          case "C": cmd(modified ? "wright" : "right"); break;
          case "D": cmd(modified ? "wleft" : "left"); break;
          case "H": cmd("home"); break;
          case "F": cmd("end"); break;
          case "~":
            switch (params.split(";")[0]) {
              case "1": case "7": cmd("home"); break;
              case "4": case "8": cmd("end"); break;
              case "5": cmd("pgup"); break;
              case "6": cmd("pgdn"); break;
              case "3": cmd("del"); break;
              case "2": cmd("toggle"); break;
              case "11": cmd("help"); break;
            }
            break;
          default: break; // any other sequence is dropped whole
        }
        continue;
      }
      if (n === "O") {
        const f = cs[i + 2];
        i += 2;
        switch (f) {
          case "A": cmd("up"); break;
          case "B": cmd("down"); break;
          case "C": cmd("right"); break;
          case "D": cmd("left"); break;
          case "H": cmd("home"); break;
          case "F": cmd("end"); break;
          case "P": cmd("help"); break; // F1
          default: break;
        }
        continue;
      }
      if (n === "]") {
        // OSC (window title etc.): skip to its end so none of it is typed
        let j = i + 2;
        while (j < cs.length && cs[j] !== "\u0007" && cs[j] !== ESC) j++;
        if (cs[j] === ESC && cs[j + 1] === "\\") j++;
        i = j;
        continue;
      }
      i += 1; // ESC plus one character (Alt+key): dropped
      continue;
    }

    switch (code) {
      case 1: cmd("wleft"); continue; // ^A
      case 2: cmd("centre"); continue; // ^B
      case 4: cmd("right"); continue; // ^D
      case 5: cmd("up"); continue; // ^E
      case 6: cmd("wright"); continue; // ^F
      case 7: cmd("del"); continue; // ^G
      case 8: case 127: cmd("bs"); continue; // ^H, Backspace
      case 9: cmd("tab"); continue;
      case 10: if (cs[i - 1] !== "\r") cmd("enter"); continue;
      case 13: cmd("enter"); continue;
      case 11: cmd("toggle"); continue; // ^K
      case 12: cmd("redraw"); continue; // ^L
      case 15: cmd("help"); continue; // ^O
      case 19: cmd("left"); continue; // ^S
      case 24: cmd("down"); continue; // ^X
      case 25: cmd("delline"); continue; // ^Y
      case 26: cmd("save"); continue; // ^Z
    }
    if (code >= 0x20 && code <= 0xffff && !isUnsafeChar(c)) out.push({ kind: "char", ch: c });
    // every other control character, and anything outside the basic plane, is dropped
  }
  return out;
}

function cleanLine(s: string): string {
  return Array.from(s)
    .filter((ch) => (ch.codePointAt(0) ?? 0) <= 0xffff && !isUnsafeChar(ch))
    .join("");
}

/** Splits one long line at spaces so every piece fits the editor's width. */
function wrapPlain(s: string): string[] {
  const out: string[] = [];
  let rest = s;
  while (rest.length > EDITOR_LINE_LEN) {
    const idx = rest.lastIndexOf(" ", EDITOR_LINE_LEN);
    if (idx <= 0) {
      out.push(rest.slice(0, EDITOR_LINE_LEN));
      rest = rest.slice(EDITOR_LINE_LEN);
    } else {
      out.push(rest.slice(0, idx));
      rest = rest.slice(idx + 1);
    }
  }
  out.push(rest);
  return out;
}

const goto = (row: number, col: number) => `${ESC}[${row};${col}H`;
const CLEAR_SCREEN = `${ESC}[2J`;
const CLEAR_EOL = `${ESC}[K`;

export interface EditorOptions {
  initial: string; // starting text (empty for a new message, quoted lines for a reply)
  title: string; // heading frame title
  handle: string;
  level: string;
  to?: string; // shown on the status line
  subject?: string;
  maxLines: number;
  maxChars: number;
}

export class FullScreenEditor {
  private lines: string[] = [""];
  private row = 0;
  private col = 0;
  private top = 0;
  private insert = true;
  private mode: "edit" | "confirm" | "help" = "edit";
  private notice = "";
  private pendingEsc = false;
  private dirtyAll = true;
  private dirtyRow = false;
  private needFull = false;
  private helpPending = false;
  private readonly opts: EditorOptions;
  private readonly to: string;
  private readonly subject: string;

  constructor(opts: EditorOptions) {
    this.opts = opts;
    this.to = sanitizeSingleLine(opts.to ?? "");
    this.subject = sanitizeSingleLine(opts.subject ?? "");
    const lines: string[] = [];
    for (const r of opts.initial.replace(/\r\n?/g, "\n").split("\n")) {
      for (const piece of wrapPlain(cleanLine(r))) lines.push(piece);
    }
    this.lines = lines.slice(0, Math.max(1, opts.maxLines));
    if (this.lines.length === 0) this.lines = [""];
    this.row = this.lines.length - 1;
    this.col = this.lines[this.row].length;
    this.scroll();
  }

  /** The text so far: lines joined by newlines, trailing spaces and blank lines removed. */
  text(): string {
    const trimmed = this.lines.map((l) => l.replace(/\s+$/, ""));
    while (trimmed.length > 0 && trimmed[trimmed.length - 1] === "") trimmed.pop();
    return trimmed.join("\n");
  }

  cursor(): { row: number; col: number; lines: number } {
    return { row: this.row, col: this.col, lines: this.lines.length };
  }

  /** The whole screen, sent when the editor opens. */
  start(): string {
    return this.fullScreen();
  }

  /** What to send after a save that was refused (for example a word that is not allowed): the cursor
   *  moves to the line and the reason is shown on the bottom row. */
  refuse(lineIndex: number, message: string): string {
    this.row = Math.max(0, Math.min(this.lines.length - 1, lineIndex));
    this.col = Math.min(this.col, this.lines[this.row].length);
    this.notice = message.slice(0, 78);
    this.scroll();
    this.dirtyAll = true;
    return this.draw();
  }

  /** What to send when the session is done with the editor: clears the screen. */
  finish(): string {
    return `${CLEAR_SCREEN}${goto(1, 1)}`;
  }

  /** Processes one raw input chunk. Returns what to draw and, if the member saved or aborted, the outcome. */
  feed(raw: string): { out: string; outcome: EditorOutcome } {
    const keys = parseEditorInput(raw);
    if (keys.length > 1) this.dirtyAll = true; // a paste: redraw everything once at the end
    let outcome: EditorOutcome;

    for (const k of keys) {
      if (this.mode === "help") {
        this.mode = "edit";
        this.helpPending = false;
        this.needFull = true;
        continue;
      }
      if (this.mode === "confirm") {
        if (k.kind === "char" && (k.ch === "y" || k.ch === "Y")) {
          outcome = "abort";
          break;
        }
        this.mode = "edit";
        this.notice = "";
        continue;
      }
      if (this.notice !== "") this.notice = "";
      const isEsc = k.kind === "cmd" && k.cmd === "esc";
      if (isEsc) {
        if (this.pendingEsc) {
          this.pendingEsc = false;
          this.mode = "confirm";
          this.notice = ABORT_QUESTION;
        } else {
          this.pendingEsc = true;
        }
        continue;
      }
      this.pendingEsc = false;
      if (k.kind === "char") this.addChar(k.ch);
      else if (this.command(k.cmd) === "save") {
        outcome = "save";
        break;
      }
      this.scroll();
    }

    if (outcome) return { out: "", outcome };
    if (this.helpPending) {
      this.helpPending = false;
      return { out: this.helpScreen(), outcome };
    }
    if (this.mode === "help") return { out: "", outcome };
    if (this.needFull) {
      this.needFull = false;
      return { out: this.fullScreen(), outcome };
    }
    return { out: this.draw(), outcome };
  }

  // ---- limits ----

  private charCount(): number {
    return this.lines.reduce((t, l) => t + l.length + 1, 0);
  }

  private full(): boolean {
    return this.charCount() >= this.opts.maxChars;
  }

  private refuseFull(): void {
    this.notice = "The message is full. Press ^Z to save it.";
  }

  // ---- editing ----

  private addChar(ch: string): void {
    const line = this.lines[this.row];
    if (!this.insert && this.col < line.length) {
      this.lines[this.row] = line.slice(0, this.col) + ch + line.slice(this.col + 1);
      this.col++;
      this.dirtyRow = true;
      return;
    }
    if (this.full()) return this.refuseFull();
    if (line.length >= EDITOR_LINE_LEN && this.lines.length >= this.opts.maxLines) return this.refuseFull();
    this.lines[this.row] = line.slice(0, this.col) + ch + line.slice(this.col);
    this.col++;
    this.dirtyRow = true;
    if (this.lines[this.row].length > EDITOR_LINE_LEN) this.wrapCurrent();
  }

  /** The current line is one character too long: move its last word (or the overflow) to the next line. */
  private wrapCurrent(): void {
    const l = this.lines[this.row];
    const idx = l.lastIndexOf(" ", EDITOR_LINE_LEN);
    let head: string;
    let tail: string;
    let skipped: number;
    if (idx <= 0) {
      head = l.slice(0, EDITOR_LINE_LEN);
      tail = l.slice(EDITOR_LINE_LEN);
      skipped = 0;
    } else {
      head = l.slice(0, idx);
      tail = l.slice(idx + 1);
      skipped = 1;
    }
    this.lines[this.row] = head;
    const next = this.lines[this.row + 1];
    if (next !== undefined && next !== "" && tail.length + 1 + next.length <= EDITOR_LINE_LEN) {
      this.lines[this.row + 1] = tail + " " + next;
    } else {
      this.lines.splice(this.row + 1, 0, tail);
    }
    if (this.col > head.length) {
      this.col = this.col - head.length - skipped;
      this.row++;
    }
    this.dirtyAll = true;
  }

  private command(cmd: EditorCommand): EditorOutcome {
    const line = this.lines[this.row];
    switch (cmd) {
      case "save": return "save";
      case "help": this.mode = "help"; this.helpPending = true; return undefined;
      case "redraw": this.needFull = true; return undefined;
      case "toggle": this.insert = !this.insert; return undefined;
      case "up": this.moveRow(-1); return undefined;
      case "down": this.moveRow(1); return undefined;
      case "pgup": this.moveRow(-(EDITOR_WINDOW_ROWS - 1)); return undefined;
      case "pgdn": this.moveRow(EDITOR_WINDOW_ROWS - 1); return undefined;
      case "home": this.col = 0; return undefined;
      case "end": this.col = line.replace(/\s+$/, "").length; return undefined;
      case "left":
        if (this.col > 0) this.col--;
        else if (this.row > 0) { this.row--; this.col = this.lines[this.row].length; }
        return undefined;
      case "right":
        if (this.col < line.length) this.col++;
        else if (this.row < this.lines.length - 1) { this.row++; this.col = 0; }
        return undefined;
      case "wleft": {
        if (this.col <= 0) {
          if (this.row > 0) { this.row--; this.col = this.lines[this.row].length; }
          return undefined;
        }
        let i = this.col - 1;
        while (i > 0 && line[i] === " ") i--;
        while (i > 0 && line[i - 1] !== " ") i--;
        this.col = i;
        return undefined;
      }
      case "wright": {
        if (this.col >= line.length) {
          if (this.row < this.lines.length - 1) { this.row++; this.col = 0; }
          return undefined;
        }
        let i = this.col;
        while (i < line.length && line[i] !== " ") i++;
        while (i < line.length && line[i] === " ") i++;
        this.col = i;
        return undefined;
      }
      case "enter": {
        if (this.lines.length >= this.opts.maxLines || this.full()) { this.refuseFull(); return undefined; }
        const head = line.slice(0, this.col).replace(/\s+$/, "");
        this.lines[this.row] = head;
        this.lines.splice(this.row + 1, 0, line.slice(this.col));
        this.row++;
        this.col = 0;
        this.dirtyAll = true;
        return undefined;
      }
      case "bs":
        if (this.col > 0) {
          this.lines[this.row] = line.slice(0, this.col - 1) + line.slice(this.col);
          this.col--;
          this.dirtyRow = true;
        } else if (this.row > 0) {
          const prev = this.lines[this.row - 1];
          if (prev.length + line.length <= EDITOR_LINE_LEN) {
            this.lines[this.row - 1] = prev + line;
            this.lines.splice(this.row, 1);
          }
          this.row--;
          this.col = prev.length;
          this.dirtyAll = true;
        }
        return undefined;
      case "del":
        if (this.col < line.length) {
          this.lines[this.row] = line.slice(0, this.col) + line.slice(this.col + 1);
          this.dirtyRow = true;
        } else if (this.row < this.lines.length - 1) {
          const next = this.lines[this.row + 1];
          if (line.length + next.length <= EDITOR_LINE_LEN) {
            this.lines[this.row] = line + next;
            this.lines.splice(this.row + 1, 1);
            this.dirtyAll = true;
          }
        }
        return undefined;
      case "delline":
        this.lines.splice(this.row, 1);
        if (this.lines.length === 0) this.lines = [""];
        this.row = Math.min(this.row, this.lines.length - 1);
        this.col = 0;
        this.dirtyAll = true;
        return undefined;
      case "centre": {
        const t = line.trim();
        const pad = Math.max(0, Math.floor((EDITOR_LINE_LEN - t.length) / 2));
        this.lines[this.row] = " ".repeat(pad) + t;
        this.col = Math.min(this.col, this.lines[this.row].length);
        this.dirtyRow = true;
        return undefined;
      }
      case "tab":
        for (let n = 0; n < TAB_WIDTH; n++) this.addChar(" ");
        return undefined;
      case "esc":
        return undefined;
    }
  }

  private moveRow(delta: number): void {
    this.row = Math.max(0, Math.min(this.lines.length - 1, this.row + delta));
    this.col = Math.min(this.col, this.lines[this.row].length);
  }

  private scroll(): void {
    this.col = Math.max(0, Math.min(this.col, this.lines[this.row].length));
    if (this.row < this.top) {
      this.top = this.row;
      this.dirtyAll = true;
    } else if (this.row >= this.top + EDITOR_WINDOW_ROWS) {
      this.top = this.row - EDITOR_WINDOW_ROWS + 1;
      this.dirtyAll = true;
    }
  }

  // ---- drawing ----

  private lineOut(r: number): string {
    const idx = this.top + r;
    return goto(FIRST_ROW + r, 1) + (idx < this.lines.length ? this.lines[idx] : "") + CLEAR_EOL;
  }

  private statusOut(): string {
    const right =
      `Line ${this.row + 1}/${this.lines.length}  ${this.insert ? "INS" : "OVR"}  ` +
      `${Math.max(0, this.opts.maxChars - this.charCount())} left`;
    const leftFull = (this.to ? `To: ${this.to}` : "") + (this.subject ? `  Subject: ${this.subject}` : "");
    const left = Array.from(leftFull).slice(0, Math.max(0, EDITOR_LINE_LEN - right.length - 1)).join("");
    const gap = " ".repeat(Math.max(1, EDITOR_LINE_LEN - Array.from(left).length - right.length));
    return goto(STATUS_ROW, 1) + paint(ROLE.key, left) + gap + paint(ROLE.dim, right) + CLEAR_EOL;
  }

  private noticeOut(): string {
    return goto(NOTICE_ROW, 1) + (this.notice ? paint(ROLE.notice, this.notice) : "") + CLEAR_EOL;
  }

  private cursorOut(): string {
    if (this.mode === "confirm") return goto(NOTICE_ROW, this.notice.length + 1);
    return goto(FIRST_ROW + (this.row - this.top), this.col + 1);
  }

  private draw(): string {
    let out = "";
    if (this.dirtyAll) {
      for (let r = 0; r < EDITOR_WINDOW_ROWS; r++) out += this.lineOut(r);
    } else if (this.dirtyRow) {
      out += this.lineOut(this.row - this.top);
    }
    this.dirtyAll = false;
    this.dirtyRow = false;
    return out + this.statusOut() + this.noticeOut() + this.cursorOut();
  }

  private fullScreen(): string {
    const footer = paint(ROLE.dim, " ^Z Save   ESC ESC Abort   ^O Help   ^K Ins/Ovr   ^Y Delete line   ^B Centre");
    this.dirtyAll = true;
    this.dirtyRow = false;
    return (
      CLEAR_SCREEN +
      goto(1, 1) +
      frame(this.opts.title, this.opts.handle, this.opts.level) +
      goto(FOOTER_ROW, 1) +
      footer +
      this.draw()
    );
  }

  private helpScreen(): string {
    const rows = [
      "FULL SCREEN EDITOR - KEYS",
      "",
      "  Arrow keys, Home, End   Move the cursor      PgUp, PgDn   Page up, page down",
      "  ^E ^X ^S ^D             Up, down, left, right (the WordStar diamond)",
      "  ^A  ^F                  Word left, word right (also Ctrl+Left, Ctrl+Right)",
      "  Enter                   New line             Backspace    Delete to the left",
      "  Delete, ^G              Delete the character under the cursor",
      "  ^Y                      Delete the current line",
      "  ^B                      Centre the current line",
      "  Tab                     Insert six spaces",
      "  Insert, ^K              Switch between insert and overwrite",
      "  ^L                      Redraw the screen",
      "  ^Z                      Save the message and finish",
      "  ESC ESC                 Abort (you are asked first)",
      "",
      "Press any key to return to the editor.",
    ];
    return CLEAR_SCREEN + goto(1, 1) + rows.join("\r\n");
  }
}
