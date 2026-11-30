# Emberhold modules

Emberhold can be extended with **modules**: plain JSON files that add woodland events and extra buildings to the
town square. A module is data, never code. There is no in-app upload; the sysop places the files on the server.

* Folder: `data/ember-modules/` (next to the database). Files must be named `*.json`.
* Checking: `npm run ember-modules` (development) or `node dist/ember/modulesRun.js` (server, after a build)
  lists every file as OK or REFUSED with the reason. It changes nothing.
* Loading: the game reads the folder once, the first time Emberhold is used after the server starts. Restart the
  service to pick up changes. A refused file is logged in the journal and ignored; the rest still load.
* Copyright: authors keep the copyright in their own modules. The optional `licence` line is only a label.

See `examples/ember-module-example.json` for a complete file.

## What a module can do

Only these, each from a fixed list, with sizes that are **capped by the hero's level** (so a module can never hand
out a fortune or kill anyone):

* `gold`, `hp` (hit points; never below 1 from an event) and `xp` (experience; never negative).
* An effect amount is `base + perLevel x level`, clamped to the cap for that level.
* **Events** appear in the Thornwood instead of a monster (about one trip in eight) and use up one woodland fight.
  They can be limited by level range, by calling (`blade`, `shadow`, `sage`) and to once a day per hero.
* **Buildings** add a lettered entry to the town square with one to four choices. A hero can use each building
  **once a day**. Pick a capital letter that is not one of `T S A H B L I Y Q`.

## Limits (a file that breaks any of them is refused whole)

* 24 KB per file; at most 20 files; 30 events and 4 buildings per file; 200 events and 12 buildings overall.
* Text is plain printable ASCII only (no accents, no control characters), with length caps: title/author 40,
  event and choice text 160, building text 200, names 24, choice labels 40.
* Unknown fields are errors. Module ids are lowercase letters, digits and dashes; two files may not share a module
  id or a building letter (the first file by name wins).
* Effect numbers: `base` from -300 to 300, `perLevel` from -60 to 60, at most 3 effects per event or choice.
