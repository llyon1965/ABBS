# Retro look, stage 2: C128 80-column palette and PETSCII-style graphics

**Status: DESIGN FOR APPROVAL. Nothing built yet.** Scope fixed by Lance on 29 Nov 2026: C64/C128 colours
and PETSCII line-drawing; 80 columns only (no 40-column mode); use the C128 80-column (VDC) palette.

## 1. What the font gives us (checked, not assumed)

I read the character table of `PetMe1282Y.ttf` (3,809 mapped characters):

| Range | Present | Use |
|---|---|---|
| ASCII 20-7E | 95 of 95 | all existing text |
| Box drawing U+2500-257F | **128 of 128** | frames, rules, tables (single, double, rounded) |
| Block elements U+2580-259F | **32 of 32** | solid blocks, shades, half blocks (logo, bars) |
| Card suits U+2660-2667 | 8 of 8 | game decoration |
| Geometric shapes U+25A0-25FF | 91 of 96 | bullets, triangles |
| Symbols for Legacy Computing U+1FB00-1FBF9 | 213 of 256 | PETSCII-style wedges, checker patterns (optional) |
| Private use U+E000-F83F | 2,912 | Kreative's own PETSCII/C64 glyphs (not needed) |

So PETSCII graphics are drawn with **ordinary Unicode characters**; the font renders them in the C64 style.
No character mapping table, no changes to the font (its licence forbids modification anyway).
Cell shape is 1:2 (8x16 at the default size), which is the C128 80-column cell.

If the font ever fails to load, the plain-font fallback (Courier New/Consolas) still has box drawing and
blocks. I will use only U+2500-259F and the suits in normal screens. The legacy-computing wedges would show
as empty boxes in the fallback, so they are limited to the optional splash screen.

## 2. The palette

The C128's 80-column chip (VDC) outputs digital RGBI: 16 colours, 1 bit each of red, green, blue and an
intensity bit. Standard RGBI values (the exact monitor tint varied, so these are easy to tune in one place):

| VDC | Name | Hex | ANSI slot it will use |
|---|---|---|---|
| 0 | Black | #000000 | 30 / 0 |
| 1 | Dark gray | #555555 | 90 / 8 |
| 2 | Dark blue | #0000AA | 34 / 4 |
| 3 | Light blue | #5555FF | 94 / 12 |
| 4 | Dark green | #00AA00 | 32 / 2 |
| 5 | Light green | #55FF55 | 92 / 10 |
| 6 | Dark cyan | #00AAAA | 36 / 6 |
| 7 | Light cyan | #55FFFF | 96 / 14 |
| 8 | Dark red | #AA0000 | 31 / 1 |
| 9 | Light red | #FF5555 | 91 / 9 |
| 10 | Dark purple | #AA00AA | 35 / 5 |
| 11 | Light purple | #FF55FF | 95 / 13 |
| 12 | Dark yellow (brown) | #AA5500 | 33 / 3 |
| 13 | Light yellow | #FFFF55 | 93 / 11 |
| 14 | Light gray | #AAAAAA | 37 / 7 |
| 15 | White | #FFFFFF | 97 / 15 |

**How it works:** the server sends ordinary ANSI colour codes (the 16 standard ones); the browser's terminal
theme (`terminal.js`) maps those 16 slots to the VDC values above. Nothing else is needed on the client.

**Default screen:** black background, light cyan text (today's cyan, moved onto the real palette).

## 3. Server side: one small module, colour is decoration only

New file `src/screen.ts` (pure, no I/O): named colours, `paint(colour, text)` (always ends with a reset),
`frame(title, lines, width)`, `rule(width)`, `bar(value, max, width)`, and `visibleWidth(s)` / `stripSgr(s)`.

Rules that keep it safe and testable:
1. **Colour is only ever added to text the server itself writes.** Member text (posts, mail, handles, chat)
   already passes through `textSafety.ts`, which strips escape sequences; that stays exactly as is, so no
   member can colour or move the cursor of another member's screen.
2. **Every coloured piece ends with a reset** (`ESC[0m`), so a screen can never leave colour switched on.
3. **Regression test:** for each converted screen, `stripSgr(new output)` must equal the old plain output
   (or, where the layout deliberately changes, the new plain layout is checked to be 80 columns or less).
   `hd-check` gains checks that: no member-text path can emit ESC, every `paint` resets, every line's
   visible width is 80 or less, and `terminal.js` defines all 16 palette entries.
4. Line-fit checks count *visible* width, so colour codes never cause false failures (the credits check
   already measures 80 columns).

## 4. What gets restyled, in three steps (each deployable on its own)

**Step 2a - palette and menus (smallest, visible at once)**
- `terminal.js`: the 16-colour VDC theme, light-cyan default, block cursor.
- `src/screen.ts` and its checks.
- Login banner, disclaimer, main menu, section headers (Boards, Mail, Downloads, Games, Members, Stats,
  Account), prompts, error and success lines. Headings in light yellow, keys in white, frames in cyan,
  errors light red, confirmations light green.

**Step 2b - PETSCII-style graphics**
- Framed panels with box-drawing characters, section rules, shaded-block gauges (for example Time Online and
  Stats), card suits for the card games' menus, a block-letter "ALL AMERICAN BBS 128" splash drawn from block
  characters (original artwork, nothing copied).
- Optional wedge-and-checker border using U+1FB00 characters, splash screen only.

**Step 2c - colour setting and games**
- Per-member Colour on/off in the Account menu (for contrast needs or if someone prefers monochrome).
- Games adopt the helpers, with Quadrant Conflict first (map, market and status screens), then the rest by
  game, each checked to still read correctly with colour stripped. Games not yet converted simply stay
  light cyan.

## 5. Mock-up of the main menu in plain text (colour not shown)

```
╔══════════════════════════════════════════════════════════════════════════════╗
║  ALL AMERICAN BBS 128                                      Lance  Level 10   ║
╚══════════════════════════════════════════════════════════════════════════════╝
  B  Message boards        D  Downloads            G  Games
  E  Private mail          L  List members         N  News
  S  System stats          T  Time online          V  Version and credits
  C  Chat with sysop       F  Feedback to sysop    A  Account         Q  Log off
──────────────────────────────────────────────────────────────────────────────
Command: _
```
(The real wording stays as it is today; this only shows the frame style.)

## 6. Decisions I need from you

1. **Colour default:** on for everyone, with the Step 2c Account toggle to turn it off? (Recommended.)
2. **Where to store the toggle:** a new `color` column on the member record (one small database migration,
   default on; applies on any device you log in from), or just remembered in the browser (no database change,
   per device). Recommended: the member record.
3. **Default text colour:** light cyan (#55FFFF, keeps today's look) or light gray (#AAAAAA, the classic
   monitor look with colour used only for highlights)?
4. **Splash screen:** include the block-letter logo and optional wedge border (Step 2b), or keep the login
   screen plain apart from colour?
5. **Order:** build 2a first and deploy it before 2b and 2c? (Recommended; the same safe-update routine as the
   font, with `npm run check-all` before each.)

## 7. Not in scope
40-column mode, PETSCII control codes or keyboard mapping, colour for member-written text, changing the font,
256-colour or true-colour output.
