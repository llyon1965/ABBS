# All American BBS 128 - browser port

A browser version of the All American BBS 128, the Commodore 128 bulletin board system written by
Nick Smith. It runs as a Node.js server with a terminal in the web page, and keeps the feel of the
original: 80-column text screens in the C128's colours, message boards, file areas, private messages
and 47 games.

Version 1.0.0. Written in TypeScript (Node 22, Express, ws, SQLite via better-sqlite3); the terminal is
xterm.js, served from the same server.

## What it has

- Member accounts, message boards, private messages, file areas with one-time upload and download links.
- 47 games, rebuilt from the originals' rules (see `PROVENANCE.md` for where each came from), plus
  Quadrant Conflict, a new space-trading game made for this port.
- A C128 look: the VDC 80-column palette, the Pet Me font, shaded-block gauges, and a per-member
  colour on/off setting.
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

## Putting it on a server

`DEPLOY-NGINX.md` is the runbook for Debian with nginx in front (HTTPS, WebSocket, backups, firewall).
It describes one real installation; replace the names, addresses and paths with your own.
`debian/` has the systemd units, example settings, backup scripts and a read-only
`check-setup.sh` that reports whether a server is set up as the runbook describes.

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
