# Provenance and rights - All American BBS

This file keeps the evidence for the project's rights position, so it survives
dead links. Nothing here is legal advice.

## 1. The authorisation to release All American BBS to the public domain

**Source:** commodore.ca forum, "BBS: Bulletin Boards for Commodores", topic
"All American BBS released to P.D." (`viewtopic.php?t=967`, post 2138). The page
returned a 404 when checked in 2026; the text below was supplied by the project
owner from his own copy of the page.

**Posted by:** wiskow (Andrew Wiskow, aka Balzabaar, SysOp of Cottonwood BBS;
a moderator of that forum), **Tuesday 1 May 2007, 8:28 pm**.

**The post, verbatim:**

> Nick Smith, author of All American BBS, has authorized me to release the final
> versions of his software for both the Commodore 64 and 128, as well as the
> source code for both versions, to the Public Domain on his behalf. I just
> converted all the disks to D64's (there are a total of 20!), zipped them, and
> have posted them for downloading on the Cottonwood BBS website at
> http://hometown.aol.com/cottonwoodbbs ... Enjoy!
>
> -Andrew

## 2. Corroboration

- Wiskow's Cottonwood BBS informational website states that Nick Smith, the
  author of All American BBS, "has authorized me to release his software to the
  Public Domain on his behalf", and lists the final releases with their source:
  All American BBS v11.6b (C64) and All American BBS 128 v12.5c (C128).
- A Lemon64 post by Wiskow dated 23 December 2006 records a telephone
  conversation with Nick Smith, who still held his registered-owner records.
- The project owner reports Wiskow saying, in conversation (2026), that Smith
  "didn't mind me distributing any of his final releases and that they're all
  public domain now" (about 20 years ago).
- The C128 final version and its source are mirrored on zimmers.net.

## 3. What this is, and is not

- It is **Wiskow's public account of Smith's permission** (made "on his behalf"),
  contemporaneous and consistent across several of Wiskow's statements. It is
  not a statement by Smith himself.
- It covers **"his software"**: the All American BBS program and its source.
  Smith can only dedicate what he owns.
- It does **not** cover third-party material that was bundled into the disk
  images:
  - games adapted from published BASIC listings (Creative Computing / David Ahl
    and similar). The ports in this project are reimplementations, so the
    exposure is low, but this authorisation does not address them;
  - **Trade Wars** (Chris Sherrick; the archive in `abbs\tw\` is a third-party
    Pascal conversion). Unaffected: see the rights research in the roadmap. The
    project builds its own game, Quadrant Conflict, instead;
  - **Big Trouble In Little China** (a 1986 film's title and characters), which
    is to be re-themed before any port.

## 4. This project's position

The TypeScript port is a reimplementation: it does not copy the original's code
or text wholesale, it fixes the original's defects, and the games that were
ported are credit-free single-player or persistent games rebuilt from their
rules. The original BBS software is, on the record above, in the public domain.

## 5. Audit of the original source (done, October 2026)

**Method.** Every file under `AA_BBS_Source` (core, modules, games, machine code,
docs) was searched for credit-style wording (written by, converted, copyright,
original, author, courtesy, adapted, programmed, Creative Computing, Dartmouth,
Smith, public domain...). Each hit was then read in its surrounding code to see
what it actually credits. Each ported game was matched to its source file and line
range from the "Ported from" header in its `src/games` file. Nothing here comes from
memory unless it is marked as such.

### 5.1 The BBS itself: credited to Nick Smith throughout

The source carries Nick Smith's copyright notices in the setup program (1985-1990),
the parameter editor ("Written by Nick Smith", 1985-19xx), the overlay and credit
modules (1989), the dialling code (1990) and the variables document (1985, 1989).
The BBS credit is firmly his.

### 5.2 The source says the OPPOSITE of public domain (1988)

`05_Docs/COMPILER_DOCS.txt` ("Copyright 1988 by Nickolai Smith. All Rights
Reserved.") asks the reader not to pass the source on, and states that the 128
version "will never be public domain" and will be available only to registered
sysops. This does not overturn the 2007 evidence in section 1: an author may change
his mind, and the 2007 announcement post-dates it. But it means:

1. The 2007 post (section 1) is the ENTIRE basis for treating the BBS as public
   domain. Nothing in the source supports it; the source points the other way.
2. That post is Andrew Wiskow's account of Smith's permission, not Smith's own words.
3. The port is a reimplementation in new code, not a copy of the original source,
   which reduces (it does not remove) the exposure.

### 5.3 Tools named in the source

The original was compiled with Blitz 128 (copyright Peter Schwarz, a trademark of
Skyles Electric Works Inc.). Abacus BASIC 128 (Abacus Software) is named as unusable
for it. A courtesy mention only; no part of either is used here.

### 5.4 Programs in the source that are not games and were not ported

| Program | Credit in source |
|---|---|
| The Blast Copier 128 (disk copier) | "written by Nick Smith" (GAMES_128_1, line 10500) |
| New Directory Filer (disk utility) | "modified by Nick Smith" (GAMES_128_1, line 15275): modified from someone else's |
| Sector Editor C128/80 (disk utility) | "Copyright 1988 by Nick Smith" (GAMES_128_4, line 16050) |
| A disk-error routine | "Copyright 1990 by Nick Smith" (GAMES_128_3, line 20110) |

### 5.5 Private details in the source: deliberately not reproduced

The source contains the original author's phone numbers (the BBS lines), a street
address and a PO box, from 1988-1990. They are a private individual's details and are
not repeated anywhere in this port (a check in `npm run hd-check` fails if any
appears in the credits).

## 6. Game-by-game table (all 47 games in the G menu)

Category key: **A** = the source credits Nick Smith as the CONVERTER of it. **B** =
no credit in the source, but the title and style of play match a well-known published
classic (MY identification from general knowledge, NOT stated in the source, not
checked against the original publications). **C** = no credit line and no recognisable
classic: origin unknown. **D** = new in this port.

| Game | Source file, lines | Credit line in the source | Cat |
|---|---|---|---|
| All American Wrestling | GAMES_128_11, 50000-58140 | none | C |
| Basketball | GAMES_128_4, 6430-8450 | none; the opponent's default name in the code is "Dartmouth" (line 11860) | B |
| Battleship | GAMES_128_13 | none | B |
| Between Cards | GAMES_128_1, 9060-9995 | none | B |
| Boxing | GAMES_128_3, 7015-7710 | none | B |
| Bug | GAMES_128_7, 24060-26550 | none | B |
| Darts | GAMES_128_1, 8000-8190 | none | C |
| Day of the Week | GAMES_128_7, 6030-8094 | none | C |
| Dealer's Choice | GAMES_128_2, 8020-8915 | none | C |
| Depth Charge | GAMES_128_3, 8025-8170 | none | B |
| Dice | GAMES_128_4, 6000-6385 | none | B |
| Double or Nothing (was "Gambling") | GAMES_128_1, 902-926 | none | C |
| Dragonslayer | GAMES_128_10, 29999-31220 | none | C |
| Estimate | GAMES_128_1, 6400-6560 | none | C |
| Find Boga | GAMES_128_4, 35050-36160 | none | C |
| Flight Pilot | GAMES_128_1, 12000-12112 | none | C |
| Football | GAMES_128_10, 6000-9010 | none | C |
| Galactic Space | GAMES_128_2, 6520-7685 | none | C |
| Gunner | GAMES_128_7, 27040-27510 | none | B |
| Hacker Master | GAMES_128_8, 45000-45540 | "Converted for All American BBS by Nick Smith" (line 45020) | A |
| Hammurabi | GAMES_128_3, 9020-9575 | none | B |
| Hangman | GAMES_128_9, 56000-56320 | "REM CONVERSION BY NICK SMITH" (line 56000) | A |
| How Long | GAMES_128_1, 6700-6770 | none | C |
| Hurkle | GAMES_128_4, 10800-11210 | none | B |
| Invalid Number | GAMES_128_1, 13035-13260 | none | C |
| Journey | GAMES_128_3, 11020-11825 | none | B |
| Joust | GAMES_128_1, 14025-14520 | none | C |
| LEM | GAMES_128_7, 31030-33470 | none | B (a lunar-landing variant) |
| Literature Quiz | GAMES_128_4, 11300-11750 | none | C |
| Luck-a-Chuck | GAMES_128_1, 6800-6970 | none | B |
| Lunar | GAMES_128_3, 10020-10275 | none | B |
| Man-Eating Rabbit | GAMES_128_2, 6080-6460 | none | C |
| Nicomachus | GAMES_128_1, 6600-6692 | none | B |
| NUKEM! | GAMES_128_12, 50000-54700 | none | C |
| Paper, Rock, Scissors | GAMES_128_1, 8200-8400 | none | B (a traditional game) |
| Play Cube | GAMES_128_4, 9140-10720 | none | C |
| Presidential Campaign | GAMES_128_6, 6010-9300 | none | C |
| Quadrant Conflict | (new: no original source) | n/a | D |
| Quiz | GAMES_128_5, 20030-21200 | none | C |
| Slot Machine | GAMES_128_1, 6205-6300 | none | C |
| Speedway | GAMES_128_3, 8200-8462 | none | C |
| Star Trek | GAMES_128_9, 56500-56595 | none | B |
| War | GAMES_128_3, 6015-6610 | none | C |
| Weatherman | GAMES_128_7, 22030-23290 | none | C |
| Win a Number | GAMES_128_1, 11020-11840 | none | B (a Nim-style game) |
| Wordstar | GAMES_128_9, 58000-58400 | "AA BBSIZED BY NICK SMITH" (line 58000; it directly precedes the Wordstar code, which loads WS.RULES: an inference) | A |
| X-Potion | GAMES_128_1, 12505-12625 | none | C |

Totals: **A** 3 (Hacker Master, Hangman, Wordstar); **B** 18; **C** 25; **D** 1.

## 7. How to read this, and its limits

- **"Converted by" is not "written by".** For the three A games Smith's credit means he
  ADAPTED a program (the wording is "converted" / "BBS-ized"). His 2007 permission
  covers his own work, not necessarily whatever he converted from. The source does not
  say what that was.
- **No credit line proves nothing about authorship.** The 25 C games may have been
  written by Smith, by someone else for the BBS, or taken from somewhere. The source
  is silent, and so is this record.
- **The B column is my identification,** not evidence from the source, and it has not
  been checked against the original publications. The classic BASIC games of the 1970s
  were widely shared through magazines and books; sharing is not the same as being in
  the public domain, and many carried copyright notices. The ports are rewrites from
  how the games play, not copies of the programs, which makes the exposure low, but
  not zero.
- **The credits screen (`V`)** therefore says only what the source supports: it
  credits Smith for the BBS and for the three conversions, acknowledges the classics
  as a tradition and names no individual author for them, and invites corrections via
  Feedback (F). `npm run hd-check` enforces this (it fails if the screen names an
  author the source does not).

## 8. Status and what to do if a rights holder objects

- **Credits screen: done.** `src/credits.ts`, shown by `V`.
- **Provenance audit: done** (this section).
- **If anyone with a claim to a game objects,** the fix is quick: remove its line from
  `src/games/index.ts` and its file from `src/games`; nothing else depends on it
  (the persistent games - Wrestling, NUKEM!, Quadrant Conflict - own their own
  tables, which can then be left or dropped).
- **Keep this file with the project.** If the BBS's status is ever questioned, sections
  1 and 5.2 are the evidence and the caveats, in one place.


## Screen font: Pet Me 128 2Y (added 29 Nov 2026)

- Font: Pet Me 128 2Y by Kreative Software (https://kreativekorp.com/software/fonts/c64), file
  `public/fonts/PetMe1282Y.ttf`, served UNMODIFIED from this site.
- Licence: "Kreative Software Relay Fonts Free Use License", version 1.2f, kept verbatim in
  `public/fonts/FreeLicense.txt` and served beside the font. It permits using, displaying,
  embedding and redistributing the font free of charge, provided the licence is included verbatim,
  credit is given to Kreative Software, the font is not sold, and the font is not modified or
  made into derivative works. Hence: no conversion to WOFF2, no subsetting.
- Credit: shown on the credits screen (`src/credits.ts`, "V"). The licence allows Kreative
  Software to change its terms without notice; this file records the version accepted (1.2f).

## Emberhold (added in 1.2.0)

Emberhold is an original game written for this port. It is a clean-room design in the general spirit of the
classic BBS "door" fantasy games: its rules, numbers, monsters, masters, items and text were written from
scratch, and no code, text or data tables were copied from, or derived from reading, any other game's source
(including web re-implementations of such games). Its name was chosen to be distinct from existing titles.
It is covered by this project's MIT licence like the rest of the code written for the port. Modules written by
other people for Emberhold remain the copyright of their authors (see `EMBER-MODULES.md`).
