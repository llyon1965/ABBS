// Checks the Emberhold module files without starting the game (run: npm run ember-modules [-- <folder>]).
// Prints which files would load and, for every file that would be refused, exactly why. Changes nothing.

import { loadModuleDir, MODULE_DIR } from "./modules";

const dir = process.argv[2] ?? MODULE_DIR;
const res = loadModuleDir(dir);
console.log(`Emberhold modules in ${dir}`);
console.log("");
if (res.accepted.length === 0 && res.rejected.length === 0) console.log("  (no module files found)");
for (const m of res.accepted) {
  console.log(`  OK       ${m.file}: "${m.title}" by ${m.author}${m.licence ? ` [${m.licence}]` : ""} - ${m.events} events, ${m.buildings} buildings`);
}
for (const r of res.rejected) console.log(`  REFUSED  ${r.file}: ${r.reason}`);
console.log("");
console.log(`${res.accepted.length} loaded, ${res.rejected.length} refused. (The game reads modules once, when it is first used after a server start.)`);
if (res.rejected.length > 0) process.exitCode = 1;
