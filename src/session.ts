// One Session per connected WebSocket.
//
// Milestone 3 added real login/auth. Milestone 4 added new-user
// registration. Milestone 5 added account management. Then: "/" (verbose
// menu toggle), "B" (Message Boards), "C" (Chat request), "E" (Private
// Messages), "F" (Feedback to sysop), "H"/"?" (Help), "I" (About this
// BBS) plus the login-time disclaimer, "S" (System Stats), "L" (List
// members), "N" (News, also shown once a day at login), "T" (Time
// online), "V" (Version). Then terminal-escape hardening (see
// textSafety.ts), login brute-force protection and a registration abuse
// limit (see db.ts). Then input size limits (see limits.ts). Then "D"
// (Downloads) - file catalogs, browsable and postable, with the actual
// binary transfer handed off to plain HTTP links (see server.ts and
// fileTokens.ts) since xterm.js can only show text. This update: "G"
// (Games) - a generic "game" mode plus the async GameIO input layer (see
// games/engine.ts) so a ported game reads top-to-bottom like the
// original BASIC instead of needing its own hand-written state machine.

import { WebSocket } from "ws";
import { MAIN_MENU_COMMANDS } from "./commands";
import { getVersionScreen } from "./version";
import { stripEscapeSequences, isUnsafeChar, sanitizeForDisplay, sanitizeSingleLine } from "./textSafety";
import { LIMITS } from "./limits";
import { checkRate } from "./rateLimit";
import { BAD_WORD_MESSAGE, containsBadWord } from "./wordFilter";
import { BASE_PATH } from "./config";
import { createDownloadToken, createUploadToken } from "./fileTokens";
import { GameIO } from "./games/engine";
import { GAMES } from "./games/index";
import { BOARDS, boardFor, createScores, formatScore, ScoreStore } from "./scores";
import { createStore as createEmberStore, EmberStore } from "./ember/store";
import { FullScreenEditor, EDITOR_LINE_LEN } from "./editor";
import { orderThreads, quoteText, replySubject } from "./threads";
import { headingFor } from "./areas";
import { frame, loginScreen, paint, ROLE, rule, stripSgr, visibleWidth } from "./screen";
import {
  findUserByHandle,
  verifyPassword,
  recordLoginAttempt,
  isLoginBlocked,
  isRegistrationBlocked,
  createUser,
  updatePassword,
  setColour,
  setEditor,
  updateHandle,
  updateLastLogin,
  getUserById,
  getSysopUser,
  getDb,
  listBoardsForLevel,
  countNewPostsByBoard,
  countNewFilesByCatalog,
  listLastCallers,
  listPostsForBoard,
  createPost,
  CREDITS_PER_POST,
  listInboxForUser,
  countUnread,
  markMessageRead,
  sendPrivateMessage,
  getSystemText,
  getNewsForLevel,
  getSystemStats,
  listMembers,
  MEMBER_LIST_LIMIT,
  SYSTEM_TEXT_ABOUT,
  SYSTEM_TEXT_DISCLAIMER,
  listCatalogsForLevel,
  listFilesForCatalog,
  UserRecord,
  Board,
  Post,
  PrivateMessage,
  Catalog,
  FileRecord,
} from "./db";
import {
  registerSession,
  unregisterSession,
  findAvailableSysop,
  countOnlineSessions,
  isOnline,
  ChatParticipant,
} from "./sessions";

type SessionMode =
  | "login_handle"
  | "login_password"
  | "confirm_register"
  | "register_password"
  | "register_password_confirm"
  | "register_realname"
  | "register_email"
  | "menu"
  | "account_menu"
  | "account_current_password"
  | "account_new_password"
  | "account_confirm_new_password"
  | "account_new_handle"
  | "boards_menu"
  | "board_view"
  | "board_read"
  | "board_quote_ask"
  | "board_post_subject"
  | "board_post_body"
  | "chat"
  | "mail_menu"
  | "mail_compose_to"
  | "mail_compose_body"
  | "feedback_body"
  | "catalogs_menu"
  | "catalog_view"
  | "catalog_post_description"
  | "games_menu"
  | "scores_menu"
  | "game"
  | "editor";

// Per-CONNECTION speed bump only (mirrors the original's 3-strikes
// lockout, the TR variable). It is NOT the real defense - reconnecting
// resets it. The persistent limits that survive reconnecting live in
// db.ts (isLoginBlocked).
const MAX_LOGIN_ATTEMPTS = 3;
const HANDLE_PATTERN = /^[A-Za-z0-9_]{3,16}$/;
// Applies to choosing or changing a password only. Logging in never checks length, so an existing shorter
// password keeps working until its owner changes it. (Raised from 4 to 8 after the Dec 2026 security test.)
const MIN_PASSWORD_LENGTH = 8;
// Deliberately loose - this catches obvious typos ("foo", "foo@bar"), not
// real deliverability. No email is ever actually sent by this app (no
// SMTP is configured) - the field is stored for the sysop's reference,
// not verified.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Shown when the registration limit trips. Generic on purpose: it doesn't
// say how many accounts exist or what the limit is.
const REGISTRATION_BLOCKED_MESSAGE =
  "\r\nToo many accounts have been created from your address recently. " +
  "Please try again later.\r\n";

/** Formats a millisecond duration as HH:MM:SS (hours may exceed 2 digits
 *  for very long sessions). Negative input is clamped to zero. */
function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

/** Formats a byte count for "D - Downloads" file listings (e.g. "482 B",
 *  "12.3 KB", "4.1 MB"). */
function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The file catalogue lists two files side by side. Each column is 40 characters wide; a cell is a 3-digit number,
 *  ") ", then up to 34 characters of text (longer text is cut with an ellipsis; "?N" shows it in full). */
const FILE_CELL_WIDTH = 40;
const FILE_CELL_TEXT = 34;

export class Session implements ChatParticipant {
  private ws: WebSocket;
  private ip: string; // caller's address, for persistent login/registration limiting
  private origin: string; // scheme://host for this connection - used to build D's download/upload links
  private mode: SessionMode = "login_handle";
  private lineBuffer = "";
  private pendingHandle = "";
  private pendingPassword = "";
  private pendingRealName = ""; // held between the real-name and email registration steps
  private failedAttempts = 0;
  private verboseMenu = true; // toggled by the "/" command
  private loggedOnAt?: Date; // set in completeLogin(); used by "T"
  // Full-screen editor (1.1): the open editor and what its text is for.
  private editor?: FullScreenEditor;
  private editorKind: "post" | "mail" | "feedback" = "post";
  private scanSince: string | null = null; // previous last_login_at, for new-scan and "(N new)"

  // Message Boards state
  private boardsList: Board[] = [];
  private currentBoard?: Board;
  private postsList: Post[] = [];
  private postDepth = new Map<number, number>(); // post id -> 0 (topic) or 1 (reply), for the list indent
  private readingPost?: Post; // the message just read, for the R / N / Q prompt
  private replyTarget?: Post; // the message a reply is being started for (between R and the quote question)
  private pendingParentId: number | null = null; // the post a reply in progress answers
  private pendingSubject = "";
  private postBodyLines: string[] = [];

  // Private Messages / Feedback state (Feedback reuses these fields)
  private inboxList: PrivateMessage[] = [];
  private pendingRecipientId = 0;
  private pendingRecipientHandle = "";
  private mailBodyLines: string[] = [];

  // Downloads ("D") state
  private catalogsList: Catalog[] = [];
  private currentCatalog?: Catalog;
  private filesList: FileRecord[] = [];

  // Games ("G") state - see games/engine.ts. Only ever one game active at
  // a time per session, matching the original (a game replaced the whole
  // running program via chain-load; here it just takes over this mode).
  private currentGameIO?: GameIO;

  // True once the caller has been told the message body is full, so the
  // notice is shown once per message rather than once per extra line
  // (a big paste could otherwise produce dozens of identical notices).
  // Reset whenever a new body starts.
  private bodyFullNoticeShown = false;

  // True once a refusal bell has been sent for the CURRENT chunk of
  // input. A big paste past a line's limit would otherwise send one bell
  // reply per rejected character (a 60,000-character paste = 60,000
  // replies). Reset at the start of every handleInput() call, so a caller
  // gets one bell per keystroke/paste, not one per character.
  private refusalBellSent = false;

  // Chat state (ChatParticipant interface)
  public inChat = false;
  private chatPartner?: ChatParticipant;

  public securityLevel = 0;
  public handle = "";
  public user?: UserRecord;

  constructor(ws: WebSocket, ip = "unknown", origin = "") {
    this.ws = ws;
    this.ip = ip;
    this.origin = origin;
  }

  // Colour setting of the logged-in member (users.colour). On until a member who has turned it off
  // logs in, so the login screens always show colour. When off, EVERY byte sent passes through
  // stripSgr() in send() below - the one choke point that covers menus, games and everything else.
  private colourOn = true;

  private send(text: string): void {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(this.colourOn ? text : stripSgr(text));
    }
  }

  start(): void {
    this.send(loginScreen());
    this.promptHandle();
  }

  /** Called by server.ts when the WebSocket closes, so a disconnected
   *  session stops being discoverable for chat requests. */
  disconnect(): void {
    unregisterSession(this);
  }

  /** True once the caller has logged in. The idle timeout is stricter before
   *  login (see idle.ts), so server.ts needs to know which applies. */
  get loggedIn(): boolean {
    return this.user !== undefined;
  }

  /** Called by server.ts shortly before an idle logoff. */
  idleWarning(secondsLeft: number): void {
    this.send(
      "\r\n\r\n" +
        paint(
          ROLE.notice,
          `*** Are you still there? You will be logged off in ${secondsLeft} ` +
            `second${secondsLeft === 1 ? "" : "s"} unless you press a key. ***`
        ) +
        "\r\n"
    );
  }

  /** Called by server.ts when the idle limit is reached; server.ts then
   *  closes the connection. */
  idleLogoff(): void {
    this.send("\r\n\r\nUser fell asleep at keyboard!\r\n\r\nGoodbye!\r\n");
  }

  /** Entry point for every raw chunk of data the WebSocket receives.
   *  INPUT-SIDE HARDENING happens here first: whole escape sequences
   *  (arrow keys, pasted terminal codes, etc.) are removed before any
   *  character is processed - see textSafety.ts. */
  handleInput(raw: string): void {
    // The full-screen editor needs the arrow keys, so it gets the raw chunk. It does its own strict
    // parsing (see editor.ts) and lets nothing but printable text through.
    if (this.mode === "editor") {
      this.handleEditorInput(raw);
      return;
    }
    this.refusalBellSent = false;
    for (const ch of stripEscapeSequences(raw)) {
      this.handleChar(ch);
    }
  }

  private promptHandle(): void {
    this.lineBuffer = "";
    this.send("Handle: ");
  }

  private promptPassword(prompt = "Password: "): void {
    this.lineBuffer = "";
    this.send(prompt);
  }

  /** Sends a plain (non-masked) prompt and resets the line buffer. Any
   *  code path that starts collecting a NEW line of input must go through
   *  one of these prompt* helpers (or explicitly reset lineBuffer itself) -
   *  a recurring bug class (see project roadmap) is exactly a missed
   *  reset here. */
  private promptPlain(text: string): void {
    this.lineBuffer = "";
    this.send(text);
  }

  /** Resets the buffer with no visible prompt - used for the silent
   *  line-by-line continuation of multi-line body entry, and for any
   *  "show a screen and wait for input" method that doesn't go through
   *  promptPlain/promptPassword for its final prompt line. */
  private resetBuffer(): void {
    this.lineBuffer = "";
  }

  /** The longest line the current input mode will accept (see
   *  limits.ts for the reasoning behind each number). Characters typed
   *  or pasted beyond it are ignored. Only line-buffered modes matter
   *  here; the single-keystroke menus take one character at a time. */
  private maxLineLength(): number {
    switch (this.mode) {
      case "login_handle":
      case "account_new_handle":
      case "mail_compose_to":
        return LIMITS.LINE_HANDLE;
      case "login_password":
      case "register_password":
      case "register_password_confirm":
      case "account_current_password":
      case "account_new_password":
      case "account_confirm_new_password":
        return LIMITS.LINE_PASSWORD;
      case "confirm_register":
      case "boards_menu":
      case "board_view":
      case "board_read":
      case "board_quote_ask":
      case "mail_menu":
      case "catalogs_menu":
      case "catalog_view":
      case "games_menu":
      case "scores_menu":
        return LIMITS.LINE_SHORT;
      case "register_realname":
        return LIMITS.LINE_REALNAME;
      case "register_email":
        return LIMITS.LINE_EMAIL;
      case "board_post_subject":
        return LIMITS.LINE_SUBJECT;
      case "catalog_post_description":
        return LIMITS.LINE_FILE_DESCRIPTION;
      default:
        // board_post_body, mail_compose_body, feedback_body, chat
        return LIMITS.LINE_TEXT;
    }
  }

  /**
   * Adds one line to a message body unless the body is full (too many
   * lines, or too many characters overall). When full, the caller is told
   * ONCE per message and can still finish by typing "." (that check
   * happens before this is ever called). Shared by board posts, private
   * messages, and feedback so the limits can't drift apart.
   */
  private addBodyLine(lines: string[], line: string): void {
    const charsSoFar = lines.reduce((total, l) => total + l.length + 1, 0);
    const full =
      lines.length >= LIMITS.BODY_LINES || charsSoFar + line.length + 1 > LIMITS.BODY_CHARS;

    if (full) {
      if (!this.bodyFullNoticeShown) {
        this.bodyFullNoticeShown = true;
        this.send("(message is full - type . on its own line to finish)\r\n");
      }
      return;
    }
    lines.push(line);
  }

  private handleChar(ch: string): void {
    // Single-keystroke menus: no control character means anything here
    // (Enter is already ignored; backspace and friends used to fall
    // through as an "Unknown command"), so drop them all.
    if (this.mode === "menu") {
      if (isUnsafeChar(ch)) return;
      this.handleMenuChar(ch);
      return;
    }
    if (this.mode === "account_menu") {
      if (isUnsafeChar(ch)) return;
      this.handleAccountMenuChar(ch);
      return;
    }

    // Every other mode is line-buffered with backspace support, and
    // (for password-entry modes) masked echo.
    if (ch === "\r" || ch === "\n") {
      this.send("\r\n");
      this.submitLine();
      return;
    }
    if (ch === "\u007F" || ch === "\b") {
      if (this.lineBuffer.length > 0) {
        this.lineBuffer = this.lineBuffer.slice(0, -1);
        this.send("\b \b");
      }
      return;
    }
    // INPUT-SIDE HARDENING: drop any other control/escape/bidi character
    // (this replaces the old "< 0x20" check, which missed DEL-range C1
    // controls like U+009B and the Unicode direction overrides).
    if (isUnsafeChar(ch)) return;

    // INPUT SIZE LIMIT: a line already at this mode's maximum accepts no
    // more characters. A bell (which we send, so it's safe) tells the
    // caller their keystroke was refused rather than silently vanishing.
    if (this.lineBuffer.length >= this.maxLineLength()) {
      if (!this.refusalBellSent) {
        this.refusalBellSent = true;
        this.send("\u0007");
      }
      return;
    }

    this.lineBuffer += ch;
    const masked =
      this.mode === "login_password" ||
      this.mode === "register_password" ||
      this.mode === "register_password_confirm" ||
      this.mode === "account_current_password" ||
      this.mode === "account_new_password" ||
      this.mode === "account_confirm_new_password";
    this.send(masked ? "*" : ch);
  }

  private submitLine(): void {
    switch (this.mode) {
      case "login_handle":
        this.submitLoginHandle();
        return;
      case "login_password":
        this.submitLoginPassword();
        return;
      case "confirm_register":
        this.submitConfirmRegister();
        return;
      case "register_password":
        this.submitRegisterPassword();
        return;
      case "register_password_confirm":
        this.submitRegisterPasswordConfirm();
        return;
      case "register_realname":
        this.submitRegisterRealName();
        return;
      case "register_email":
        this.submitRegisterEmail();
        return;
      case "account_current_password":
        this.submitAccountCurrentPassword();
        return;
      case "account_new_password":
        this.submitAccountNewPassword();
        return;
      case "account_confirm_new_password":
        this.submitAccountConfirmNewPassword();
        return;
      case "account_new_handle":
        this.submitAccountNewHandle();
        return;
      case "boards_menu":
        this.submitBoardsMenu();
        return;
      case "board_view":
        this.submitBoardView();
        return;
      case "board_read":
        this.submitBoardRead();
        return;
      case "board_quote_ask":
        this.submitBoardQuoteAsk();
        return;
      case "board_post_subject":
        this.submitBoardPostSubject();
        return;
      case "board_post_body":
        this.submitBoardPostBody();
        return;
      case "chat":
        this.submitChatLine();
        return;
      case "mail_menu":
        this.submitMailMenu();
        return;
      case "mail_compose_to":
        this.submitMailComposeTo();
        return;
      case "mail_compose_body":
        this.submitMailComposeBody();
        return;
      case "feedback_body":
        this.submitFeedbackBody();
        return;
      case "catalogs_menu":
        this.submitCatalogsMenu();
        return;
      case "catalog_view":
        this.submitCatalogView();
        return;
      case "catalog_post_description":
        this.submitCatalogPostDescription();
        return;
      case "games_menu":
        this.submitGamesMenu();
        return;
      case "scores_menu":
        this.submitScoresMenu();
        return;
      case "game":
        this.currentGameIO?.submitLine(this.lineBuffer);
        this.resetBuffer();
        return;
      case "editor":
        return; // the editor takes raw input (see handleInput)
    }
  }

  // ---- full-screen editor ----

  private wantsFullScreenEditor(): boolean {
    return this.user?.editor === 1;
  }

  private startEditor(
    kind: "post" | "mail" | "feedback",
    title: string,
    to: string,
    subject = "",
    initial = ""
  ): void {
    this.editor = new FullScreenEditor({
      initial,
      title,
      handle: this.handle,
      level: `Level ${this.securityLevel}`,
      to,
      subject,
      maxLines: LIMITS.BODY_LINES,
      maxChars: LIMITS.BODY_CHARS,
    });
    this.editorKind = kind;
    this.mode = "editor";
    this.resetBuffer();
    this.send(this.editor.start());
  }

  private handleEditorInput(raw: string): void {
    const ed = this.editor;
    if (!ed) {
      this.mode = "menu";
      this.showMainMenu();
      return;
    }
    const { out, outcome } = ed.feed(raw);
    if (out) this.send(out);

    if (outcome === "abort") {
      this.send(ed.finish());
      this.editor = undefined;
      if (this.editorKind === "post") {
        this.pendingSubject = "";
        this.pendingParentId = null;
        this.mode = "board_view";
        this.showBoardView();
      } else if (this.editorKind === "mail") {
        this.cancelMail();
      } else {
        this.cancelFeedback();
      }
      return;
    }

    if (outcome === "save") {
      const body = ed.text();
      if (this.editorKind === "post") {
        // The same word check the line editor applies to each line as it is typed.
        const lines = body.split("\n");
        const bad = lines.findIndex((l) => containsBadWord(l));
        if (bad >= 0) {
          this.send(ed.refuse(bad, `Line ${bad + 1} has a word that is not allowed. Reword it, then press ^Z.`));
          return;
        }
      }
      this.send(ed.finish());
      this.editor = undefined;
      if (this.editorKind === "post") this.completeBoardPost(body);
      else if (this.editorKind === "mail") this.completeMail(body);
      else this.completeFeedback(body);
    }
  }

  // ---- login ----

  private submitLoginHandle(): void {
    const handle = this.lineBuffer.trim();
    if (!handle) {
      this.promptHandle();
      return;
    }

    const existing = findUserByHandle(handle);
    if (existing) {
      this.pendingHandle = handle;
      this.mode = "login_password";
      this.promptPassword();
      return;
    }

    this.pendingHandle = handle;
    this.mode = "confirm_register";
    this.promptPlain(`No account found for "${handle}". Register as a new user? (Y/N): `);
  }

  private submitLoginPassword(): void {
    // PERSISTENT brute-force limits come first, before the slow bcrypt
    // check: a blocked attempt then costs a couple of indexed queries,
    // not a full password verification. The blocked attempt is
    // deliberately NOT recorded, so hammering a blocked account doesn't
    // extend its own lockout - the window just slides past. The message
    // is generic and identical whether the IP or the handle tripped the
    // limit, and whether or not the account exists.
    if (isLoginBlocked(this.pendingHandle, this.ip)) {
      this.send("\r\n" + paint(ROLE.error, "Too many failed login attempts. Please try again later.") + "\r\n");
      this.ws.close();
      return;
    }

    const password = this.lineBuffer;
    const user = findUserByHandle(this.pendingHandle);
    const ok = !!user && verifyPassword(user, password);
    recordLoginAttempt(this.pendingHandle, ok, this.ip);

    if (ok && user) {
      this.completeLogin(user, `Welcome back, ${user.handle}!`);
      return;
    }

    this.failedAttempts++;
    this.send("\r\n" + paint(ROLE.error, "Invalid handle or password.") + "\r\n");

    if (this.failedAttempts >= MAX_LOGIN_ATTEMPTS) {
      this.send(paint(ROLE.error, "Too many failed attempts. Goodbye.") + "\r\n");
      this.ws.close();
      return;
    }

    this.send(`(attempt ${this.failedAttempts} of ${MAX_LOGIN_ATTEMPTS})\r\n\r\n`);
    this.mode = "login_handle";
    this.promptHandle();
  }

  // ---- registration ----

  private submitConfirmRegister(): void {
    const answer = this.lineBuffer.trim().toUpperCase();
    if (answer === "Y" || answer === "YES") {
      if (!HANDLE_PATTERN.test(this.pendingHandle)) {
        this.send(
          `\r\nSorry, handles must be 3-16 characters, letters/numbers/underscore only.\r\n\r\n`
        );
        this.mode = "login_handle";
        this.promptHandle();
        return;
      }

      // WORD FILTER: a new handle is shown to everyone, so it is checked here
      // (existing handles are not - they keep working).
      if (containsBadWord(this.pendingHandle)) {
        this.send("\r\nSorry, that handle isn't allowed. Please choose another.\r\n\r\n");
        this.mode = "login_handle";
        this.promptHandle();
        return;
      }

      // EARLY registration-limit check: refuse now, before the caller
      // spends time choosing a password they couldn't use. (Re-checked
      // again just before the account is created - see
      // submitRegisterRealName.) Closes the connection so a script can't
      // just keep re-asking.
      if (isRegistrationBlocked(this.ip)) {
        this.send(REGISTRATION_BLOCKED_MESSAGE);
        this.ws.close();
        return;
      }

      this.mode = "register_password";
      this.send("\r\n");
      this.promptPassword("Choose a password: ");
      return;
    }

    this.mode = "login_handle";
    this.send("\r\n");
    this.promptHandle();
  }

  private submitRegisterPassword(): void {
    if (this.lineBuffer.length < MIN_PASSWORD_LENGTH) {
      this.send(`\r\nPassword must be at least ${MIN_PASSWORD_LENGTH} characters.\r\n`);
      this.promptPassword("Choose a password: ");
      return;
    }
    this.pendingPassword = this.lineBuffer;
    this.mode = "register_password_confirm";
    this.send("\r\n");
    this.promptPassword("Confirm password: ");
  }

  private submitRegisterPasswordConfirm(): void {
    if (this.lineBuffer !== this.pendingPassword) {
      this.send("\r\nPasswords didn't match. Let's try again.\r\n\r\n");
      this.pendingPassword = "";
      this.mode = "register_password";
      this.promptPassword("Choose a password: ");
      return;
    }
    this.mode = "register_realname";
    this.send("\r\n");
    this.promptPlain("Real name: ");
  }

  private submitRegisterRealName(): void {
    const realName = this.lineBuffer.trim();
    if (!realName) {
      this.send("\r\nReal name can't be empty.\r\n");
      this.promptPlain("Real name: ");
      return;
    }

    this.pendingRealName = realName;
    this.mode = "register_email";
    this.promptPlain("Email address: ");
  }

  private submitRegisterEmail(): void {
    const email = this.lineBuffer.trim();
    if (!EMAIL_PATTERN.test(email)) {
      this.send("\r\nThat doesn't look like a valid email address.\r\n");
      this.promptPlain("Email address: ");
      return;
    }

    if (findUserByHandle(this.pendingHandle)) {
      this.send(
        `\r\nSorry, "${this.pendingHandle}" was just taken by someone else. Let's start over.\r\n\r\n`
      );
      this.pendingPassword = "";
      this.pendingRealName = "";
      this.mode = "login_handle";
      this.promptHandle();
      return;
    }

    // SECOND registration-limit check, immediately before creating the
    // account. The early check (submitConfirmRegister) alone isn't
    // enough: someone could open many connections that all pass it while
    // the count is still low and then all finish registering. Checking
    // again right before the write (and before the slow password hash
    // inside createUser) closes that.
    if (isRegistrationBlocked(this.ip)) {
      this.pendingPassword = "";
      this.pendingRealName = "";
      this.send(REGISTRATION_BLOCKED_MESSAGE);
      this.ws.close();
      return;
    }

    const user = createUser(
      this.pendingHandle,
      this.pendingPassword,
      this.pendingRealName,
      email,
      this.ip
    );
    this.pendingPassword = "";
    this.pendingRealName = "";
    this.completeLogin(user, `Account created! Welcome, ${user.handle}!`);
  }

  private completeLogin(user: UserRecord, greeting: string): void {
    // Decide "is this their first login today?" BEFORE stamping the new
    // last-login time below - `user` still holds the PREVIOUS
    // last_login_at (null for a brand-new account, so they always see
    // news once). Mirrors the original's line 324 check (skip news when
    // today's date equals your last-logon date). Dates are UTC, matching
    // how every timestamp in the database is stored - so "today" flips at
    // UTC midnight, not the user's local midnight. Acceptable for now.
    const today = new Date().toISOString().slice(0, 10);
    const isFirstLoginToday = !user.last_login_at || user.last_login_at.slice(0, 10) !== today;

    this.user = user;
    this.colourOn = user.colour !== 0;
    this.handle = user.handle;
    this.securityLevel = user.security_level;
    this.loggedOnAt = new Date(); // for "T - Time online"
    this.scanSince = user.last_login_at; // read BEFORE updateLastLogin() below overwrites it
    registerSession(this);
    // Stamp last-login by user ID (survives handle changes). Applies to
    // the immediate login after registering too.
    updateLastLogin(user.id);
    this.send(`\r\n${greeting} (security level ${user.security_level})\r\n`);

    // Login-time disclaimer - mirrors the original's <-INFO file, shown
    // automatically right after login (NOT the same content as "I", see
    // the project roadmap for why those two are easy to confuse).
    // Passed through sanitizeForDisplay(): stored text may contain bare "\n" line
    // breaks (the privacy notice does), which a terminal draws as a staircase unless
    // they are converted to "\r\n". It also strips any control characters.
    this.send(`\r\n${sanitizeForDisplay(getSystemText(SYSTEM_TEXT_DISCLAIMER))}\r\n`);

    const unread = countUnread(user.id);
    if (unread > 0) {
      this.send(
        "\r\n" +
          paint(
            ROLE.notice,
            `You have ${unread} unread private message${unread === 1 ? "" : "s"}! ` +
              `Check "E" at the main menu.`
          ) +
          "\r\n"
      );
    }

    if (isFirstLoginToday) {
      this.showNews();
    }

    this.showNewScan();
    this.showLastCallers(5, false);

    this.mode = "menu";
    this.showMainMenu();
  }

  // ---- main menu ----

  /** The framed section heading, with the member's handle and level on the right once logged in. */
  private head(title: string): string {
    const who = this.user?.handle ?? "";
    return frame(title, who, this.user ? `Level ${this.securityLevel}` : "");
  }

  private showMainMenu(): void {
    if (this.verboseMenu) {
      this.showMainMenuVerbose();
    } else {
      this.showMainMenuCompact();
    }
    this.send("\r\n" + rule() + "\r\n" + paint(ROLE.prompt, "Command>") + " ");
  }

  private showMainMenuVerbose(): void {
    this.send("\r\n" + this.head("MAIN MENU") + "\r\n\r\n");
    // Two columns, listed DOWN the columns (first half on the left, second half on the right), each cell
    // 40 columns wide. Padding is worked out from the plain text so the colour codes cannot throw it off.
    const CELL = 40;
    const cell = (cmd: (typeof MAIN_MENU_COMMANDS)[number] | undefined): string => {
      if (!cmd) return "";
      const locked = this.securityLevel < cmd.minLevel ? "  [locked]" : "";
      const plainLen = 2 + 1 + 2 + cmd.label.length + locked.length;
      return `  ${paint(ROLE.key, cmd.key)}  ${cmd.label}${paint(ROLE.dim, locked)}` + " ".repeat(Math.max(1, CELL - plainLen));
    };
    const rows = Math.ceil(MAIN_MENU_COMMANDS.length / 2);
    for (let r = 0; r < rows; r++) {
      const left = cell(MAIN_MENU_COMMANDS[r]);
      const right = cell(MAIN_MENU_COMMANDS[r + rows]);
      this.send((right ? left + right : left.trimEnd()) + "\r\n");
    }
  }

  private showMainMenuCompact(): void {
    const parts = MAIN_MENU_COMMANDS.map((cmd) => {
      const locked = this.securityLevel < cmd.minLevel;
      return locked ? `${cmd.key}*` : cmd.key;
    });
    this.send(`\r\n[${parts.join(" ")}]  (* = locked, ? = help)\r\n`);
  }

  /** Generated dynamically from MAIN_MENU_COMMANDS rather than a static
   *  seeded text file (the original's <-HELP) - see commands.ts header
   *  comment for why: it stays in sync automatically as commands are
   *  added, renamed, or implemented, with no separate content to
   *  hand-maintain. Simplification vs. the original: "?" showed a
   *  different per-level main-menu description file there; here both
   *  "H" and "?" show this same generated help. */
  private showHelp(): void {
    this.send("\r\n" + this.head("HELP") + "\r\n\r\n");
    for (const cmd of MAIN_MENU_COMMANDS) {
      const locked = this.securityLevel < cmd.minLevel;
      const status = locked
        ? "  [locked]"
        : cmd.implemented
        ? ""
        : "  (not yet implemented)";
      this.send(`  ${paint(ROLE.key, cmd.key)}  ${cmd.label}${paint(ROLE.dim, status)}\r\n      ${cmd.description}\r\n`);
    }
    this.showMainMenu();
  }

  /** Just prints the news (no menu afterward) so it can be used both at
   *  login (where the main menu follows anyway) and by "N" (which adds
   *  its own showMainMenu()). Content is per-security-level - see
   *  db.ts getNewsForLevel(). */
  private showNews(): void {
    this.send(`\r\n${this.head("NEWS")}\r\n\r\n${sanitizeForDisplay(getNewsForLevel(this.securityLevel))}\r\n`);
  }

  /** "T - Time online": date, when you logged on, the current time, and
   *  how long you've been connected. All times are UTC and labeled as
   *  such - the server doesn't know the caller's timezone, and showing
   *  the server's own local time unlabeled would be quietly misleading.
   *  Deliberately omits the original's "free time added" and "time left
   *  on call" (per-security-level session time limits that existed to
   *  ration a single phone line - see commands.ts). */
  private showTimeOnline(): void {
    const now = new Date();
    const logged = this.loggedOnAt ?? now; // defensive: always set after login
    const time = (d: Date) => d.toISOString().slice(11, 19);
    this.send(
      `\r\n${this.head("TIME ONLINE")}\r\n\r\n` +
      `  Today's date:  ${now.toISOString().slice(0, 10)} (UTC)\r\n` +
      `  Logged on at:  ${time(logged)} UTC\r\n` +
      `  Current time:  ${time(now)} UTC\r\n` +
      `  Time online:   ${formatDuration(now.getTime() - logged.getTime())}\r\n`
    );
    this.showMainMenu();
  }

  /** "S - System Stats": live numbers straight from the database plus a
   *  live online-now count from the session registry. See commands.ts
   *  for what the original showed and what this port omits. */
  private showSystemStats(): void {
    const stats = getSystemStats();
    const online = countOnlineSessions();
    this.send(
      `\r\n${this.head("SYSTEM STATS")}\r\n\r\n` +
      `  Users online now:        ${online}\r\n` +
      `  Registered users:        ${stats.totalUsers}\r\n` +
      `  Newest member:           ${stats.newestMember ?? "(none)"}\r\n` +
      `  Total logins (all time): ${stats.totalLogins}\r\n` +
      `  Board messages posted:   ${stats.totalPosts}\r\n` +
      `  Private messages sent:   ${stats.totalPrivateMessages}\r\n` +
      `  Files posted:            ${stats.totalUploads}\r\n` +
      `  File downloads:          ${stats.totalDownloads}\r\n`
    );
    this.showMainMenu();
  }

  /** New-scan, shown at login: what has been posted since the member's previous call
   *  (their last_login_at, a plain date cut-off - there are no per-message read
   *  pointers). Nothing is shown to a brand-new member, who has no earlier call.
   *  Boards and catalogues are limited to what the member's level may read, and
   *  their own posts and files are not counted. Unread private mail has its own
   *  notice in completeLogin(). */
  private showNewScan(): void {
    const since = this.scanSince;
    if (!since) return;
    const uid = this.user!.id;
    const boards = countNewPostsByBoard(this.securityLevel, uid, since);
    const files = countNewFilesByCatalog(this.securityLevel, uid, since);
    const list = (rows: Array<{ name: string; n: number }>) =>
      rows.map((r) => `${sanitizeSingleLine(r.name)} ${r.n}`).join(", ");
    const sum = (rows: Array<{ n: number }>) => rows.reduce((t, r) => t + r.n, 0);

    this.send(`\r\n${this.head("NEW SCAN")}\r\n\r\n`);
    this.send(paint(ROLE.dim, `  Since your last call, ${since.slice(0, 16)} UTC:`) + "\r\n");
    if (boards.length === 0 && files.length === 0) {
      this.send("  Nothing new on the boards or in the file catalogues.\r\n");
      return;
    }
    if (boards.length > 0) {
      this.send(`  Message boards:  ${paint(ROLE.key, String(sum(boards)))} new  (${list(boards)})\r\n`);
    }
    if (files.length > 0) {
      this.send(`  New files:       ${paint(ROLE.key, String(sum(files)))}  (${list(files)})\r\n`);
    }
  }

  /** "K - Last callers" (and a short list at login): the latest successful logins of
   *  OTHER members, handle and UTC time only. Comes from login_attempts, so it holds
   *  at most the last 30 days. */
  private showLastCallers(limit: number, withMenu: boolean): void {
    const callers = listLastCallers(limit, this.user!.id);
    if (callers.length > 0 || withMenu) {
      this.send(`\r\n${this.head("LAST CALLERS")}\r\n\r\n`);
      if (callers.length === 0) {
        this.send("  (no other callers in the last 30 days)\r\n");
      }
      for (const c of callers) {
        const online = isOnline(c.handle) ? paint(ROLE.good, "  (online)") : "";
        this.send(`  ${c.at.slice(0, 16)} UTC   ${sanitizeSingleLine(c.handle)}${online}\r\n`);
      }
    }
    if (withMenu) this.showMainMenu();
  }

  /** "L - List members": handle + last-on date + an "(online)" marker.
   *  Deliberately does NOT show real names or security levels - see the
   *  MemberSummary note in db.ts. Capped at MEMBER_LIST_LIMIT (the
   *  original paginated; see commands.ts). Users who logged in before
   *  last_login_at existed show "-" until their next login. */
  private showMemberList(): void {
    const { members, total } = listMembers(MEMBER_LIST_LIMIT);
    this.send("\r\n" + this.head("MEMBERS") + "\r\n\r\n");
    this.send(`  ${"Handle".padEnd(18)}Last on\r\n`);
    for (const m of members) {
      const lastOn = m.last_login_at ? m.last_login_at.slice(0, 10) : "-";
      const online = isOnline(m.handle) ? "  (online)" : "";
      this.send(`  ${m.handle.padEnd(18)}${lastOn}${online}\r\n`);
    }
    this.send(
      total > members.length
        ? `\r\n  (showing ${members.length} of ${total} members)\r\n`
        : `\r\n  (${total} member${total === 1 ? "" : "s"})\r\n`
    );
    this.showMainMenu();
  }

  private handleMenuChar(ch: string): void {
    const key = ch.trim().toUpperCase();
    if (!key) return; // ignore bare Enter / whitespace-only input at the menu

    this.send(key + "\r\n");

    const cmd = MAIN_MENU_COMMANDS.find((c) => c.key === key);
    if (!cmd) {
      this.send(`Unknown command "${key}".\r\n`);
      this.showMainMenu();
      return;
    }

    if (this.securityLevel < cmd.minLevel) {
      this.send(
        `Sorry, "${cmd.label}" requires security level ${cmd.minLevel}. ` +
        `You are level ${this.securityLevel}.\r\n`
      );
      this.showMainMenu();
      return;
    }

    if (cmd.key === "/") {
      this.verboseMenu = !this.verboseMenu;
      this.send(`Menu display set to ${this.verboseMenu ? "verbose" : "compact"}.\r\n`);
      this.showMainMenu();
      return;
    }

    if (cmd.key === "W") {
      this.mode = "scores_menu";
      this.showScoresMenu();
      return;
    }

    if (cmd.key === "Y") {
      this.mode = "account_menu";
      this.showAccountMenu();
      return;
    }

    if (cmd.key === "B") {
      this.mode = "boards_menu";
      this.showBoardsMenu();
      return;
    }

    if (cmd.key === "D") {
      this.mode = "catalogs_menu";
      this.showCatalogsMenu();
      return;
    }

    if (cmd.key === "G") {
      this.mode = "games_menu";
      this.showGamesMenu();
      return;
    }

    if (cmd.key === "C") {
      this.requestChat();
      return;
    }

    if (cmd.key === "E") {
      this.mode = "mail_menu";
      this.showMailMenu();
      return;
    }

    if (cmd.key === "F") {
      this.startFeedback();
      return;
    }

    if (cmd.key === "H" || cmd.key === "?") {
      this.showHelp();
      return;
    }

    if (cmd.key === "I") {
      this.send(`\r\n${this.head("ABOUT THIS BBS")}\r\n\r\n${sanitizeForDisplay(getSystemText(SYSTEM_TEXT_ABOUT))}\r\n`);
      this.showMainMenu();
      return;
    }

    if (cmd.key === "K") {
      this.showLastCallers(10, true);
      return;
    }

    if (cmd.key === "L") {
      this.showMemberList();
      return;
    }

    if (cmd.key === "N") {
      this.showNews();
      this.showMainMenu();
      return;
    }

    if (cmd.key === "S") {
      this.showSystemStats();
      return;
    }

    if (cmd.key === "T") {
      this.showTimeOnline();
      return;
    }

    if (cmd.key === "V") {
      this.send(getVersionScreen());
      this.showMainMenu();
      return;
    }

    this.send(`--> ${cmd.label} selected. (not implemented yet)\r\n`);
    this.showMainMenu();
  }

  // ---- account management (milestone 5) ----

  private showAccountMenu(): void {
    const u = this.user!;
    this.send(
      `\r\n${this.head("YOUR STATUS")}\r\n\r\n` +
      `Handle:         ${u.handle}\r\n` +
      `Security level: ${u.security_level}\r\n` +
      `Credits:        ${u.credits}\r\n` +
      `Real name:      ${u.real_name ? sanitizeForDisplay(u.real_name) : "(not set)"}\r\n` +
      `Email:          ${u.email ? sanitizeForDisplay(u.email) : "(not set)"}\r\n\r\n` +
      `  P  Change password\r\n` +
      `  H  Change handle\r\n` +
      `  C  Colour: ${this.colourOn ? "ON" : "OFF"} (switch ${this.colourOn ? "off" : "on"})\r\n` +
      `  E  Editor: ${this.wantsFullScreenEditor() ? "FULL SCREEN" : "LINE"} (switch to ${this.wantsFullScreenEditor() ? "line" : "full screen"})\r\n` +
      `  Q  Back to main menu\r\n\r\n` +
      `Account> `
    );
  }

  private handleAccountMenuChar(ch: string): void {
    const key = ch.trim().toUpperCase();
    if (!key) return;

    this.send(key + "\r\n");

    switch (key) {
      case "P":
        this.mode = "account_current_password";
        this.promptPassword("Current password: ");
        return;
      case "H":
        this.mode = "account_new_handle";
        this.promptPlain("New handle: ");
        return;
      case "C":
        this.colourOn = !this.colourOn;
        setColour(this.user!.id, this.colourOn);
        this.user = { ...this.user!, colour: this.colourOn ? 1 : 0 };
        this.send(`Colour is now ${this.colourOn ? paint(ROLE.good, "ON") : "OFF"}.\r\n`);
        this.showAccountMenu();
        return;
      case "E": {
        const on = !this.wantsFullScreenEditor();
        setEditor(this.user!.id, on);
        this.user = { ...this.user!, editor: on ? 1 : 0 };
        this.send(
          `Messages are now written with the ${on ? paint(ROLE.good, "FULL SCREEN") : "LINE"} editor.\r\n`
        );
        this.showAccountMenu();
        return;
      }
      case "Q":
        this.mode = "menu";
        this.showMainMenu();
        return;
      default:
        this.send(`Unknown option "${key}".\r\n`);
        this.showAccountMenu();
        return;
    }
  }

  private submitAccountCurrentPassword(): void {
    const ok = verifyPassword(this.user!, this.lineBuffer);
    if (!ok) {
      this.send("\r\nIncorrect password.\r\n");
      this.mode = "account_menu";
      this.showAccountMenu();
      return;
    }
    this.mode = "account_new_password";
    this.send("\r\n");
    this.promptPassword("New password: ");
  }

  private submitAccountNewPassword(): void {
    if (this.lineBuffer.length < MIN_PASSWORD_LENGTH) {
      this.send(`\r\nPassword must be at least ${MIN_PASSWORD_LENGTH} characters.\r\n`);
      this.promptPassword("New password: ");
      return;
    }
    this.pendingPassword = this.lineBuffer;
    this.mode = "account_confirm_new_password";
    this.send("\r\n");
    this.promptPassword("Confirm new password: ");
  }

  private submitAccountConfirmNewPassword(): void {
    if (this.lineBuffer !== this.pendingPassword) {
      this.send("\r\nPasswords didn't match. Let's try again.\r\n\r\n");
      this.pendingPassword = "";
      this.mode = "account_new_password";
      this.promptPassword("New password: ");
      return;
    }

    updatePassword(this.user!.id, this.pendingPassword);
    this.pendingPassword = "";
    this.send("\r\nPassword changed.\r\n");
    this.mode = "account_menu";
    this.showAccountMenu();
  }

  private submitAccountNewHandle(): void {
    const newHandle = this.lineBuffer.trim();

    if (!HANDLE_PATTERN.test(newHandle)) {
      this.send(
        `\r\nSorry, handles must be 3-16 characters, letters/numbers/underscore only.\r\n`
      );
      this.promptPlain("New handle: ");
      return;
    }

    if (containsBadWord(newHandle)) {
      this.send("\r\nSorry, that handle isn't allowed. Please choose another.\r\n");
      this.promptPlain("New handle: ");
      return;
    }

    const existing = findUserByHandle(newHandle);
    if (existing && existing.id !== this.user!.id) {
      this.send(`\r\nSorry, "${newHandle}" is already taken.\r\n`);
      this.promptPlain("New handle: ");
      return;
    }

    // Keep the chat registry keyed by the CURRENT handle - unregister
    // under the old handle before changing it, then re-register under
    // the new one, so a stale/duplicate registry entry can't linger.
    unregisterSession(this);
    const updated = updateHandle(this.user!.id, newHandle);
    this.user = updated;
    this.handle = updated.handle;
    registerSession(this);

    this.send(`\r\nHandle changed to "${updated.handle}".\r\n`);
    this.mode = "account_menu";
    this.showAccountMenu();
  }

  // ---- message boards ----

  private showBoardsMenu(): void {
    this.boardsList = listBoardsForLevel(this.securityLevel);
    this.send("\r\n" + this.head("MESSAGE BOARDS") + "\r\n\r\n");
    if (this.boardsList.length === 0) {
      this.send("(no boards available to you yet)\r\n");
    } else {
      const fresh = new Map<number, number>();
      if (this.scanSince) {
        for (const r of countNewPostsByBoard(this.securityLevel, this.user!.id, this.scanSince)) {
          fresh.set(r.board_id, r.n);
        }
      }
      // When the sysop has set up categories the boards are listed under a heading for each; the numbers
      // still run straight through the whole list, so a caller just types the number they see.
      const grouped = this.boardsList.some((b) => b.category_name);
      this.boardsList.forEach((b, i) => {
        this.send(this.categoryHeading(this.boardsList, i));
        const n = fresh.get(b.id);
        this.send(`${grouped ? "    " : "  "}${i + 1}) ${b.name}${n ? paint(ROLE.notice, `  (${n} new)`) : ""}\r\n`);
      });
    }
    this.promptPlain("\r\nEnter a board number, or Q to return to the main menu: ");
  }

  private submitBoardsMenu(): void {
    const input = this.lineBuffer.trim();
    const upper = input.toUpperCase();

    if (upper === "Q" || upper === "QUIT") {
      this.mode = "menu";
      this.showMainMenu();
      return;
    }

    const index = parseInt(input, 10);
    if (!Number.isFinite(index) || index < 1 || index > this.boardsList.length) {
      this.send("Invalid selection.\r\n");
      this.showBoardsMenu();
      return;
    }

    this.currentBoard = this.boardsList[index - 1];
    this.mode = "board_view";
    this.showBoardView();
  }

  private showBoardView(): void {
    const board = this.currentBoard!;
    const ordered = orderThreads(listPostsForBoard(board.id));
    this.postsList = ordered.map((o) => o.post);
    this.postDepth = new Map(ordered.map((o) => [o.post.id, o.depth] as [number, number]));

    this.send(`\r\n${this.head(sanitizeSingleLine(board.name))}\r\n`);
    if (this.postsList.length === 0) {
      this.send("(no messages yet)\r\n");
    } else {
      this.postsList.forEach((p, i) => {
        const date = p.created_at.slice(0, 10);
        const isNew =
          this.scanSince !== null && p.created_at > this.scanSince && p.author_id !== this.user!.id;
        this.send(
          `  ${i + 1}) ${"  ".repeat(this.postDepth.get(p.id) ?? 0)}${sanitizeForDisplay(p.subject)}  ` +
          `(${sanitizeForDisplay(p.author_handle)}, ${date})` +
          `${isNew ? paint(ROLE.notice, "  [new]") : ""}\r\n`
        );
      });
    }

    const canPost = this.securityLevel >= board.post_level;
    this.send(
      `\r\n  #  Read message #\r\n` +
      `  L  Re-list messages\r\n` +
      (canPost
        ? `  P  Post a new message\r\n`
        : `  P  Post a new message  [locked - requires level ${board.post_level}]\r\n`) +
      `  Q  Back to board list\r\n\r\n` +
      `Board> `
    );
    // See the project roadmap's "recurring bug class" note - this prompt
    // is built as one big send() rather than via promptPlain(), so the
    // buffer reset has to happen explicitly here.
    this.resetBuffer();
  }

  private submitBoardView(): void {
    const input = this.lineBuffer.trim();
    const upper = input.toUpperCase();

    if (upper === "Q" || upper === "QUIT") {
      this.mode = "boards_menu";
      this.showBoardsMenu();
      return;
    }
    if (upper === "L") {
      this.showBoardView();
      return;
    }
    if (upper === "P") {
      const board = this.currentBoard!;
      if (this.securityLevel < board.post_level) {
        this.send(
          `Sorry, posting here requires security level ${board.post_level}. ` +
          `You are level ${this.securityLevel}.\r\n`
        );
        this.showBoardView();
        return;
      }
      const limit = checkRate("post", this.user!.id, this.securityLevel);
      if (!limit.ok) {
        this.send(`\r\n${limit.message}\r\n`);
        this.showBoardView();
        return;
      }
      this.pendingParentId = null; // a new topic, not a reply
      this.mode = "board_post_subject";
      this.promptPlain("Subject: ");
      return;
    }

    const index = parseInt(input, 10);
    if (!Number.isFinite(index) || index < 1 || index > this.postsList.length) {
      this.send("Invalid selection.\r\n");
      this.showBoardView();
      return;
    }

    // OUTPUT-SIDE HARDENING: stored user text is cleaned again on the
    // way out (defense in depth - see textSafety.ts). This also converts
    // the body's "\n" line breaks to "\r\n" so multi-line messages line
    // up at the left edge instead of stair-stepping.
    this.showPost(this.postsList[index - 1]);
  }

  /** Shows one message, then the R / N / Q prompt. */
  private showPost(post: Post): void {
    const parent = post.parent_id ? this.postsList.find((p) => p.id === post.parent_id) : undefined;
    const inReplyTo = parent
      ? `In reply to: ${sanitizeForDisplay(parent.author_handle)}, "${sanitizeForDisplay(parent.subject)}"\r\n`
      : "";
    this.send(
      `\r\n--- ${sanitizeForDisplay(post.subject)} ---\r\n` +
      `From: ${sanitizeForDisplay(post.author_handle)}   Date: ${post.created_at.slice(0, 10)}\r\n` +
      inReplyTo +
      `\r\n${sanitizeForDisplay(post.body)}\r\n`
    );
    this.readingPost = post;
    this.mode = "board_read";
    this.promptRead();
  }

  private promptRead(): void {
    this.promptPlain("\r\n  R  Reply    N  Next message in this topic    Q  Back to the list\r\n\r\nRead> ");
  }

  private submitBoardRead(): void {
    const key = this.lineBuffer.trim().toUpperCase();
    const post = this.readingPost;
    const board = this.currentBoard;
    if (!post || !board || key === "Q" || key === "QUIT" || key === "") {
      this.mode = "board_view";
      this.showBoardView();
      return;
    }

    if (key === "N") {
      const at = this.postsList.findIndex((p) => p.id === post.id);
      const next = this.postsList.slice(at + 1).find((p) => p.thread_id === post.thread_id);
      if (!next) {
        this.send("\r\n(that is the last message in this topic)\r\n");
        this.promptRead();
        return;
      }
      this.showPost(next);
      return;
    }

    if (key === "R") {
      if (this.securityLevel < board.post_level) {
        this.send(
          `\r\nSorry, replying here requires security level ${board.post_level}. ` +
          `You are level ${this.securityLevel}.\r\n`
        );
        this.promptRead();
        return;
      }
      const limit = checkRate("post", this.user!.id, this.securityLevel);
      if (!limit.ok) {
        this.send(`\r\n${limit.message}\r\n`);
        this.promptRead();
        return;
      }
      this.replyTarget = post;
      this.mode = "board_quote_ask";
      this.promptPlain("\r\nQuote the original message? (Y/N) [N]: ");
      return;
    }

    this.send("Invalid selection.\r\n");
    this.promptRead();
  }

  private submitBoardQuoteAsk(): void {
    const post = this.replyTarget;
    this.replyTarget = undefined;
    if (!post || !this.currentBoard) {
      this.mode = "board_view";
      this.showBoardView();
      return;
    }
    this.beginReply(post, this.lineBuffer.trim().toUpperCase().startsWith("Y"));
  }

  /** Starts a reply to `post`, with the original quoted if asked. The subject is locked to "Re: ...".
   *  A quoted line holding a word the filter refuses is replaced, so a reply is never blocked (or the
   *  word re-posted) by what it quotes. */
  private beginReply(post: Post, quote: boolean): void {
    const board = this.currentBoard!;
    this.pendingParentId = post.id;
    this.pendingSubject = replySubject(sanitizeSingleLine(post.subject), LIMITS.LINE_SUBJECT);
    this.bodyFullNoticeShown = false;
    const quoted = quote
      ? quoteText(post.author_handle, post.created_at.slice(0, 10), post.body, EDITOR_LINE_LEN).map((l) =>
          containsBadWord(l) ? "> [removed]" : l
        )
      : [];
    this.postBodyLines = quoted;

    if (this.wantsFullScreenEditor()) {
      this.postBodyLines = [];
      this.startEditor("post", "REPLY", board.name, this.pendingSubject, quoted.join("\n"));
      return;
    }
    this.mode = "board_post_body";
    this.send(`\r\nSubject: ${sanitizeForDisplay(this.pendingSubject)}\r\n`);
    if (quoted.length > 0) {
      this.send(`\r\n${quoted.map((l) => sanitizeSingleLine(l)).join("\r\n")}\r\n`);
    }
    this.send("\r\nEnter your reply. Type a single '.' on its own line to finish.\r\n");
    this.resetBuffer();
  }

  private submitBoardPostSubject(): void {
    const subject = this.lineBuffer.trim();
    if (!subject) {
      this.send("Subject can't be empty.\r\n");
      this.promptPlain("Subject: ");
      return;
    }
    if (containsBadWord(subject)) {
      this.send(`\r\n${BAD_WORD_MESSAGE}\r\n`);
      this.promptPlain("Subject: ");
      return;
    }
    this.pendingSubject = subject;
    this.postBodyLines = [];
    this.bodyFullNoticeShown = false;
    if (this.wantsFullScreenEditor()) {
      this.startEditor("post", "NEW MESSAGE", this.currentBoard!.name, subject);
      return;
    }
    this.mode = "board_post_body";
    this.send("\r\nEnter your message. Type a single '.' on its own line to finish.\r\n");
    this.resetBuffer();
  }

  private submitBoardPostBody(): void {
    if (this.lineBuffer.trim() === ".") {
      this.completeBoardPost(this.postBodyLines.join("\n"));
      return;
    }

    // Each line is checked as it is typed, so a refusal costs one line, not a
    // whole message that was typed out and then rejected at the end.
    if (containsBadWord(this.lineBuffer)) {
      this.send(`${BAD_WORD_MESSAGE} (That line was not added - type it again, reworded.)\r\n`);
      this.resetBuffer();
      return;
    }
    this.addBodyLine(this.postBodyLines, this.lineBuffer);
    this.resetBuffer();
  }

  /** Posts a finished message (from the line editor or the full-screen editor). */
  private completeBoardPost(body: string): void {
    const board = this.currentBoard!;
    // Checked again at the moment of posting (not only when they started
    // typing), so a message composed in two tabs cannot slip past the limit.
    const limit = checkRate("post", this.user!.id, this.securityLevel);
    if (!limit.ok) {
      this.send(`\r\n${limit.message}\r\nYour message was not posted.\r\n`);
      this.pendingSubject = "";
      this.pendingParentId = null;
      this.postBodyLines = [];
      this.mode = "board_view";
      this.showBoardView();
      return;
    }
    createPost(board.id, this.user!.id, this.pendingSubject, body, this.pendingParentId);
    this.pendingParentId = null;

    // Refresh the cached user record so the new credit total shows up
    // immediately (e.g. next time "Your status" is viewed).
    this.user = getUserById(this.user!.id);

    this.send(`\r\nMessage posted! (+${CREDITS_PER_POST} credit)\r\n`);
    this.pendingSubject = "";
    this.postBodyLines = [];
    this.mode = "board_view";
    this.showBoardView();
  }

  // ---- downloads ("D") ----

  private showCatalogsMenu(): void {
    this.catalogsList = listCatalogsForLevel(this.securityLevel);
    this.send("\r\n" + this.head("FILE CATALOGUES") + "\r\n\r\n");
    if (this.catalogsList.length === 0) {
      this.send("(no catalogs available to you yet)\r\n");
    } else {
      const grouped = this.catalogsList.some((c) => c.category_name);
      this.catalogsList.forEach((c, i) => {
        this.send(this.categoryHeading(this.catalogsList, i));
        this.send(`${grouped ? "    " : "  "}${i + 1}) ${sanitizeForDisplay(c.name)}  -  ${sanitizeForDisplay(c.description)}\r\n`);
      });
    }
    this.promptPlain("\r\nEnter a catalog number, or Q to return to the main menu: ");
  }

  /** The category heading to print above list item `i` (see areas.ts headingFor), or "" when it needs none:
   *  a blank line between groups, then the category's name in the heading colour. */
  private categoryHeading(rows: ReadonlyArray<{ category_name?: string | null }>, i: number): string {
    const name = headingFor(rows.map((r) => ({ category_name: r.category_name ?? null })), i);
    if (name === "") return "";
    return `${i === 0 ? "" : "\r\n"}  ${paint(ROLE.heading, sanitizeSingleLine(name))}\r\n`;
  }

  private submitCatalogsMenu(): void {
    const input = this.lineBuffer.trim();
    const upper = input.toUpperCase();

    if (upper === "Q" || upper === "QUIT") {
      this.mode = "menu";
      this.showMainMenu();
      return;
    }

    const index = parseInt(input, 10);
    if (!Number.isFinite(index) || index < 1 || index > this.catalogsList.length) {
      this.send("Invalid selection.\r\n");
      this.showCatalogsMenu();
      return;
    }

    this.currentCatalog = this.catalogsList[index - 1];
    this.mode = "catalog_view";
    this.showCatalogView();
  }

  private showCatalogView(): void {
    const catalog = this.currentCatalog!;
    this.filesList = listFilesForCatalog(catalog.id);

    this.send(`\r\n${this.head(sanitizeSingleLine(catalog.name))}\r\n`);
    if (this.filesList.length === 0) {
      this.send("(no files yet)\r\n");
    } else {
      // Two columns, numbered DOWN each column (the first half of the list on the left, the rest on the right),
      // two lines per file: its name (highlighted) and its description. Size, downloads and uploader are shown by
      // "?N" (see submitCatalogView), as the games menu does for its descriptions.
      const total = this.filesList.length;
      const rows = Math.ceil(total / 2);
      for (let r = 0; r < rows; r++) {
        const left = this.fileCell(r);
        const right = r + rows < total ? this.fileCell(r + rows) : null;
        this.send(this.joinFileCells(left.name, right?.name) + "\r\n");
        this.send(this.joinFileCells(left.desc, right?.desc) + "\r\n");
      }
    }

    this.showCatalogPrompt();
  }

  /** One file in the two-column catalogue: line 1 is its number and highlighted name, line 2 its description. */
  private fileCell(index: number): { name: string; desc: string } {
    const f = this.filesList[index];
    const fit = (text: string): string => {
      const chars = Array.from(sanitizeSingleLine(text));
      return chars.length > FILE_CELL_TEXT ? chars.slice(0, FILE_CELL_TEXT - 1).join("") + "…" : chars.join("");
    };
    return {
      name: `${String(index + 1).padStart(3)}) ${paint(ROLE.heading, fit(f.original_filename))}`,
      desc: `     ${fit(f.description)}`,
    };
  }

  /** Left cell padded to the column width, then the right cell (if there is one). */
  private joinFileCells(left: string, right?: string): string {
    if (right === undefined) return left;
    return left + " ".repeat(Math.max(1, FILE_CELL_WIDTH - visibleWidth(left))) + right;
  }

  /** The catalog's short menu and prompt, WITHOUT the file list. Used after a download or upload link and after
   *  a message, so a long list does not scroll the link off the screen; "L" (or entering the catalog) lists. */
  private showCatalogPrompt(): void {
    const catalog = this.currentCatalog!;
    const canPost = this.securityLevel >= catalog.post_level;
    this.send(
      `\r\n  #  Get a download link for file #\r\n` +
      `  ?# Show the full name, description and details of file #\r\n` +
      `  L  Re-list files\r\n` +
      (canPost
        ? `  P  Post a file\r\n`
        : `  P  Post a file  [locked - requires level ${catalog.post_level}]\r\n`) +
      `  Q  Back to catalog list\r\n\r\n` +
      `Catalog> `
    );
    // See the project roadmap's "recurring bug class" note - this prompt
    // is built as one big send() rather than via promptPlain(), so the
    // buffer reset has to happen explicitly here.
    this.resetBuffer();
  }

  private submitCatalogView(): void {
    const input = this.lineBuffer.trim();
    const upper = input.toUpperCase();

    if (upper === "Q" || upper === "QUIT") {
      this.mode = "catalogs_menu";
      this.showCatalogsMenu();
      return;
    }
    if (upper === "L") {
      this.showCatalogView();
      return;
    }
    if (upper === "P") {
      const catalog = this.currentCatalog!;
      if (this.securityLevel < catalog.post_level) {
        this.send(
          `Sorry, posting here requires security level ${catalog.post_level}. ` +
          `You are level ${this.securityLevel}.\r\n`
        );
        this.showCatalogPrompt();
        return;
      }
      const limit = checkRate("upload", this.user!.id, this.securityLevel);
      if (!limit.ok) {
        this.send(`\r\n${limit.message}\r\n`);
        this.showCatalogPrompt();
        return;
      }
      this.mode = "catalog_post_description";
      this.promptPlain("One-line description of the file: ");
      return;
    }

    // "?5" (or "? 5") shows file 5 in full without making a download link.
    const info = /^\?\s*(\d+)$/.exec(input);
    if (info) {
      const n = parseInt(info[1], 10);
      if (n >= 1 && n <= this.filesList.length) {
        const f = this.filesList[n - 1];
        this.send(
          `\r\n  ${paint(ROLE.heading, sanitizeSingleLine(f.original_filename))}\r\n` +
          `  ${sanitizeSingleLine(f.description)}\r\n` +
          `  ${formatFileSize(f.size_bytes)}, ${f.download_count} download${f.download_count === 1 ? "" : "s"}, ` +
          `posted by ${sanitizeSingleLine(f.uploader_handle)} on ${f.uploaded_at.slice(0, 10)}\r\n`
        );
      } else {
        this.send("\r\nInvalid selection.\r\n");
      }
      this.showCatalogPrompt();
      return;
    }

    const index = parseInt(input, 10);
    if (!Number.isFinite(index) || index < 1 || index > this.filesList.length) {
      this.send("Invalid selection.\r\n");
      this.showCatalogPrompt();
      return;
    }

    const file = this.filesList[index - 1];
    const token = createDownloadToken(file.id, this.user!.id);
    this.send(
      `\r\nOpen this link in your browser to download ` +
      `"${sanitizeForDisplay(file.original_filename)}":\r\n` +
      `${this.origin}${BASE_PATH}/dl/${token}\r\n` +
      `(this link works once and expires in a few minutes)\r\n`
    );
    this.showCatalogPrompt();
  }

  private submitCatalogPostDescription(): void {
    const description = sanitizeSingleLine(this.lineBuffer.trim());
    if (containsBadWord(description)) {
      this.send(`\r\n${BAD_WORD_MESSAGE}\r\n`);
      this.promptPlain("One-line description of the file: ");
      return;
    }
    if (!description) {
      this.send("Description can't be empty.\r\n");
      this.promptPlain("One-line description of the file: ");
      return;
    }

    const catalog = this.currentCatalog!;
    const limit = checkRate("upload", this.user!.id, this.securityLevel);
    if (!limit.ok) {
      this.send(`\r\n${limit.message}\r\n`);
      this.mode = "catalog_view";
      this.showCatalogPrompt();
      return;
    }
    const token = createUploadToken(catalog.id, this.user!.id, description);
    this.send(
      `\r\nOpen this link in your browser to choose and upload your file:\r\n` +
      `${this.origin}${BASE_PATH}/ul/${token}\r\n` +
      `(this link works once and expires in a few minutes - once you've ` +
      `uploaded, use "L" here to see it in the catalog)\r\n`
    );
    this.mode = "catalog_view";
    this.showCatalogPrompt();
  }

  // ---- games ("G") ----

  /** One cell of the two-column games menu: " 5) Depth Charge", or "" past
   *  the end of the list. */
  private gamesMenuCell(index: number): string {
    if (index >= GAMES.length) return "";
    return `${String(index + 1).padStart(2)}) ${GAMES[index].name}`;
  }

  private promptGamesMenu(): void {
    this.promptPlain(
      "\r\nEnter a game number (?N describes game N), or Q to return to the main menu: "
    );
  }

  private showGamesMenu(): void {
    this.send("\r\n" + this.head("GAMES") + "\r\n\r\n");
    if (GAMES.length === 0) {
      this.send("(no games available yet)\r\n");
    } else {
      // Two columns, numbered DOWN each column (the first half of the list
      // on the left, the rest on the right) so the alphabetical order still
      // reads top to bottom. The descriptions no longer fit beside the
      // names, so "?N" shows one on request (see submitGamesMenu).
      const rows = Math.ceil(GAMES.length / 2);
      const columnWidth = 32;
      for (let r = 0; r < rows; r++) {
        const left = this.gamesMenuCell(r);
        const right = this.gamesMenuCell(r + rows);
        this.send((right ? left.padEnd(columnWidth) + right : left) + "\r\n");
      }
    }
    this.promptGamesMenu();
  }

  private submitGamesMenu(): void {
    const input = this.lineBuffer.trim();
    const upper = input.toUpperCase();

    if (upper === "Q" || upper === "QUIT") {
      this.mode = "menu";
      this.showMainMenu();
      return;
    }

    // "?5" (or "? 5") describes game 5 without starting it.
    const info = /^\?\s*(\d+)$/.exec(input);
    if (info) {
      const n = parseInt(info[1], 10);
      if (n >= 1 && n <= GAMES.length) {
        this.send(`\r\n${GAMES[n - 1].name}: ${GAMES[n - 1].description}\r\n`);
      } else {
        this.send("\r\nInvalid selection.\r\n");
      }
      this.promptGamesMenu();
      return;
    }

    const index = parseInt(input, 10);
    if (!Number.isFinite(index) || index < 1 || index > GAMES.length) {
      this.send("Invalid selection.\r\n");
      this.showGamesMenu();
      return;
    }

    this.startGame(GAMES[index - 1]);
  }

  /**
   * Hands control to a game's own async run(io) function - see
   * games/engine.ts for the full design. Session's only job here is
   * plumbing: build the GameIO bound to this session's send(), switch
   * into the generic "game" mode (submitLine() above then just forwards
   * every line to it), and when run() settles (normally or via an
   * uncaught error), return to the GAMES menu (as the original did - with
   * several games listed, dropping the caller back at the main menu after
   * every game would be tedious). A thrown error is caught
   * here rather than left to crash the whole connection - one buggy game
   * should not be able to take down a session.
   */
  private startGame(descriptor: (typeof GAMES)[number]): void {
    const io = new GameIO((text) => this.send(text), this.handle, (key, value) => this.recordGameScore(key, value));
    this.currentGameIO = io;
    this.mode = "game";
    this.resetBuffer();

    descriptor
      .run(io)
      .catch((err) => {
        console.error(`Error in game "${descriptor.name}":`, err);
        this.send("\r\n(Something went wrong in that game - returning to the menu.)\r\n");
      })
      .finally(() => {
        this.currentGameIO = undefined;
        this.mode = "games_menu";
        this.showGamesMenu();
      });
  }

  // ---- high scores ("W") ----

  private scoreStore?: ScoreStore;
  private emberStore?: EmberStore;

  private scores(): ScoreStore {
    return (this.scoreStore ??= createScores(getDb()));
  }

  /** Called by a game (through GameIO.reportScore) with its result. Records it for the logged-in member and
   *  returns a one-line note when it is a new personal best, otherwise null. */
  private recordGameScore(key: string, value: number): string | null {
    if (!this.user) return null;
    const board = boardFor(key);
    if (!board) return null;
    const r = this.scores().record(this.user.id, key, value);
    if (!r.ok || !r.improved) return null;
    const shown = formatScore(board, r.score);
    return (
      "\r\n" +
      paint(
        ROLE.good,
        r.first
          ? `*** Your first ${board.game} high score: ${shown} (rank ${r.rank}) - see W on the main menu ***`
          : `*** New personal best: ${shown} (rank ${r.rank}) ***`
      )
    );
  }

  private promptScoresMenu(): void {
    this.promptPlain("\r\nEnter a number for a game's top 10, E for Emberhold, or Q to return: ");
  }

  /** The overview: one line per game with the best result and who holds it. */
  private showScoresMenu(): void {
    this.send("\r\n" + this.head("HIGH SCORES") + "\r\n\r\n");
    BOARDS.forEach((b, i) => {
      const best = this.scores().top(b.key, 1)[0];
      const num = `${String(i + 1).padStart(2)}) `;
      const label = `${b.game.padEnd(18)} ${b.measure.padEnd(24)} `;
      if (!best) {
        this.send(`  ${paint(ROLE.key, num)}${label}${paint(ROLE.dim, "no scores yet")}\r\n`);
      } else {
        const score = formatScore(b, best.score).padStart(9);
        this.send(`  ${paint(ROLE.key, num)}${label}${score}  ${sanitizeForDisplay(best.handle)}\r\n`);
      }
    });
    this.send(`  ${paint(ROLE.key, " E) ")}${"Emberhold".padEnd(18)} ${"Heroes and Wyrm-slayers".padEnd(24)}\r\n`);
    this.promptScoresMenu();
  }

  private showBoardTop(index: number): void {
    const b = BOARDS[index];
    this.send("\r\n" + this.head(`HIGH SCORES - ${b.game}`) + "\r\n\r\n");
    this.send(`${b.measure} (${b.higherIsBetter ? "highest" : "lowest"} is best)\r\n\r\n`);
    const rows = this.scores().top(b.key, 10);
    if (rows.length === 0) {
      this.send("(no scores yet - be the first!)\r\n");
    } else {
      rows.forEach((r, i) => {
        const mine = this.user && r.userId === this.user.id ? "  <- you" : "";
        this.send(
          `${String(i + 1).padStart(3)}.  ${sanitizeForDisplay(r.handle).padEnd(18)}${formatScore(b, r.score).padStart(11)}   ${r.achievedAt.slice(0, 10)}${paint(ROLE.dim, mine)}\r\n`
        );
      });
    }
  }

  private showEmberStandings(): void {
    const store = (this.emberStore ??= createEmberStore(getDb()));
    this.send("\r\n" + this.head("HIGH SCORES - Emberhold") + "\r\n\r\n");
    const heroes = store.heroList(10);
    this.send("Strongest heroes\r\n\r\n");
    if (heroes.length === 0) {
      this.send("(no heroes yet)\r\n");
    } else {
      heroes.forEach((h, i) => {
        const slays = h.slays > 0 ? `  Wyrm slain x${h.slays}` : "";
        this.send(
          `${String(i + 1).padStart(3)}.  ${sanitizeForDisplay(h.handle).padEnd(18)}level ${String(h.level).padStart(2)}  ${String(h.calling).padEnd(10)}${slays}\r\n`
        );
      });
    }
    const slayers = store.slayers(5);
    this.send("\r\nQuickest Wyrm-slayings\r\n\r\n");
    if (slayers.length === 0) {
      this.send("(the Wyrm has not been slain yet)\r\n");
    } else {
      slayers.forEach((s, i) => {
        this.send(
          `${String(i + 1).padStart(3)}.  ${sanitizeForDisplay(s.handle).padEnd(18)}${String(s.days).padStart(4)} day${s.days === 1 ? "" : "s"}\r\n`
        );
      });
    }
  }

  private submitScoresMenu(): void {
    const input = this.lineBuffer.trim().toUpperCase();

    if (input === "" || input === "Q" || input === "QUIT") {
      this.mode = "menu";
      this.showMainMenu();
      return;
    }
    if (input === "E") {
      this.showEmberStandings();
      this.promptScoresMenu();
      return;
    }
    const n = /^\d{1,2}$/.test(input) ? parseInt(input, 10) : 0;
    if (n < 1 || n > BOARDS.length) {
      this.send("\r\nInvalid selection.\r\n");
      this.promptScoresMenu();
      return;
    }
    this.showBoardTop(n - 1);
    this.promptScoresMenu();
  }

  // ---- private messages ----

  private showMailMenu(): void {
    this.inboxList = listInboxForUser(this.user!.id);
    this.send("\r\n" + this.head("PRIVATE MESSAGES") + "\r\n\r\n");
    if (this.inboxList.length === 0) {
      this.send("(your inbox is empty)\r\n");
    } else {
      this.inboxList.forEach((m, i) => {
        const date = m.created_at.slice(0, 10);
        const unread = m.read_at === null ? "  [new]" : "";
        this.send(`  ${i + 1}) From ${sanitizeForDisplay(m.from_handle)}  (${date})${unread}\r\n`);
      });
    }
    this.send(
      `\r\n  #  Read message #\r\n` +
      `  C  Compose a new message\r\n` +
      `  Q  Back to main menu\r\n\r\n` +
      `Mail> `
    );
    this.resetBuffer();
  }

  private submitMailMenu(): void {
    const input = this.lineBuffer.trim();
    const upper = input.toUpperCase();

    if (upper === "Q" || upper === "QUIT") {
      this.mode = "menu";
      this.showMainMenu();
      return;
    }
    if (upper === "C") {
      const limit = checkRate("message", this.user!.id, this.securityLevel);
      if (!limit.ok) {
        this.send(`\r\n${limit.message}\r\n`);
        this.showMailMenu();
        return;
      }
      this.mode = "mail_compose_to";
      this.promptPlain("To (handle): ");
      return;
    }

    const index = parseInt(input, 10);
    if (!Number.isFinite(index) || index < 1 || index > this.inboxList.length) {
      this.send("Invalid selection.\r\n");
      this.showMailMenu();
      return;
    }

    const message = this.inboxList[index - 1];
    markMessageRead(message.id);
    this.send(
      `\r\n--- Message from ${sanitizeForDisplay(message.from_handle)} ---\r\n` +
      `Date: ${message.created_at.slice(0, 10)}\r\n\r\n` +
      `${sanitizeForDisplay(message.body)}\r\n`
    );
    this.showMailMenu();
  }

  private submitMailComposeTo(): void {
    const recipientHandle = this.lineBuffer.trim();
    if (!recipientHandle) {
      this.mode = "mail_menu";
      this.showMailMenu();
      return;
    }

    const recipient = findUserByHandle(recipientHandle);
    if (!recipient) {
      this.send(`\r\nNo user found with handle "${recipientHandle}".\r\n`);
      this.promptPlain("To (handle): ");
      return;
    }
    if (recipient.id === this.user!.id) {
      this.send("\r\nYou can't send a private message to yourself.\r\n");
      this.promptPlain("To (handle): ");
      return;
    }

    const limit = checkRate("message", this.user!.id, this.securityLevel, recipient.id);
    if (!limit.ok) {
      this.send(`\r\n${limit.message}\r\n`);
      this.promptPlain("To (handle): ");
      return;
    }

    this.pendingRecipientId = recipient.id;
    this.pendingRecipientHandle = recipient.handle;
    this.mailBodyLines = [];
    this.bodyFullNoticeShown = false;
    if (this.wantsFullScreenEditor()) {
      this.startEditor("mail", "PRIVATE MESSAGE", recipient.handle);
      return;
    }
    this.mode = "mail_compose_body";
    this.send(
      `\r\nEnter your message to ${recipient.handle}. ` +
      `Type a single '.' on its own line to finish.\r\n`
    );
    this.resetBuffer();
  }

  private submitMailComposeBody(): void {
    if (this.lineBuffer.trim() === ".") {
      this.completeMail(this.mailBodyLines.join("\n"));
      return;
    }

    this.addBodyLine(this.mailBodyLines, this.lineBuffer);
    this.resetBuffer();
  }

  /** Sends a finished private message (from either editor). */
  private completeMail(body: string): void {
    const limit = checkRate("message", this.user!.id, this.securityLevel, this.pendingRecipientId);
    if (!limit.ok) {
      this.send(`\r\n${limit.message}\r\nYour message was not sent.\r\n`);
      this.cancelMail();
      return;
    }
    sendPrivateMessage(this.user!.id, this.pendingRecipientId, body);
    this.send(`\r\nMessage sent to ${this.pendingRecipientHandle}!\r\n`);
    this.cancelMail();
  }

  /** Forgets a private message in progress and returns to the mail menu. */
  private cancelMail(): void {
    this.pendingRecipientId = 0;
    this.pendingRecipientHandle = "";
    this.mailBodyLines = [];
    this.mode = "mail_menu";
    this.showMailMenu();
  }

  // ---- feedback to sysop ----

  private startFeedback(): void {
    const sysop = getSysopUser();
    if (!sysop) {
      this.send("\r\nSorry, feedback isn't available right now (no sysop account found).\r\n");
      this.showMainMenu();
      return;
    }

    const limit = checkRate("message", this.user!.id, this.securityLevel, sysop.id);
    if (!limit.ok) {
      this.send(`\r\n${limit.message}\r\n`);
      this.showMainMenu();
      return;
    }

    this.pendingRecipientId = sysop.id;
    this.pendingRecipientHandle = sysop.handle;
    this.mailBodyLines = [];
    this.bodyFullNoticeShown = false;
    if (this.wantsFullScreenEditor()) {
      this.startEditor("feedback", "FEEDBACK", sysop.handle);
      return;
    }
    this.mode = "feedback_body";
    this.send(
      `\r\nEnter your feedback for ${sysop.handle}. ` +
      `Type a single '.' on its own line to finish.\r\n`
    );
    this.resetBuffer();
  }

  private submitFeedbackBody(): void {
    if (this.lineBuffer.trim() === ".") {
      this.completeFeedback(this.mailBodyLines.join("\n"));
      return;
    }

    this.addBodyLine(this.mailBodyLines, this.lineBuffer);
    this.resetBuffer();
  }

  /** Sends finished feedback to the sysop (from either editor). */
  private completeFeedback(body: string): void {
    const limit = checkRate("message", this.user!.id, this.securityLevel, this.pendingRecipientId);
    if (!limit.ok) {
      this.send(`\r\n${limit.message}\r\nYour feedback was not sent.\r\n`);
      this.cancelFeedback();
      return;
    }
    sendPrivateMessage(this.user!.id, this.pendingRecipientId, body);
    this.send(`\r\nFeedback sent to ${this.pendingRecipientHandle}. Thank you!\r\n`);
    this.cancelFeedback();
  }

  /** Forgets feedback in progress and returns to the main menu. */
  private cancelFeedback(): void {
    this.pendingRecipientId = 0;
    this.pendingRecipientHandle = "";
    this.mailBodyLines = [];
    this.mode = "menu";
    this.showMainMenu();
  }

  // ---- chat ----

  private requestChat(): void {
    const sysop = findAvailableSysop(this.handle);
    if (!sysop) {
      this.send(
        "\r\nThe sysop isn't available for chat right now. " +
        "Try again later, or leave a note via Feedback (F).\r\n"
      );
      this.showMainMenu();
      return;
    }

    this.chatPartner = sysop;
    this.inChat = true;
    this.mode = "chat";
    sysop.enterChatWith(this);
    this.send(
      `\r\n*** Connected to ${sysop.handle}. Type /quit to leave chat. ***\r\n> `
    );
    this.resetBuffer();
  }

  /** ChatParticipant interface: called on the OTHER session (e.g. the
   *  sysop) when someone requests chat with them - forcibly switches
   *  this session into chat mode too. A known simplification: this
   *  interrupts whatever the target was doing, same as answering a
   *  phone call would have on the original dial-up BBS. */
  enterChatWith(partner: ChatParticipant): void {
    this.chatPartner = partner;
    this.inChat = true;
    this.mode = "chat";
    this.send(
      `\r\n*** ${partner.handle} wants to chat! Type /quit to leave chat. ***\r\n> `
    );
    this.resetBuffer();
  }

  /** ChatParticipant interface: relays a partner's chat line to this
   *  session's terminal. (The line was already sanitized on the sender's
   *  input side; it is cleaned again here as defense in depth, since it
   *  crosses from one user's session into another's terminal.) */
  deliverChatMessage(text: string): void {
    this.send(sanitizeForDisplay(text));
  }

  /** ChatParticipant interface: called on this session when the OTHER
   *  party ends the chat (so we don't try to notify them back). */
  endChatFromPartner(reason: string): void {
    this.exitChat(reason, false);
  }

  private submitChatLine(): void {
    const trimmed = this.lineBuffer.trim();
    if (trimmed.toLowerCase() === "/quit") {
      this.exitChat("You have left the chat.", true);
      return;
    }

    this.chatPartner?.deliverChatMessage(`${this.handle}: ${this.lineBuffer}\r\n`);
    this.resetBuffer();
    this.send("> ");
  }

  private exitChat(message: string, notifyPartner: boolean): void {
    if (notifyPartner && this.chatPartner) {
      this.chatPartner.endChatFromPartner(`\r\n*** ${this.handle} has left the chat. ***`);
    }
    this.inChat = false;
    this.chatPartner = undefined;
    this.mode = "menu";
    this.send(`\r\n${message}\r\n`);
    this.showMainMenu();
  }
}
