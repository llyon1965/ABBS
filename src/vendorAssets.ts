// Self-hosted copies of the browser terminal (hardening: no third-party CDN).
//
// The login page used to load xterm.js and its fit add-on from a public CDN with no
// integrity check, on the very page where members type their passwords. A tampered or
// compromised CDN file could have captured those passwords, and the CDN saw every
// visitor's IP address. They are now npm dependencies, pinned to the exact versions the
// page used before (package.json), and served from THIS server by the route below.
//
// SAFE BY CONSTRUCTION: only the files named in VENDOR_FILES can be served, looked up by
// an exact key in a Map. The requested name is never joined onto a path, so "../" tricks
// and names like "constructor" or "__proto__" simply find nothing and get a 404.
//
// The two LICENSE files are served alongside the code, because xterm's MIT licence asks
// for its copyright notice to accompany copies of the software.

import type { Express } from "express";
import fs from "fs";
import path from "path";

export interface VendorFile {
  /** Path inside node_modules. */
  file: string;
  /** The Content-Type to send (set explicitly: a file called "LICENSE" has no extension to go by). */
  type: string;
}

export const VENDOR_FILES: ReadonlyMap<string, VendorFile> = new Map<string, VendorFile>([
  ["xterm.css", { file: "@xterm/xterm/css/xterm.css", type: "text/css; charset=utf-8" }],
  ["xterm.js", { file: "@xterm/xterm/lib/xterm.js", type: "application/javascript; charset=utf-8" }],
  ["xterm-addon-fit.js", { file: "@xterm/addon-fit/lib/addon-fit.js", type: "application/javascript; charset=utf-8" }],
  // The canvas renderer draws the box and block characters itself, so frames and the logo have no gaps
  // at fractional display scaling (see DESIGN-RETRO-STAGE2.md).
  ["xterm-addon-canvas.js", { file: "@xterm/addon-canvas/lib/addon-canvas.js", type: "application/javascript; charset=utf-8" }],
  ["xterm-LICENSE.txt", { file: "@xterm/xterm/LICENSE", type: "text/plain; charset=utf-8" }],
  ["xterm-addon-fit-LICENSE.txt", { file: "@xterm/addon-fit/LICENSE", type: "text/plain; charset=utf-8" }],
  ["xterm-addon-canvas-LICENSE.txt", { file: "@xterm/addon-canvas/LICENSE", type: "text/plain; charset=utf-8" }],
]);

/** The project's node_modules (works from src/ under tsx and from dist/ after a build). */
export function defaultNodeModules(): string {
  return path.join(__dirname, "..", "node_modules");
}

/** The vendor files that are NOT on disk (e.g. `npm install` has not been run). */
export function missingVendorFiles(root: string = defaultNodeModules()): string[] {
  const missing: string[] = [];
  for (const [name, entry] of VENDOR_FILES) {
    if (!fs.existsSync(path.join(root, entry.file))) missing.push(name);
  }
  return missing;
}

/** Serves the vendor files at `<basePath>/vendor/<name>`. Register BEFORE the static
 *  middleware. Versions are pinned, so the files may be cached for a day. */
export function mountVendorAssets(app: Express, basePath: string, root: string = defaultNodeModules()): void {
  app.get(`${basePath}/vendor/:name`, (req, res) => {
    const entry = VENDOR_FILES.get(req.params.name);
    if (!entry) {
      res.status(404).type("text/plain").send("Not found.");
      return;
    }
    res.setHeader("Content-Type", entry.type);
    res.sendFile(path.join(root, entry.file), { maxAge: "1d" }, (err) => {
      if (err && !res.headersSent) res.status(404).type("text/plain").send("Not found.");
    });
  });
}
