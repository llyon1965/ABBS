# Third-party material and what the licence covers

The MIT licence in `LICENSE` covers the code, text and design written for this browser
port (the TypeScript server, the terminal page, the game reimplementations, the deployment
files and the documentation), copyright (c) 2026 Lance Lyon.

It does **not** relicense anything below. Each of these keeps its own licence and owner,
and their notices must be kept when you copy or change this project.

## The original All American BBS

The All American BBS and its 128 version were written by Nick Smith. This project is a
reimplementation in new code; it is not a copy of the original source. Its authorisation
and rights position, with the evidence and its limits, is in `PROVENANCE.md`. Please read it
before reusing the game rules or text; nothing here is legal advice.

## The classic games

Many of the games follow well-known published BASIC classics. The ports are rewrites from
how the games play. `PROVENANCE.md` (section 6) lists every game with its source and what
is and is not known about its origin. If you hold rights in one of them and object, see
section 8 of that file.

## Screen font

Pet Me 128 2Y by Kreative Software, `public/fonts/PetMe1282Y.ttf`, used under the
Kreative Software Relay Fonts Free Use License, kept verbatim in
`public/fonts/FreeLicense.txt`. The font must not be modified, converted or sold, and the
licence file must stay with it. It is not covered by the MIT licence.

## Libraries

Installed with `npm install` and licensed by their own authors; see each package's
LICENSE file in `node_modules`, and `package.json` for the list.

- xterm.js (`@xterm/xterm`, `@xterm/addon-fit`, `@xterm/addon-canvas`): MIT. The site
  serves the licence files beside the code (`/vendor/xterm-LICENSE.txt` and the add-on
  equivalents); keep them if you redistribute.
- Other dependencies (bcryptjs, better-sqlite3, express, multer, obscenity, ws and their
  own dependencies): see their packages for their licences.
