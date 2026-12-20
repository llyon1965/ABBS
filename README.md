# All American BBS 128 - browser port

A browser version of the All American BBS 128, the Commodore 128 bulletin board system written by
Nick Smith. It runs as a Node.js server with a terminal in the web page, and keeps the feel of the
original: 80-column text screens in the C128's colours, message boards, file areas, private messages
and 47 games.

Version 1.5.0. Written in TypeScript (Node 22, Express, ws, SQLite via better-sqlite3); the terminal is
xterm.js, served from the same server.

## What it has

- Member accounts, message boards with threaded replies and optional quoting, private messages, file
  areas with one-time upload and download links, a "new since your last visit" scan, a last-callers
  list, and a choice of line editor or full-screen editor for writing messages.
- Message boards and file areas can be grouped under category headings (for example Miscellaneous,
  ABBS, Commodore 64). The sysop creates, renames, reorders and removes categories, and adds, moves,
  hides or removes boards and file areas, with `node dist/areasRun.js` (run `node dist/areasRun.js help`
  for the commands). Nothing is deleted by accident: an area that holds posts or files can only be
  hidden, never removed, and with no categories the lists look as they always did.
- An optional admin web page (off by default, a separate program) does the same area and category
  jobs with buttons in a browser, edits the News, About and disclaimer texts, uploads and manages
  files, changes members' security levels and erases accounts (with a preview and a typed confirmation). It listens on 127.0.0.1 only, accepts only private-network addresses
  through your web server, and needs a SYSOP login. See `ADMIN.md`.
- A member who has forgotten their password contacts the sysop outside the BBS; once the sysop has checked
  it is really them, `node dist/passwordResetRun.js <handle> --confirm` (at the server only) sets a random
  temporary password, shown once and never logged, and clears that member's failed logins so a locked
  account works again. Without `--confirm` it is a dry run, and sysop accounts are refused unless
  `--allow-sysop` is added.
- File areas list two files side by side (highlighted name, description underneath); `?N` shows one in
  full, and the one-time download link stays on screen after it is shown.
- A two-column main menu and a high-scores table (`W`): each member's best result in seven of the
  games, plus the Emberhold heroes and quickest Wyrm-slayings.
- 47 games, rebuilt from the originals' rules (see `PROVENANCE.md` for where each came from), plus
  two new games made for this port: Quadrant Conflict (space trading) and Emberhold (a shared fantasy
  world with fights, shops, player ambushes and a final boss). Emberhold can be extended with
  sysop-written data modules; see `EMBER-MODULES.md`.
- A C128 look: the VDC 80-column palette, the Pet Me font, shaded-block gauges, colour in the games,
  and a per-member colour on/off setting.
- Security and privacy work: strict Content-Security-Policy, rate limits, no third-party requests, a
  word filter, data-retention rules and backup tools. The checks run with `npm run check-all`.

## Running it on your computer

```
npm install
npm run dev
```

Then open http://localhost:3000/abbs/ . Development mode (`--dev-seed`) creates two test accounts,
`SYSOP` / `sysop123` and `TESTER` / `tester123`. These exist for local testing only. Never use
`--dev-seed` on a real server: a real first run prints a random SYSOP password once; log in and
change it at once.

Useful commands: `npm run check-all` (all the self-checks and the TypeScript compiler),
`npm run build` (compile to `dist/`), `npm start` (run the compiled server).

This works the same on Linux, macOS and Windows (Node.js 22; the database module ships ready-made
files for each, so no compiler is needed).

## Putting it on a server

**Linux.** `DEPLOY-NGINX.md` is the runbook for Debian with nginx in front (HTTPS, WebSocket, backups,
firewall). It describes one real installation; replace the names, addresses and paths with your own.
`debian/` has the systemd units, example settings, backup scripts and a read-only
`check-setup.sh` that reports whether a server is set up as the runbook describes.

**Windows.** `windows/DEPLOY-WINDOWS.md` is the matching runbook: the BBS as a scheduled task running as
a restricted account, Caddy for HTTPS, Windows Firewall rules, nightly backups, and a read-only
`windows/check-setup.ps1`. The program itself is developed on Windows, but these server steps have not
been tested on a Windows server by the author; the runbook says so and tells you what to check.

## Licence, credits and rights

The code written for this port is MIT licensed (`LICENSE`), copyright (c) 2026 Lance Lyon.
You are free to use and change it; the copyright notice and licence text must stay with all
copies or substantial portions of it.

That licence does not cover the original All American BBS, the classic games the ports follow, the
screen font or the libraries. `THIRD-PARTY.md` lists them, and `PROVENANCE.md` records what is known
about the rights in the original and each game, with its limits. Please read both before reusing
the game rules or text.

The design notes (`DESIGN-*.md`, `NUKEM_DESIGN.md`, `WRESTLING_DESIGN.md`,
`QUADRANT_CONFLICT_DESIGN.md`) explain how the larger parts were built.
