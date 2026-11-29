// The bad-words filter (hardening item 2). Decides whether a piece of
// member-typed text that OTHER members will see contains language this BBS does
// not allow: handles, wrestler names, board subjects and messages, file
// descriptions. (Private messages are deliberately not filtered - see the
// project roadmap.)
//
// The word list and the matching tricks come from the maintained `obscenity`
// library (MIT), which handles the things a hand-written list gets wrong:
// leet-speak ("sh1t"), repeated letters ("fuuuck"), look-alike characters, and
// innocent words that merely CONTAIN a bad one ("Scunthorpe", "assassin").
// This module adds three things on top:
//
//   * it also catches letters spaced out or separated by punctuation
//     ("f u c k", "f.u.c.k"), which the library's recommended setup leaves alone
//     to avoid false positives - tested to be safe, see wordFilterCheck.ts;
//   * `allow`: mild words the library blocks that this BBS lets through
//     ("ass", "arse", "bastard", "piss" - policy: slurs and explicit terms only,
//     ordinary mild swearing is fine);
//   * `whitelist`: harmless text the library wrongly flags (the town of
//     Penistone, shiitake mushrooms, "Dick Tracy"); and `block`: extra words.
//
// All three lists live in data/wordfilter.json, written with sensible defaults
// the first time the server runs and editable by the sysop (restart to apply).
//
// NO FILTER IS PERFECT. A determined person will find a spelling that gets
// through, and it cannot judge context. It reduces casual abuse; the posting
// rate limits and the sysop's own moderation do the rest.

import fs from "fs";
import path from "path";
import {
  DataSet,
  RegExpMatcher,
  englishDataset,
  englishRecommendedBlacklistMatcherTransformers,
  englishRecommendedWhitelistMatcherTransformers,
  parseRawPattern,
  skipNonAlphabeticTransformer,
} from "obscenity";

export interface WordFilterConfig {
  /** Words the built-in list blocks but this BBS allows (mild swearing). */
  allow: string[];
  /** Harmless text that contains a blocked word: place names, given names, food. */
  whitelist: string[];
  /** Extra words to block. */
  block: string[];
}

export const DEFAULT_CONFIG: WordFilterConfig = {
  allow: ["ass", "arse", "bastard", "piss"],
  whitelist: [
    "penistone",
    "shiitake",
    "dick tracy",
    "moby dick",
    "cockpit",
    "cocksure",
    "cockswain",
    "cumin",
    "cummerbund",
    "cummins",
    "feckless",
    "trafficking",
    "trafficked",
    "trafficker",
    "pachinko",
    "retardant",
    "mishit",
    "vandyke",
    "pussycat",
    "pussyfoot",
    "rapeseed",
    "rapped",
    "rappel",
    "rappelled",
    "rappelling",
    "rappeled",
    "rappeling",
    "annals",
    "annalist",
    "analgesic",
    "analgesics",
    "analgesia",
    "cryptanalysis",
    "cryptanalyst",
    "haboob",
    "booby",
  ],
  block: [],
};

/** A fresh copy of the defaults (the lists are copied too, so nothing a caller
 *  does to the result can change the defaults themselves). */
function defaultConfig(): WordFilterConfig {
  return { allow: [...DEFAULT_CONFIG.allow], whitelist: [...DEFAULT_CONFIG.whitelist], block: [...DEFAULT_CONFIG.block] };
}

/** What a member is told when their text is refused. It does not say WHICH
 *  word, so the list cannot be probed one guess at a time. */
export const BAD_WORD_MESSAGE = "Please reword that - it contains language that isn't allowed here.";

/** The longest entry accepted in the config file. */
const MAX_ENTRY_LENGTH = 40;

export interface ParsedConfig {
  config: WordFilterConfig;
  warnings: string[];
}

/**
 * Reads the contents of data/wordfilter.json. Anything missing falls back to the
 * default for that list; an entry that is not plain letters/digits/spaces is
 * ignored with a warning (the library's pattern syntax gives some punctuation a
 * special meaning, and a typo must never be able to crash the server).
 */
export function parseConfig(json: unknown): ParsedConfig {
  const warnings: string[] = [];
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return { config: defaultConfig(), warnings: ["wordfilter.json is not a JSON object: using the defaults."] };
  }
  const record = json as Record<string, unknown>;

  const list = (key: keyof WordFilterConfig): string[] => {
    const value = record[key];
    if (value === undefined) return [...DEFAULT_CONFIG[key]];
    if (!Array.isArray(value)) {
      warnings.push(`wordfilter.json: "${key}" must be a list: using the default.`);
      return [...DEFAULT_CONFIG[key]];
    }
    const out: string[] = [];
    for (const entry of value) {
      const text = typeof entry === "string" ? entry.trim().toLowerCase().replace(/\s+/g, " ") : "";
      if (text.length >= 1 && text.length <= MAX_ENTRY_LENGTH && /^[a-z0-9 ]+$/.test(text)) {
        if (!out.includes(text)) out.push(text);
      } else {
        warnings.push(`wordfilter.json: ignored an entry in "${key}" (letters, digits and spaces only, up to ${MAX_ENTRY_LENGTH}).`);
      }
    }
    return out;
  };

  return { config: { allow: list("allow"), whitelist: list("whitelist"), block: list("block") }, warnings };
}

export interface WordFilter {
  containsBadWord(text: string): boolean;
}

/** Builds a filter from a configuration. Pure: no file access. */
export function createFilter(config: WordFilterConfig): WordFilter {
  const dataset = new DataSet<{ originalWord: string }>().addAll(englishDataset);

  const allowed = new Set(config.allow);
  dataset.removePhrasesIf((phrase) => allowed.has((phrase.metadata?.originalWord ?? "").toLowerCase()));

  if (config.whitelist.length > 0) {
    dataset.addPhrase((phrase) => {
      let builder = phrase.setMetadata({ originalWord: "(whitelist)" });
      for (const term of config.whitelist) builder = builder.addWhitelistedTerm(term);
      return builder;
    });
  }
  for (const word of config.block) {
    // A phrase's spaces are dropped from the pattern: the space-ignoring matcher
    // removes spaces from the TEXT too, so "bad phrase", "badphrase" and
    // "bad.phrase" are all caught (a pattern WITH a space would only match the first).
    dataset.addPhrase((phrase) =>
      phrase.setMetadata({ originalWord: word }).addPattern(parseRawPattern(word.replace(/ /g, "")))
    );
  }

  const built = dataset.build();
  // TWO matchers, and text is refused if EITHER fires:
  //   * the library's recommended setup (leet-speak, look-alikes, repeated
  //     letters), which respects WORD BOUNDARIES - so ordinary sentences are
  //     judged word by word ("you cock" is caught; "cocktail" is not);
  //   * the same plus ignoring spaces and punctuation, which catches letters
  //     spread out to dodge the filter ("f u c k", "f.u.c.k"). On its own this
  //     one is NOT enough: removing the spaces also removes the word boundaries
  //     some patterns need, so "you cock" would slip through. Together they can
  //     only refuse MORE than the standard matcher alone, never less.
  const plain = new RegExpMatcher({
    ...built,
    blacklistMatcherTransformers: englishRecommendedBlacklistMatcherTransformers,
    whitelistMatcherTransformers: englishRecommendedWhitelistMatcherTransformers,
  });
  const spaced = new RegExpMatcher({
    ...built,
    blacklistMatcherTransformers: [...englishRecommendedBlacklistMatcherTransformers, skipNonAlphabeticTransformer()],
    whitelistMatcherTransformers: englishRecommendedWhitelistMatcherTransformers,
  });
  return {
    containsBadWord: (text: string): boolean => text.length > 0 && (plain.hasMatch(text) || spaced.hasMatch(text)),
  };
}

const CONFIG_PATH = path.join(__dirname, "..", "data", "wordfilter.json");

/**
 * Loads data/wordfilter.json, creating it (with the defaults and a note on how
 * to edit it) if it does not exist. A damaged file never stops the server: the
 * defaults are used and a warning is printed.
 */
export function loadConfigFile(file = CONFIG_PATH): WordFilterConfig {
  try {
    if (!fs.existsSync(file)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const template = {
        _comment:
          "Edit this file and restart the server. allow: words the built-in list blocks but this BBS " +
          "allows. whitelist: harmless text that contains a blocked word (names, places, food). " +
          "block: extra words to block. Letters, digits and spaces only.",
        ...DEFAULT_CONFIG,
      };
      fs.writeFileSync(file, JSON.stringify(template, null, 2) + "\n", "utf8");
      console.log(`Word filter: wrote the default settings to ${file}`);
      return defaultConfig();
    }
    const parsed = parseConfig(JSON.parse(fs.readFileSync(file, "utf8")));
    for (const warning of parsed.warnings) console.log(`Word filter: ${warning}`);
    return parsed.config;
  } catch (err) {
    console.log(`Word filter: could not read ${file} (${(err as Error).message}): using the defaults.`);
    return defaultConfig();
  }
}

let shared: WordFilter | undefined;

/** Does this text contain language that is not allowed here? The filter is built
 *  the first time it is needed. */
export function containsBadWord(text: string): boolean {
  if (!shared) shared = createFilter(loadConfigFile());
  return shared.containsBadWord(text);
}
