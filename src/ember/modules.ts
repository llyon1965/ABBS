// Emberhold modules: extra woodland events and town buildings written by the sysop (or a module author) as plain
// JSON files in data/ember-modules/. A module is DATA, never code: every file is checked against a strict schema
// when the game first starts, a file with anything wrong in it is refused whole (and says why), and what a module
// can DO is limited to the fixed effects in events.ts (gold, hit points, experience - clamped to caps that grow
// with the hero's level). There is no in-app upload: the sysop places files on the server.
//
// File format (format 1):
//   { "format": 1, "module": "mossgate", "title": "The Mossgate Pack", "author": "A. Writer", "licence": "CC BY 4.0",
//     "events":    [ { "id": "toll", "text": "A troll ...", "minLevel": 1, "maxLevel": 12, "calling": "blade",
//                      "oncePerDay": true, "effects": [ { "kind": "gold", "base": -4, "perLevel": -2 } ] } ],
//     "buildings": [ { "id": "chapel", "key": "C", "name": "The Chapel", "text": "A quiet room ...",
//                      "minLevel": 1, "maxLevel": 12, "choices": [ { "label": "Pray", "text": "You pray.",
//                      "effects": [ { "kind": "hp", "base": 5, "perLevel": 2 } ] } ] } ] }
// Authors keep the copyright in their own modules; the "licence" line is only a label shown to the sysop.

import fs from "fs";
import path from "path";
import { Calling, CALLINGS, MAX_LEVEL } from "./data";
import { EmberBuilding, EmberChoice, EmberEvent, EventEffect, EffectKind } from "./events";

export const MODULE_LIMITS = {
  fileBytes: 24 * 1024,
  files: 20,
  eventsPerFile: 30,
  buildingsPerFile: 4,
  eventsTotal: 200,
  buildingsTotal: 12,
  effectsPerItem: 3,
  choicesPerBuilding: 4,
  base: 300,
  perLevel: 60,
} as const;
/** Letters the game itself uses in the town square: a building may not take them. */
export const RESERVED_KEYS = "TSAHBLIYQ";

export interface ModuleInfo { file: string; module: string; title: string; author: string; licence: string; events: number; buildings: number; }
export interface LoadedModules {
  events: EmberEvent[];
  buildings: EmberBuilding[];
  accepted: ModuleInfo[];
  rejected: Array<{ file: string; reason: string }>;
}
interface Parsed { info: Omit<ModuleInfo, "file">; events: EmberEvent[]; buildings: EmberBuilding[]; }
type Result<T> = { ok: true; value: T } | { ok: false; reason: string };

const PLAIN = /^[\x20-\x7e]+$/;
const ID = /^[a-z0-9][a-z0-9_-]{0,23}$/;
const MODULE_ID = /^[a-z0-9][a-z0-9-]{0,23}$/;
const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function text(v: unknown, what: string, max: number, optional = false): Result<string> {
  if (v === undefined && optional) return { ok: true, value: "" };
  if (typeof v !== "string" || v.length === 0 || v.length > max || !PLAIN.test(v) || v !== v.trim()) {
    return fail(`${what} must be 1-${max} plain printable characters with no leading or trailing space`);
  }
  return { ok: true, value: v };
}
function whole(v: unknown, what: string, lo: number, hi: number, dflt?: number): Result<number> {
  if (v === undefined && dflt !== undefined) return { ok: true, value: dflt };
  if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) return fail(`${what} must be a whole number from ${lo} to ${hi}`);
  return { ok: true, value: v };
}
function onlyKeys(o: Record<string, unknown>, allowed: string[], what: string): string | null {
  const extra = Object.keys(o).filter((k) => !allowed.includes(k));
  return extra.length ? `${what} has an unknown field "${extra[0].slice(0, 30)}"` : null;
}

function parseEffects(v: unknown, what: string, min: number): Result<EventEffect[]> {
  if (!Array.isArray(v) || v.length < min || v.length > MODULE_LIMITS.effectsPerItem) return fail(`${what}: effects must be a list of ${min}-${MODULE_LIMITS.effectsPerItem}`);
  const out: EventEffect[] = [];
  for (const e of v) {
    if (!isObj(e)) return fail(`${what}: an effect must be an object`);
    const bad = onlyKeys(e, ["kind", "base", "perLevel"], `${what}: an effect`);
    if (bad) return fail(bad);
    if (e.kind !== "gold" && e.kind !== "hp" && e.kind !== "xp") return fail(`${what}: effect kind must be gold, hp or xp`);
    const base = whole(e.base, `${what}: effect base`, -MODULE_LIMITS.base, MODULE_LIMITS.base);
    if (!base.ok) return base;
    const per = whole(e.perLevel, `${what}: effect perLevel`, -MODULE_LIMITS.perLevel, MODULE_LIMITS.perLevel, 0);
    if (!per.ok) return per;
    out.push({ kind: e.kind as EffectKind, base: base.value, perLevel: per.value });
  }
  return { ok: true, value: out };
}

function parseRange(o: Record<string, unknown>, what: string): Result<{ minLevel: number; maxLevel: number; calling?: Calling }> {
  const lo = whole(o.minLevel, `${what}: minLevel`, 1, MAX_LEVEL, 1);
  if (!lo.ok) return lo;
  const hi = whole(o.maxLevel, `${what}: maxLevel`, 1, MAX_LEVEL, MAX_LEVEL);
  if (!hi.ok) return hi;
  if (lo.value > hi.value) return fail(`${what}: minLevel is above maxLevel`);
  let calling: Calling | undefined;
  if (o.calling !== undefined) {
    if (typeof o.calling !== "string" || !Object.prototype.hasOwnProperty.call(CALLINGS, o.calling)) return fail(`${what}: calling must be blade, shadow or sage`);
    calling = o.calling as Calling;
  }
  return { ok: true, value: { minLevel: lo.value, maxLevel: hi.value, calling } };
}

/** Checks one module file's text. Never throws; on any problem returns the first reason. */
export function parseModule(raw: string): Result<Parsed> {
  if (Buffer.byteLength(raw, "utf8") > MODULE_LIMITS.fileBytes) return fail(`the file is over ${MODULE_LIMITS.fileBytes} bytes`);
  let j: unknown;
  try { j = JSON.parse(raw); } catch { return fail("the file is not valid JSON"); }
  if (!isObj(j)) return fail("the file must hold one JSON object");
  const bad = onlyKeys(j, ["format", "module", "title", "author", "licence", "events", "buildings"], "the file");
  if (bad) return fail(bad);
  if (j.format !== 1) return fail("format must be 1");
  if (typeof j.module !== "string" || !MODULE_ID.test(j.module)) return fail("module must be 1-24 lowercase letters, digits or dashes");
  const title = text(j.title, "title", 40); if (!title.ok) return title;
  const author = text(j.author, "author", 40); if (!author.ok) return author;
  const licence = text(j.licence, "licence", 60, true); if (!licence.ok) return licence;
  const evs = j.events === undefined ? [] : j.events, bds = j.buildings === undefined ? [] : j.buildings;
  if (!Array.isArray(evs) || evs.length > MODULE_LIMITS.eventsPerFile) return fail(`events must be a list of at most ${MODULE_LIMITS.eventsPerFile}`);
  if (!Array.isArray(bds) || bds.length > MODULE_LIMITS.buildingsPerFile) return fail(`buildings must be a list of at most ${MODULE_LIMITS.buildingsPerFile}`);
  if (evs.length + bds.length === 0) return fail("the module has no events and no buildings");
  const mod = j.module;
  const seen = new Set<string>();
  const events: EmberEvent[] = [];
  for (const e of evs) {
    if (!isObj(e)) return fail("an event must be an object");
    const b = onlyKeys(e, ["id", "text", "minLevel", "maxLevel", "calling", "oncePerDay", "effects"], "an event");
    if (b) return fail(b);
    if (typeof e.id !== "string" || !ID.test(e.id)) return fail("an event id must be 1-24 lowercase letters, digits, dash or underscore");
    if (seen.has(e.id)) return fail(`the id "${e.id}" is used twice`);
    seen.add(e.id);
    const what = `event "${e.id}"`;
    const t = text(e.text, `${what}: text`, 160); if (!t.ok) return t;
    const r = parseRange(e, what); if (!r.ok) return r;
    if (e.oncePerDay !== undefined && typeof e.oncePerDay !== "boolean") return fail(`${what}: oncePerDay must be true or false`);
    const ef = parseEffects(e.effects, what, 1); if (!ef.ok) return ef;
    events.push({ id: `${mod}.${e.id}`, text: t.value, ...r.value, oncePerDay: e.oncePerDay === true, effects: ef.value });
  }
  const buildings: EmberBuilding[] = [];
  const keys = new Set<string>();
  for (const b of bds) {
    if (!isObj(b)) return fail("a building must be an object");
    const bad2 = onlyKeys(b, ["id", "key", "name", "text", "minLevel", "maxLevel", "calling", "choices"], "a building");
    if (bad2) return fail(bad2);
    if (typeof b.id !== "string" || !ID.test(b.id)) return fail("a building id must be 1-24 lowercase letters, digits, dash or underscore");
    if (seen.has(b.id)) return fail(`the id "${b.id}" is used twice`);
    seen.add(b.id);
    const what = `building "${b.id}"`;
    if (typeof b.key !== "string" || !/^[A-Z]$/.test(b.key)) return fail(`${what}: key must be one capital letter`);
    if (RESERVED_KEYS.includes(b.key)) return fail(`${what}: the letter ${b.key} is used by the game itself`);
    if (keys.has(b.key)) return fail(`${what}: the letter ${b.key} is used twice in this file`);
    keys.add(b.key);
    const name = text(b.name, `${what}: name`, 24); if (!name.ok) return name;
    const t = text(b.text, `${what}: text`, 200); if (!t.ok) return t;
    const r = parseRange(b, what); if (!r.ok) return r;
    if (!Array.isArray(b.choices) || b.choices.length < 1 || b.choices.length > MODULE_LIMITS.choicesPerBuilding) return fail(`${what}: choices must be a list of 1-${MODULE_LIMITS.choicesPerBuilding}`);
    const choices: EmberChoice[] = [];
    for (const c of b.choices) {
      if (!isObj(c)) return fail(`${what}: a choice must be an object`);
      const bc = onlyKeys(c, ["label", "text", "effects"], `${what}: a choice`);
      if (bc) return fail(bc);
      const label = text(c.label, `${what}: choice label`, 40); if (!label.ok) return label;
      const ct = text(c.text, `${what}: choice text`, 160); if (!ct.ok) return ct;
      const ef = parseEffects(c.effects === undefined ? [] : c.effects, `${what}: choice`, 0); if (!ef.ok) return ef;
      choices.push({ label: label.value, text: ct.value, effects: ef.value });
    }
    buildings.push({ id: `${mod}.${b.id}`, key: b.key, name: name.value, text: t.value, ...r.value, choices });
  }
  return { ok: true, value: { info: { module: mod, title: title.value, author: author.value, licence: licence.value, events: events.length, buildings: buildings.length }, events, buildings } };
}

/** Checks a set of files together (module ids and building letters must be unique, totals capped). Files are taken in
 *  name order; the first to claim an id or letter keeps it and a later clash is refused with a reason. */
export function assembleModules(files: Array<{ file: string; text: string }>): LoadedModules {
  const out: LoadedModules = { events: [], buildings: [], accepted: [], rejected: [] };
  const mods = new Set<string>();
  const keys = new Set<string>();
  const sorted = [...files].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  for (const f of sorted) {
    if (out.accepted.length >= MODULE_LIMITS.files) { out.rejected.push({ file: f.file, reason: `more than ${MODULE_LIMITS.files} modules` }); continue; }
    const p = parseModule(f.text);
    if (!p.ok) { out.rejected.push({ file: f.file, reason: p.reason }); continue; }
    const { info, events, buildings } = p.value;
    if (mods.has(info.module)) { out.rejected.push({ file: f.file, reason: `module id "${info.module}" is already used by another file` }); continue; }
    const clash = buildings.find((b) => keys.has(b.key));
    if (clash) { out.rejected.push({ file: f.file, reason: `the letter ${clash.key} is already used by another module's building` }); continue; }
    if (out.events.length + events.length > MODULE_LIMITS.eventsTotal) { out.rejected.push({ file: f.file, reason: "too many events in all modules together" }); continue; }
    if (out.buildings.length + buildings.length > MODULE_LIMITS.buildingsTotal) { out.rejected.push({ file: f.file, reason: "too many buildings in all modules together" }); continue; }
    mods.add(info.module);
    for (const b of buildings) keys.add(b.key);
    out.events.push(...events);
    out.buildings.push(...buildings);
    out.accepted.push({ file: f.file, ...info });
  }
  return out;
}

/** Reads every *.json file in `dir` (a missing folder means no modules) and checks them. */
export function loadModuleDir(dir: string): LoadedModules {
  let names: string[];
  try { names = fs.readdirSync(dir).filter((n) => /^[A-Za-z0-9._-]+\.json$/.test(n)); } catch { return { events: [], buildings: [], accepted: [], rejected: [] }; }
  const files: Array<{ file: string; text: string }> = [];
  const tooBig: Array<{ file: string; reason: string }> = [];
  for (const n of names.sort().slice(0, 100)) {
    try {
      const full = path.join(dir, n);
      const st = fs.statSync(full);
      if (!st.isFile()) continue;
      if (st.size > MODULE_LIMITS.fileBytes) { tooBig.push({ file: n, reason: `the file is over ${MODULE_LIMITS.fileBytes} bytes` }); continue; }
      files.push({ file: n, text: fs.readFileSync(full, "utf8") });
    } catch (e) {
      tooBig.push({ file: n, reason: "the file could not be read" });
    }
  }
  const res = assembleModules(files);
  res.rejected.push(...tooBig);
  return res;
}

/** The folder the sysop puts modules in (next to the database). */
export const MODULE_DIR = path.join(__dirname, "..", "..", "data", "ember-modules");
