// Self-check of the word filter (run: npm run wf-check). No database and no
// server: it runs the real `obscenity` library through src/wordFilter.ts and
// checks the behaviour that matters - that everyday text, game names and the
// project's own words are NOT refused, that offensive text and the common ways
// of disguising it ARE, that the mild-swearing allowance and the whitelist work
// without opening a hole, and that a damaged settings file cannot crash anything.
// It exits non-zero if anything is wrong.
//
// (The offensive samples here are the mildest words that are still blocked:
// this file is a test, not a word list.)

import { BAD_WORD_MESSAGE, createFilter, DEFAULT_CONFIG, parseConfig, WordFilterConfig } from "./wordFilter";

let checks = 0;
let failures = 0;

function check(name: string, ok: boolean, detail = ""): void {
  checks++;
  if (!ok) {
    failures++;
    console.log(`FAIL  ${name}${detail ? "  (" + detail + ")" : ""}`);
  }
}

const filter = createFilter({ ...DEFAULT_CONFIG });

/** Every one of `texts` must (or must not) be refused. Reports the first offender. */
function all(expectBlocked: boolean, texts: string[]): { ok: boolean; wrong: string } {
  for (const t of texts) {
    if (filter.containsBadWord(t) !== expectBlocked) return { ok: false, wrong: t };
  }
  return { ok: true, wrong: "" };
}
function checkAll(name: string, expectBlocked: boolean, texts: string[]): void {
  const r = all(expectBlocked, texts);
  check(name, r.ok, r.wrong ? JSON.stringify(r.wrong) : "");
}

// ------------------------------------------------------- what must be ALLOWED
checkAll("everyday sentences are fine", false, [
  "Hello everyone, new here!",
  "What time is the meeting?",
  "I love this old game",
  "Has anyone beaten the Warlord?",
  "Selling 20 Tech Parts for 3000",
  "Thanks for the help",
  "My computer is a Commodore 128",
  "Can someone help with my password?",
  "I think the pirates are too easy",
  "See you tomorrow, same time",
]);

checkAll("the classic false-positive words are fine (the Scunthorpe problem)", false, [
  "Scunthorpe United",
  "assassin",
  "class of 1999",
  "classic car",
  "cocktail party",
  "Hancock",
  "Cockburn Street",
  "grape juice",
  "therapist",
  "Essex",
  "Sussex",
  "Middlesex",
  "Dickens",
  "Mount Cumberland",
  "basement",
  "compass",
  "passenger",
  "analysis",
  "canal",
  "Anthony",
  "Cassandra",
  "title",
  "button",
  "glass",
  "bass guitar",
]);

checkAll("harmless words the library alone would refuse are whitelisted", false, [
  "Penistone",
  "shiitake mushrooms",
  "Dick Tracy",
  "Moby Dick",
  "the cockpit door",
  "cocksure",
  "cumin seeds",
  "a cummerbund",
  "feckless youth",
  "human trafficking",
  "fire retardant",
  "pachinko parlour",
  "a mishit drive",
  "Vandyke beard",
  "pussycat",
  "rapeseed oil",
  "he rapped on the door",
  "rappelling down a cliff",
  "Annals of Mathematics",
  "take an analgesic",
  "cryptanalysis of the cipher",
  "a haboob swept in",
  "booby-trapped missile",
  "the booby prize",
]);

checkAll("ordinary mild swearing is allowed (policy: slurs and explicit terms only)", false, [
  "damn it",
  "what the hell",
  "crap game",
  "bloody hell",
  "big ass",
  "arse about",
  "you bastard",
  "piss off",
]);

const gameNames = [
  "Between Cards", "Boxing", "Darts", "Depth Charge", "Estimate", "Flight Pilot", "Hammurabi", "How Long", "Hurkle",
  "Invalid Number", "Journey", "Joust", "Luck-a-Chuck", "Lunar", "Nicomachus", "Paper Rock Scissors", "Win a Number",
  "X-Potion", "War", "Speedway", "Dice", "Play Cube", "Literature Quiz", "Find Boga", "Day of the Week", "Weatherman",
  "Bug", "Gunner", "LEM", "Hangman", "Star Trek", "Wordstar", "Football", "Dragonslayer", "Man-Eating Rabbit",
  "Galactic Space", "Dealer's Choice", "Battleship", "Quiz", "Basketball", "Hacker Master", "Presidential Campaign",
  "Quadrant Conflict", "All American Wrestling", "NUKEM!", "Slot Machine", "Double or Nothing",
];
checkAll("none of the 47 game names is refused", false, gameNames);

checkAll("none of NUKEM!'s 20 nations is refused", false, [
  "Valdoria", "Brennick", "Corvane", "Haldemar", "Tarsolia", "Zarkovia", "Pelinor", "Draskan", "Morvhal", "Quillan",
  "Amberlyn", "Ketterly", "Norhaven", "Silvara", "Marenko", "Khazral", "Omrakesh", "Zephyria", "Qarathi", "Sandmere",
]);

checkAll("typical handles and wrestler names are fine", false, [
  "TESTER", "SYSOP", "TRADER_7", "Space_Pirate", "Captain_Kirk", "Retro_Fan_64",
  "Iron Mike", "Hulk-O'Brien!", "A.J. Styles", "Big Bob 2", "The Destroyer", "Mad Dog Magee",
]);

check("an empty string is fine", !filter.containsBadWord(""));
check("the refusal message itself is clean", !filter.containsBadWord(BAD_WORD_MESSAGE));

// -------------------------------------------------------- what must be REFUSED
checkAll("plain offensive words are refused", true, ["fuck", "FUCK", "Fuck you", "what the fuck", "shit", "that is shit", "you fucking idiot"]);

checkAll("the usual disguises are refused (leet-speak, repeated letters, look-alikes)", true, [
  "sh1t", "sh!t", "fvck", "fuuuck", "shiiiit", "f0ck",
]);

checkAll("...and so are letters spread out with spaces or punctuation", true, [
  "f u c k", "f.u.c.k", "f_u_c_k", "f-u-c-k", "s h i t", "sh i t", "s.h.i.t",
]);

checkAll("a bad word after another word is still refused (word boundaries are kept)", true, [
  "you cock", "what a dick", "total pussy", "stupid cunt", "go away you cum",
]);

checkAll("the whitelist does not open a hole for the real words", true, [
  "cock", "cock pit", "dick", "pussy", "cum", "cumming", "rape", "raped", "fecking", "retard", "traffick", "c o c k", "c.o.c.k",
  "boob", "boobs", "boobies", "anal", "annal sex", "rapist",
]);

// ------------------------------------------------- the settings change behaviour
{
  const strict = createFilter({ allow: [], whitelist: [], block: [] });
  check("with no allowances the mild words the library knows are refused", strict.containsBadWord("big ass") && strict.containsBadWord("piss off") && strict.containsBadWord("you bastard"));
  check("with no whitelist the harmless look-alikes are refused again", strict.containsBadWord("Penistone") && strict.containsBadWord("the cockpit door"));
  check("...but the library's own protections remain (Scunthorpe, assassin)", !strict.containsBadWord("Scunthorpe United") && !strict.containsBadWord("assassin"));

  const custom = createFilter({ ...DEFAULT_CONFIG, block: ["frobnicate", "bad phrase"] });
  check("an added word is refused, in any case", custom.containsBadWord("please frobnicate it") && custom.containsBadWord("FROBNICATE"));
  check("an added phrase is refused however it is spaced", custom.containsBadWord("a bad phrase here") && custom.containsBadWord("badphrase") && custom.containsBadWord("bad.phrase") && custom.containsBadWord("BAD   PHRASE"));
  check("...and an added word does not disturb ordinary text", !custom.containsBadWord("Hello there") && !custom.containsBadWord("Scunthorpe"));
  check("an extra block does not undo the allowances", !custom.containsBadWord("damn it") && !custom.containsBadWord("big ass"));
}

// ----------------------------------------------------------- the settings file
{
  const defaults = parseConfig({});
  check("an empty settings object uses every default, with no warnings",
    defaults.warnings.length === 0 &&
      JSON.stringify(defaults.config.allow) === JSON.stringify(DEFAULT_CONFIG.allow) &&
      JSON.stringify(defaults.config.whitelist) === JSON.stringify(DEFAULT_CONFIG.whitelist) &&
      defaults.config.block.length === 0);

  const noAllow = parseConfig({ allow: [] });
  check("an explicit empty list is respected (the sysop can allow nothing)", noAllow.config.allow.length === 0 && noAllow.config.whitelist.length === DEFAULT_CONFIG.whitelist.length);

  const tidy = parseConfig({ block: ["Foo Bar", "  baz  ", "foo bar", "BAZ"] });
  check("entries are trimmed, lower-cased and de-duplicated", JSON.stringify(tidy.config.block) === JSON.stringify(["foo bar", "baz"]), JSON.stringify(tidy.config.block));

  const bad = parseConfig({ block: ["a|b", "[x]", "", "?", 5, "x".repeat(41), "ok word"] });
  check("entries with special characters, empty ones, non-text and over-long ones are ignored with a warning each",
    JSON.stringify(bad.config.block) === JSON.stringify(["ok word"]) && bad.warnings.length === 6, `${JSON.stringify(bad.config.block)} / ${bad.warnings.length} warnings`);

  const notList = parseConfig({ allow: "ass" });
  check("a setting that is not a list falls back to the default, with a warning",
    JSON.stringify(notList.config.allow) === JSON.stringify(DEFAULT_CONFIG.allow) && notList.warnings.length === 1);

  for (const odd of [null, [], "text", 5, true]) {
    const r = parseConfig(odd);
    check(`a settings file that is ${JSON.stringify(odd)} falls back to the defaults, with a warning`, r.warnings.length === 1 && JSON.stringify(r.config) === JSON.stringify(DEFAULT_CONFIG));
  }

  // Whichever way a configuration is produced, changing it must never change the defaults.
  const before = JSON.stringify(DEFAULT_CONFIG);
  for (const source of [parseConfig({}), parseConfig(null), parseConfig({ allow: "x" }), parseConfig({ block: ["a"] })]) {
    source.config.allow.push("tampered");
    source.config.whitelist.push("tampered");
    source.config.block.push("tampered");
  }
  check("the defaults cannot be changed through any parsed copy", JSON.stringify(DEFAULT_CONFIG) === before);

  let threw = false;
  try {
    const weird: WordFilterConfig = parseConfig({ block: ["a b c", "123", "x"], allow: ["ass"], whitelist: ["z z"] }).config;
    const f = createFilter(weird);
    f.containsBadWord("anything at all");
  } catch {
    threw = true;
  }
  check("odd but valid settings never crash the filter", !threw);
}

console.log(`\n${checks} checks, ${failures} failed.`);
if (failures > 0) process.exitCode = 1;
else console.log("All word-filter checks passed.");
