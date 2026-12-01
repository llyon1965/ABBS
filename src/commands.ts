// Main menu command table for the browser port.
//
// minLevel values are PLACEHOLDER defaults for testing the gating logic
// before a real settings/config system exists. Once that's built, these
// should be loaded per-BBS-instance from a config store modeled on
// D:\claude\C128\CONFIG_MAP.md (see addresses 2843-3071, which document
// the original C128 source's per-command security-level bytes).
//
// Command list and gating pattern (gated vs not) are taken directly from
// the mapped AA_BBS_128_v12.5.bas main menu (lines 314-386). "Bulletins"
// renamed to "Message Boards" for a modern audience - same subsystem
// (multiple named public discussion boards), just clearer naming. Each
// board also has its own read/post security level (see boards table in
// db.ts) - this top-level minLevel is a separate, coarser overall gate on
// the section as a whole, matching the original's own two-tier gating.
//
// "D - Downloads" (currently a NOT-YET-IMPLEMENTED placeholder, held off
// per user decision along with "G"). This key was first used by the
// original's "D - Doodles & docs" (AA_BBS_128 line 357 -> GOSUB 1630, a
// generic indexed-file browser: an index file lists numbered entries ->
// pick a number -> view that specific file - the same mechanism the
// original reuses for Warez and the Games catalog). That command was
// DELIBERATELY REMOVED rather than built as a one-off; the key was then
// reused for Downloads, which folds together the original's three file
// commands - see the "P/X/R" note below. Doodles & Docs-style content
// (ASCII art, short text documents) remains a possible future CATEGORY
// inside the file library rather than a separate command. Level 2 is a
// placeholder (the highest of the original three commands' gates).
//
// "P - Punter transfers", "X - Xmodem transfers" and "R - Review warez"
// FOLDED INTO "D - Downloads", which is now BUILT (see the note above for
// what it does). Tracing the source shows why that fold is the natural
// shape: "P" (line 369) and "X" (line 379) call the SAME routine, GOSUB
// 1186, differing only by a flag (FT) that selects the wire protocol -
// Punter vs Xmodem, two 1980s protocols for one job. Over a browser both
// collapse into ordinary HTTP upload/download, so the protocol choice
// disappears entirely. "R" (line 372 -> GOSUB 1630, plus a title search at
// line 1638) is the catalog of available files those transfers operate
// on - but that routine just reads the raw DOS directory (filename + disk
// block count), with no per-file description ever attached; the
// description prompt from uploading (line 1404) only ever wrote to a
// scrolling log file ("<-UPLOADS", viewed via "R"'s recent-uploads
// option), never to the catalog listing itself. The original's transfer
// menu (lines 1186-1231) also carried real business logic - per-level
// credit ratios, a "must post a message before you can download" gate,
// daily quotas, time-of-day access windows - NONE of which is ported: per
// user decision, all files are free (no credits anywhere in this
// feature) and the must-post-first gate is dropped as feeling dated for
// this port.
//
// "D - Downloads" (built): folds together the original's three file
// commands ("P"/"X"/"R", see the note below for why that fold makes
// sense) into ONE menu item, with real catalogs, per-file descriptions,
// posting, and download counts - closing every gap noted when the
// command was first held off as a placeholder. Per user decision: no
// credits anywhere in this feature (the original's per-level upload/
// download credit ratios are not ported), and the "must post a message
// before downloading" gate is dropped entirely. Catalogs are `catalogs`
// rows (name, description, read_level, post_level - same shape as
// `boards`) rather than the original's fixed set of up to 10 physical
// disk drives; adding more needs no code change. Each file's description
// is now a PERMANENT, browsable field (`files.description`) - the
// original actually never delivered this: it asked for a one-line
// description on upload but only ever wrote it to a scrolling log file,
// never attached it to the file for later browsing (see the "P/X/R" note
// below for the full trace). Download/upload counts feed "S - System
// Stats" live (files posted / file downloads), matching the original's
// UP/DL counters folded into <-BBS STATS at logoff.
//
// THE BIG ARCHITECTURE POINT: xterm.js can only show text, so it can't do
// an actual binary file transfer itself. "D" hands out a short-lived,
// single-use TOKEN (fileTokens.ts) and prints a plain link; the caller's
// BROWSER does the real GET (download) or POST (upload, via a one-file
// HTML form with no JavaScript) against a plain HTTP route that sits
// alongside the WebSocket (see server.ts's /dl/:token and /ul/:token).
// Uploaded files are stored on disk under a RANDOM name
// (`files.stored_filename`) - the caller-supplied filename is kept only
// as data, never as a real path, and is parsed with `multer` (the one new
// dependency this feature needed - Express has no built-in multipart
// parser).
//
// "E - E-mail" renamed to "Private Messages" for a modern audience - same
// subsystem (private one-to-one messages), just clearer naming. Key stays
// "E", no menu conflict.
//
// "G - Games" (built, one pilot game so far): the port's own generic
// "game" Session mode plus the async GameIO input layer (see
// games/engine.ts) that lets a ported game read top-to-bottom like the
// original BASIC's own "ask a question, GOSUB 46 to wait, ask the next
// one" style, instead of needing a hand-written Session mode/handler per
// question the way every other feature in this file does. The games menu
// itself (games/index.ts) is just an array - adding a new game needs no
// change to session.ts or commands.ts. Only a few games are ported so far (see games/index.ts). The pilot was:
// "Invalid #" (a number-guessing game with star-based closeness hints,
// GAMES_128_1.bas lines 13035-13260), deliberately chosen as the pilot
// because it uses NONE of the original's real credit system (V) - the
// same file's slot machine and gambling games do, and porting one of
// those first would have reopened the "no credits anywhere" decision
// already made for "D - Downloads". The other 12 menus' worth of games
// (plus Empire, plus the wider ~50-game library) remain deliberately
// deferred - see the project roadmap.
//
// "H - Help" generates its output DYNAMICALLY from this table (see
// session.ts showHelp()) rather than a static seeded text file like the
// original's <-HELP - specifically so it stays in sync automatically as
// commands are added/renamed/implemented, rather than needing separate
// hand-maintained help content. Each command therefore now carries a
// one-line `description` (used in the generated help text) and an
// `implemented` flag (so help output honestly says "(not yet
// implemented)" for anything still a placeholder, updated in exactly one
// place - here - as each command gets built out). The original's "?"
// command showed a different, per-security-level main menu description
// file, distinct from "H"'s general <-HELP file; this port simplifies
// both to the same generated help text, a deliberate simplification.
//
// "I - Information" turned out NOT to be a copyright/about screen in the
// original - traced to AA_BBS_128 line 362, its seeded content
// (<-INFORMATION) actually explains the message editor's <e>dit command
// syntax, unrelated to what the label suggests. A SEPARATE, similarly-
// named file (<-INFO) is the closer match to "about/disclaimer" content,
// but it's shown automatically at login (line 320), not tied to "I" at
// all. Per user decision: "I" now shows a generic sysop-editable "About
// this BBS" text (backed by db.ts's system_texts table), and the login-
// time disclaimer was implemented alongside it (see session.ts
// completeLogin()) as its own separate piece of content, matching the
// original's actual two-file split rather than conflating them.
//
// "J - Jerks of the system" DELIBERATELY REMOVED. Traced to AA_BBS_128
// line 363: it displays a static file (<-USERS), NOT a dynamic user
// listing at all - the original's seed content for that file was
// literally an insult list naming real individuals (already excluded
// from this project's own documentation - see SYSTEM_FILES.md's ethical
// note). The genuine "list every registered user" feature is a totally
// separate command, "L - List members" (line 365 -> GOSUB 556, a real
// database read), which remains in this table. Per user decision, "J" is
// removed entirely rather than repurposed, since "L" already covers the
// legitimate need.
//
// "K - Sysop menu" DELIBERATELY REMOVED. In the original, "K" was just a
// menu item gated by security level (AA_BBS_128 line ~366 -> the sysop
// menu at line 1700) - any caller whose level cleared the gate got admin
// powers from the very same session and menu a regular caller uses. Per
// a deliberate SECURITY PRINCIPLE adopted for this port (see the project
// roadmap): no administrative functionality lives inside the public-
// facing app. Sysop administration will instead be a SEPARATE STANDALONE
// TOOL (not yet built), removing an entire class of attack surface from
// anything internet-facing. Consequence for this file: there is no in-app
// path to admin functions at all, so nothing here needs an "admin" tier -
// the highest levels (8/9) still exist as security levels (e.g. for
// posting to Sysop Announcements, and for chat/feedback routing), but no
// menu command exists whose purpose is administration.
//
// "L - List members" is the genuine user directory (see the "J" note
// above for why "J" was never a duplicate of it). The original printed a
// paginated "# Name Last On" listing (GOSUB 556); this port shows handle,
// last-on date, and an "(online)" marker - deliberately NOT real names or
// security levels, which other callers have no need to see. Capped at
// db.ts's MEMBER_LIST_LIMIT rather than paginated (real pagination needs
// a new input mode not worth building until the list can get long).
//
// "N - News" (originally "News reprint"; renamed to plain "News" per user
// decision, since it's no longer just a reprint command) is really two
// behaviors in the original (AA_BBS_128 lines 324-336 and 367): news is
// shown AUTOMATICALLY at login, but only once per day (skipped when
// today's date equals your last-logon date), and "N" shows it on demand.
// The news itself is PER SECURITY LEVEL - the original displayed a file
// named "<-NEWS" + your level, with users at or below a configured level
// (CONFIG_MAP.md 2797) all sharing one generic file. The port reproduces
// both: session.ts completeLogin() shows news when the previous
// last_login_at wasn't today, and db.ts getNewsForLevel() serves a
// "news_<level>" override falling back to the general "news" text.
//
// "O - Other BBS numbers" DELIBERATELY REMOVED per user decision (no
// longer relevant). Worth recording that the label was misleading anyway:
// AA_BBS_128 line 368 shows it displayed <-ORDER INST, which (per
// SYSTEM_FILES.md) is ordering/registration instructions for licensing
// the BBS SOFTWARE itself - not a list of other BBSes at all.
//
// "S - System info" was REMOVED at first, then REINSTATED as "System
// Stats" on the same day per user decision (reversing the removal).
// Traced to AA_BBS_128 line 373: the original showed a static blurb plus
// real dynamic usage stats (total calls, messages posted, uploads/
// downloads, usage %) read from a separately-maintained <-BBS STATS file
// (GOSUB 9167). The port derives live stats straight from the database
// instead (see db.ts getSystemStats()), so they can't drift out of sync,
// and adds a live "users online now" count from the session registry
// (sessions.ts countOnlineSessions()) that the original couldn't easily
// provide. Uploads/downloads and usage-% are omitted - there's no file
// transfer subsystem or persistent session-duration tracking yet.
//
// "T - Time online": traced to AA_BBS_128 line 374 -> GOSUB 2014 ->
// 2016-2032 and 1970. The original showed today's date, logged-on-at,
// current time, total connect time, PLUS "free time added" and "time left
// on call" - the last two tied to per-security-level session time limits
// (CONFIG_MAP.md 2820-2829 max hours, 2880-2889 max minutes) that force-
// logged-off callers ("YOUR TIME IS UP. SORRY!", line 280) and even
// paused the clock during uploads/chat. Those limits existed to ration a
// SINGLE PHONE LINE - every minute one caller stayed on was a minute
// nobody else could call. A web app serves many callers at once, so that
// pressure is gone; imposing limits would be inventing a restriction, not
// porting a need. So the port shows date / logged-on-at / current time /
// time online, all in labeled UTC (the server doesn't know the caller's
// timezone; UTC is deliberately kept for now so the port can be
// completed), and omits time-left and free-time-added. An IDLE TIMEOUT
// (disconnect walked-away callers; the original had one at line 290) is
// genuinely relevant to a web app but is a separate decision, not built.
//
// "V - Version": the original (AA_BBS_128 line 376) showed one line,
// "The AA BBS 128 V12.5B". The port shows a small credits screen instead
// (see version.ts): this port's own semantic version (read from
// package.json - the single source of truth - starting at 1.0.0 for this
// first complete port), the port's author/year, and attribution to the
// original by Nick Smith. The "released to the public domain in 2007"
// wording reflects the project owner's statement and is NOT verified
// against the sources consulted during the port (see version.ts).
//
// "W - Welcome reprint" DELIBERATELY REMOVED per user decision (obsolete,
// not needed). AA_BBS_128 line 378 confirms it only redisplayed the
// <-WELCOME banner already shown automatically when a caller connects.
//
// "Z - Zoom to correct ASCII" DELIBERATELY REMOVED after tracing it.
// AA_BBS_128 line 381 -> GOSUB 1694 (and 1695-1699, 9730): it re-ran the
// terminal-setup questionnaire every caller was ALSO asked automatically
// at login - "Commodore colour graphics terminal? (PETSCII mode)", else
// "ANSI colour?", then "80 column monitor?" (sets 40/80/250-char line
// width for word-wrapping). It existed because in 1990 the BBS had no way
// to know what terminal was on the other end of a phone line. None of it
// applies here: every caller is xterm.js (an ANSI terminal - no PETSCII
// clients), the app sends no colour codes yet, the message editor doesn't
// word-wrap, and xterm.js already knows its own width. If colour output is
// ever added, an "I'd prefer no colour" accessibility toggle would belong
// in "Y - Your status" as an account setting - NOT as its own command.

export interface MainMenuCommand {
  key: string;
  label: string;
  minLevel: number;
  description: string;
  implemented: boolean;
}

export const MAIN_MENU_COMMANDS: MainMenuCommand[] = [
  {
    key: "/",
    label: "Toggle verbose menu",
    minLevel: 0,
    description: "Switch between the full labeled menu and a compact one-line list.",
    implemented: true,
  },
  {
    key: "B",
    label: "Message Boards",
    minLevel: 1,
    description: "Read and post messages on public discussion boards.",
    implemented: true,
  },
  {
    key: "C",
    label: "Chat request",
    minLevel: 0,
    description: "Request a live chat with the sysop, if one is currently online.",
    implemented: true,
  },
  {
    key: "D",
    label: "Downloads",
    minLevel: 0,
    description: "Browse file catalogues, download files, and post your own.",
    implemented: true,
  },
  {
    key: "E",
    label: "Private Messages",
    minLevel: 1,
    description: "Read your inbox and send private messages to other users.",
    implemented: true,
  },
  {
    key: "F",
    label: "Feedback to sysop",
    minLevel: 0,
    description: "Send a one-way note directly to the sysop.",
    implemented: true,
  },
  {
    key: "G",
    label: "Games",
    minLevel: 1,
    description: "Play classic door games (a few so far - see the games menu).",
    implemented: true,
  },
  {
    key: "H",
    label: "Help",
    minLevel: 0,
    description: "Show this help text.",
    implemented: true,
  },
  {
    key: "I",
    label: "Information",
    minLevel: 0,
    description: "View general information about this BBS.",
    implemented: true,
  },
  {
    key: "K",
    label: "Last callers",
    minLevel: 1,
    description: "See who has called recently and when (the last 30 days at most).",
    implemented: true,
  },
  {
    key: "L",
    label: "List members",
    minLevel: 1,
    description: "See who's registered, when they were last on, and who's online now.",
    implemented: true,
  },
  {
    key: "N",
    label: "News",
    minLevel: 0,
    description: "Read the latest news (also shown automatically at your first login each day).",
    implemented: true,
  },
  {
    key: "S",
    label: "System Stats",
    minLevel: 0,
    description: "Show live usage statistics (users, logins, messages, who's online).",
    implemented: true,
  },
  {
    key: "T",
    label: "Time online",
    minLevel: 0,
    description: "Show the current time and how long you've been online this session.",
    implemented: true,
  },
  {
    key: "V",
    label: "Version",
    minLevel: 0,
    description: "Show the software version and credits.",
    implemented: true,
  },
  {
    key: "W",
    label: "High scores",
    minLevel: 1,
    description: "See the best results in the games (top 10 per game) and the Emberhold standings.",
    implemented: true,
  },
  {
    key: "Y",
    label: "Your status",
    minLevel: 0,
    description: "View and edit your own account (password, handle).",
    implemented: true,
  },
  {
    key: "?",
    label: "Menu help",
    minLevel: 0,
    description: "Show this help text (same as H).",
    implemented: true,
  },
];
