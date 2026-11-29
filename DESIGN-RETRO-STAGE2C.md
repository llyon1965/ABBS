# Retro look, stage 2c: colour setting, colour in the games, gauges

Status: DESIGN FOR APPROVAL. Nothing is built.
Presentation only: no rules, numbers, odds or saved game data change.

## 1. What you get

1. A per-member **colour on/off** setting, stored on the member record (no cookies), **on by default**.
2. **Colour in the games**, Quadrant Conflict first, then the rest one at a time.
3. **Shaded-block gauges** where a number has a known maximum.
4. With colour off, every screen (menus, games, everything) reads exactly as it does today: plain text, default cyan, no gauges' colour. Gauges stay as block characters, which are not colour.

## 2. The setting

- **Database**: migration #5, same `PRAGMA table_info` + `ALTER TABLE` pattern as the other four:
  `ALTER TABLE users ADD COLUMN colour INTEGER NOT NULL DEFAULT 1`.
  Existing members get 1 (on) automatically. `UserRecord` gains `colour: number`.
  New functions in db.ts: `setColour(userId, on)`. Spelling: British "colour" in code and screens, matching screen.ts.
- **Toggle**: a new line in the account menu (Y - Your status): `Colour: ON  (C to switch)`. Takes effect immediately and is saved. Shown in the status screen too.
- **Login screen / handle prompt**: the member is not known yet, so these always show colour (as now). Colour switches to the member's choice the moment login succeeds. A member who has turned colour off sees one coloured screen before login, same as today. Acceptable? (Question 1.)
- **Backups**: a new column is picked up by the existing backups automatically. Restore of an older backup simply has the default (on) after migration.

## 3. How colour-off is enforced (the important part)

One choke point, not per-game checks. Every byte the server sends already goes through `Session.send`. When the member's colour is off, `send` runs `stripSgr()` (already in screen.ts and already tested) over the text before it goes out.

Why this is the safest design:
- Games, boards, mail, menus and any future screen are covered with no per-screen code, so a forgotten check cannot leak colour.
- `paint()` always ends with a reset and `stripSgr(coloured)` already equals the plain text (existing check), so stripping can never leave stray characters.
- Games need no colour flag. They paint unconditionally; Session removes it if needed.

Edge: an escape sequence split across two `send` calls would defeat the strip. Rule: `paint()` is always applied to a complete string inside one `send`, never built up across calls. The check below enforces it in the games (every `paint(` result is passed whole to one print/println).

Trade-off: stripping costs a regex per send for colour-off members only. Negligible at this traffic.

## 4. Game colour: the roles

Reuse the existing `ROLE` names so the whole BBS speaks one visual language; add a few game roles to screen.ts (still pure, no imports):

| Role | Colour | Used for |
|---|---|---|
| heading | light yellow | `=== ... ===` section titles inside games |
| key | white | the letter to press: `[B]uy`, `Type G to go down` |
| good | light green | profit, gains, safe, shields up, wins |
| bad / error | light red | damage, pirates, losses, danger |
| warn | light yellow | low fuel/hull, news |
| info | light cyan (default) | normal text stays default; only things that matter get colour |
| dim | dark grey | `(* = visited)`, hints |
| number | white | credits and key figures (sparingly) |

Principle: **colour only what a player scans for**; ordinary prose stays default cyan. Over-colouring makes screens harder to read, not better.

## 5. Quadrant Conflict first

Screens, in `src/games/quadrantConflict.ts` (the only file that talks to the player):

- **Sector screen**: heading painted; "Pirate danger" red (safe sectors green); starbase/port lines white key words; warp lanes: visited (`*`) dim, unvisited default; turns/credits/cargo/hull line with gauges (below).
- **Status screen**: credits and net worth white; hull, cargo, shields gauges; colonies "RAIDED!" red.
- **News / events**: events in force yellow, season prize line green.
- **Market**: sell prices green, buy prices default, commodity names white, prices that are better than base green and worse red (a fast way to spot a good trade).
- **Combat**: your hits green, pirate hits red, shield absorbed light blue, victory/escape green, defeat red.
- **Season notices**: the `***` line green.

No logic is touched: every change is wrapping an existing string in `paint(...)`. The rules in `src/quadrant/` are not edited at all.

## 6. Gauges

Shaded-block gauge: `[████████░░]` using full block (U+2588) for filled and light shade (U+2591) for empty, 10 cells, filled part coloured (green above 50%, yellow 25-50%, red below). The font and canvas renderer already draw these seamlessly.

New pure helper in screen.ts: `gauge(value, max, width = 10)`:
- Always exactly `width` cells; clamps value to 0..max; max <= 0 or NaN gives an empty bar (never throws, never divides by zero).
- Rounds so that any value > 0 shows at least one filled cell and any value < max shows at least one empty cell (so "almost full" never looks full).
- Followed by the real number, e.g. `Hull ████████░░ 82/100`, so nothing depends on colour or on reading the bar.

Where Quadrant Conflict has a maximum: **hull** (hull/maxHull), **cargo** (used/holds), and **turns** (turns/turnsPerDay). Note: there is no "fuel" in Quadrant Conflict as built; fuel cells are a trade commodity, not a ship meter, so I suggest hull, cargo and turns as the gauges. Shields have a level but no stored maximum I could see; I'd show shields as a number only unless you want a ceiling defined (that would be a rules change, so not in this stage).

With colour off the gauge keeps its shape (filled vs empty cells still differ by character), so it still reads correctly.

## 7. The other 46 games

Not all at once. Order, each its own small deploy:
1. Quadrant Conflict (above).
2. Games with real status screens: Star Trek, Galactic Space, Nukem, Hammurabi, Lunar, LEM, Football, Basketball, Boxing, Wrestling, Speedway, Presidential Campaign, Dragonslayer, Hacker Master.
3. Card/dice/quiz games: only the win/lose line and the headings (a small change each).

Per game rule: paint only server-authored text; never paint anything containing member text (handles are safe, pattern-restricted, but board/mail text stays untouched).

## 8. Checks added to `npm run check-all` (hardeningCheck.ts)

- Migration: `users.colour` exists after startup, default 1, existing rows are 1.
- `setColour` round-trips and rejects non-members.
- Session send with colour off emits zero ESC bytes for a coloured sample, for a game screen, and for the main menu; with colour on it is unchanged.
- Every game file: no hand-written escape sequences (only `paint`/`gauge`), every `paint(` argument is a whole string passed to one print/println, and a sample screen satisfies `stripSgr(coloured) === plain`.
- `gauge()`: width always exact; 0, max, mid, over-max, negative, NaN, max 0; at least one filled when value > 0 and at least one empty when value < max; strip-equals-plain for the number suffix.
- Account menu shows the toggle and its state.

## 9. Order of work and size

1. screen.ts: `gauge`, game roles (+ checks). Small.
2. db.ts: migration, `setColour`, `UserRecord`. Small.
3. session.ts: strip in `send` when off, account-menu toggle, status line. Small.
4. quadrantConflict.ts colour + gauges. Medium (about 32 KB file, many `println` lines).
5. check-all, build, then deploy: because db.ts changes, the migration runs on first start, so use the normal deploy (stop service, install files, start). Take the backup first (the 02:30 timer is enough; a manual `sudo systemctl start abbs-backup.service` right before is cheap insurance).
6. Other games in batches afterwards.

Rollback: the new column is harmless if left; reverting the code leaves it unused.

## 10. Questions for you

1. Login screens always in colour (before we know who you are): OK? Alternative: a `?colour=off` page parameter, but that is a cookie-free URL option you would have to bookmark. I recommend leaving as is.
2. Gauges on hull, cargo and turns for Quadrant Conflict: OK, given there is no fuel meter?
3. Market price colouring (green = good price, red = bad): OK? It is the one place colour carries real information beyond decoration.
4. Go ahead with step order above, Quadrant Conflict first, other games in batches?
