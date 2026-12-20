// The BBS's sysop-written texts (News, About, the login disclaimer, and per-level News) for the admin web page.
// They live in the system_texts table (key -> body); db.ts reads them for the callers. This module only
// validates and writes them, against a database handle passed in, so the self-check can use its own.
//
// Rules, so a text can never harm a caller's terminal or the screen layout:
//   * only these keys exist: about, disclaimer, news, and news_0 ... news_9 (News shown ONLY to callers at that
//     exact security level - db.ts getNewsForLevel);
//   * control characters (escape sequences, bell, ...) and bidi-override characters are removed, exactly the set
//     textSafety.ts removes; new lines are kept; tabs become four spaces;
//   * at most MAX_TEXT_CHARS characters and MAX_TEXT_LINES lines, and never empty (an empty text would show as
//     "(no content set)"). The three main texts cannot be removed; a per-level News can (the general one then
//     shows for that level again).

import type Database from "better-sqlite3";

export const MAX_TEXT_CHARS = 8000;
export const MAX_TEXT_LINES = 200;

export interface TextEntry {
  key: string;
  label: string;
  body: string;
  /** True for the three main texts, which cannot be removed. */
  core: boolean;
}

const CORE: ReadonlyArray<{ key: string; label: string }> = [
  { key: "news", label: "News (menu N, and shown once a day at login)" },
  { key: "about", label: "About this BBS (menu I)" },
  { key: "disclaimer", label: "Login disclaimer and privacy notice (shown after login)" },
];

const OVERRIDE = /^news_[0-9]$/;

export const isCoreKey = (key: string): boolean => CORE.some((c) => c.key === key);
export const isOverrideKey = (key: string): boolean => OVERRIDE.test(key);
export const isTextKey = (key: string): boolean => isCoreKey(key) || isOverrideKey(key);

export function labelFor(key: string): string {
  const core = CORE.find((c) => c.key === key);
  return core ? core.label : `News for callers at security level ${key.slice(5)} only (replaces the general News for them)`;
}

/** The text as it will be stored: one spelling of a new line, no unsafe characters, no trailing blank space. */
export function cleanText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "    ")
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/[ \n]+$/, "");
}

function ensureTable(db: Database.Database): void {
  db.exec("CREATE TABLE IF NOT EXISTS system_texts (key TEXT PRIMARY KEY, body TEXT NOT NULL)");
}

/** The three main texts (empty if missing) and any per-level News that exists, in that order. */
export function listTexts(db: Database.Database): TextEntry[] {
  ensureTable(db);
  const rows = db.prepare("SELECT key, body FROM system_texts").all() as Array<{ key: string; body: string }>;
  const byKey = new Map(rows.map((r) => [r.key, r.body]));
  const out: TextEntry[] = CORE.map((c) => ({ key: c.key, label: c.label, body: byKey.get(c.key) ?? "", core: true }));
  for (let level = 0; level <= 9; level++) {
    const key = `news_${level}`;
    const body = byKey.get(key);
    if (body !== undefined) out.push({ key, label: labelFor(key), body, core: false });
  }
  return out;
}

export type TextResult = { ok: true; message: string; changed: boolean } | { ok: false; reason: string };

export function saveText(db: Database.Database, key: string, raw: string): TextResult {
  if (!isTextKey(key)) return { ok: false, reason: `There is no text called "${key}".` };
  const body = cleanText(raw);
  if (body === "") return { ok: false, reason: "A text cannot be empty." + (isOverrideKey(key) ? " To go back to the general News, remove this one instead." : "") };
  if (body.length > MAX_TEXT_CHARS) return { ok: false, reason: `That is ${body.length} characters; the most is ${MAX_TEXT_CHARS}.` };
  const lines = body.split("\n").length;
  if (lines > MAX_TEXT_LINES) return { ok: false, reason: `That is ${lines} lines; the most is ${MAX_TEXT_LINES}.` };
  ensureTable(db);
  const old = db.prepare("SELECT body FROM system_texts WHERE key = ?").get(key) as { body: string } | undefined;
  if (old && old.body === body) return { ok: true, message: `${key}: no change.`, changed: false };
  db.prepare("INSERT INTO system_texts (key, body) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET body = excluded.body").run(key, body);
  return { ok: true, message: `${key} saved (${body.length} characters, ${lines} line${lines === 1 ? "" : "s"}).`, changed: true };
}

export function removeText(db: Database.Database, key: string): TextResult {
  if (!isTextKey(key)) return { ok: false, reason: `There is no text called "${key}".` };
  if (isCoreKey(key)) return { ok: false, reason: `"${key}" is one of the main texts and cannot be removed; edit it instead.` };
  ensureTable(db);
  const n = db.prepare("DELETE FROM system_texts WHERE key = ?").run(key).changes;
  return n === 0 ? { ok: true, message: `${key}: nothing to remove.`, changed: false } : { ok: true, message: `${key} removed; callers at that level see the general News again.`, changed: true };
}
