// Areas (1.4.0): the message boards and the file catalogues, and the CATEGORIES they are grouped under.
//
// Nothing here is hard-coded. A category is a row in the `categories` table (a name, a sort order and
// which kind of area it groups: "board" or "catalog"); a board or catalogue joins one by `category_id`.
// An area with no category is simply listed last, under "Other", once any category exists - so a newly
// added area is never invisible, and a BBS that uses no categories looks exactly as it did before.
//
// An area can also be HIDDEN (`hidden` = 1): the data stays, but callers no longer see it. That is the
// safe way to retire a busy board or catalogue; removing one is allowed only when it is empty.
//
// The sysop manages all of this with `node dist/areasRun.js ...` (see areasRun.ts) - deliberately NOT from
// inside the BBS, as with the other sysop tools. Every command is a function of an open database, so the
// self-check (areasCheck.ts) runs the REAL code against real in-memory databases.

import type Database from "better-sqlite3";

export type AreaKind = "board" | "catalog";
export type AreaResult = { ok: true; changed: boolean; message: string } | { ok: false; reason: string };

export const MAX_AREA_NAME = 80;
export const MAX_CATEGORY_NAME = 40;
export const MAX_CATALOG_DESCRIPTION = 120;
export const MAX_LEVEL = 9;
export const OTHER_HEADING = "Other";

const ok = (message: string, changed = true): AreaResult => ({ ok: true, changed, message });
const fail = (reason: string): AreaResult => ({ ok: false, reason });
const tableOf = (kind: AreaKind): string => (kind === "board" ? "boards" : "catalogs");
const nounOf = (kind: AreaKind): string => (kind === "board" ? "message board" : "file catalogue");
/** Control characters become spaces, runs of whitespace collapse, ends are trimmed. */
const clean = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim();
const asInt = (text: string | undefined, lo: number, hi: number): number | undefined => {
  if (text === undefined || !/^\d{1,6}$/.test(text.trim())) return undefined;
  const n = parseInt(text.trim(), 10);
  return n >= lo && n <= hi ? n : undefined;
};

// ---- schema -------------------------------------------------------------------------------------------

/** Creates the categories table and adds category_id / hidden to boards and catalogs. Safe on every
 *  start (fresh database, already migrated, or an old one): each step checks first. Existing areas get
 *  no category and are not hidden, so nothing changes for anyone until the sysop sets categories up. */
export function migrateAreaSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK (kind IN ('board', 'catalog')),
      name TEXT NOT NULL COLLATE NOCASE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      UNIQUE (kind, name)
    );
  `);
  for (const table of ["boards", "catalogs"]) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "category_id")) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN category_id INTEGER`);
      console.log(`Migrated: added ${table}.category_id.`);
    }
    if (!cols.some((c) => c.name === "hidden")) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0`);
      console.log(`Migrated: added ${table}.hidden.`);
    }
  }
}

// ---- what callers see ---------------------------------------------------------------------------------

/** One board or catalogue as the lists show it. */
export interface AreaRow {
  id: number;
  name: string;
  read_level: number;
  post_level: number;
  category_id: number | null;
  category_name: string | null;
  hidden: number;
}

/** The areas a member at `level` may read, hidden ones left out, in LIST ORDER: category by category
 *  (in the sysop's sort order), uncategorised areas last, and by id within each. Callers type the
 *  POSITION in this list, never the id, so reordering categories never breaks anything. */
export function listAreasForLevel(db: Database.Database, kind: AreaKind, level: number): AreaRow[] {
  return db
    .prepare(
      `SELECT a.*, c.name AS category_name
       FROM ${tableOf(kind)} a LEFT JOIN categories c ON c.id = a.category_id
       WHERE a.read_level <= ? AND a.hidden = 0
       ORDER BY (c.id IS NULL), c.sort_order, c.id, a.id`
    )
    .all(level) as AreaRow[];
}

/** The heading to print above list item `i`, or "" when it needs none. A heading is wanted when any
 *  area in the list has a category, and then at the start of each run of areas with the same category;
 *  areas with none are gathered under OTHER_HEADING. The plain name is returned (the screen code paints
 *  and sanitises it). */
export function headingFor(rows: ReadonlyArray<{ category_name: string | null }>, i: number): string {
  if (!rows.some((r) => r.category_name !== null)) return "";
  const name = rows[i].category_name ?? OTHER_HEADING;
  if (i > 0 && (rows[i - 1].category_name ?? OTHER_HEADING) === name) return "";
  return name;
}

// ---- lookups ------------------------------------------------------------------------------------------

interface CategoryRef { id: number; name: string; sort_order: number }
interface AreaRef { id: number; name: string; category_id: number | null; hidden: number }

function findCategory(db: Database.Database, kind: AreaKind, ref: string): CategoryRef | undefined {
  const r = ref.trim();
  if (/^\d+$/.test(r)) {
    const byId = db.prepare("SELECT id, name, sort_order FROM categories WHERE kind = ? AND id = ?").get(kind, parseInt(r, 10)) as CategoryRef | undefined;
    if (byId) return byId;
  }
  return db.prepare("SELECT id, name, sort_order FROM categories WHERE kind = ? AND name = ?").get(kind, r) as CategoryRef | undefined;
}

function findArea(db: Database.Database, kind: AreaKind, ref: string): AreaRef | undefined {
  const r = ref.trim();
  const t = tableOf(kind);
  if (/^\d+$/.test(r)) {
    const byId = db.prepare(`SELECT id, name, category_id, hidden FROM ${t} WHERE id = ?`).get(parseInt(r, 10)) as AreaRef | undefined;
    if (byId) return byId;
  }
  return db.prepare(`SELECT id, name, category_id, hidden FROM ${t} WHERE name = ? COLLATE NOCASE`).get(r) as AreaRef | undefined;
}

function categoryNames(db: Database.Database, kind: AreaKind): string {
  const rows = db.prepare("SELECT id, name FROM categories WHERE kind = ? ORDER BY sort_order, id").all(kind) as Array<{ id: number; name: string }>;
  return rows.length === 0 ? "(there are none yet)" : rows.map((c) => `${c.id} = ${c.name}`).join(", ");
}

const noArea = (db: Database.Database, kind: AreaKind, ref: string): AreaResult => {
  const rows = db.prepare(`SELECT id, name FROM ${tableOf(kind)} ORDER BY id`).all() as Array<{ id: number; name: string }>;
  const list = rows.length === 0 ? "(there are none)" : rows.map((a) => `${a.id} = ${a.name}`).join("; ");
  return fail(`No ${nounOf(kind)} matches "${ref}". Available: ${list}`);
};

const noCategory = (db: Database.Database, kind: AreaKind, ref: string): AreaResult =>
  fail(`No ${nounOf(kind)} category matches "${ref}". Available: ${categoryNames(db, kind)}`);

// ---- the report ---------------------------------------------------------------------------------------

/** Everything, as plain text: categories in order, their areas under them, then uncategorised ones. */
export function report(db: Database.Database): string {
  const lines: string[] = [];
  for (const kind of ["board", "catalog"] as const) {
    const count = kind === "board" ? "(SELECT COUNT(*) FROM posts WHERE board_id = a.id)" : "(SELECT COUNT(*) FROM files WHERE catalog_id = a.id)";
    const unit = kind === "board" ? "post" : "file";
    const areas = db.prepare(`SELECT a.*, ${count} AS n FROM ${tableOf(kind)} a ORDER BY a.id`).all() as Array<AreaRow & { n: number }>;
    const cats = db.prepare("SELECT id, name, sort_order FROM categories WHERE kind = ? ORDER BY sort_order, id").all(kind) as CategoryRef[];
    const line = (a: AreaRow & { n: number }): string =>
      `      ${String(a.id).padStart(3)}  ${a.name}   read ${a.read_level}, post ${a.post_level}, ${a.n} ${unit}${a.n === 1 ? "" : "s"}${a.hidden ? "   [HIDDEN]" : ""}`;

    lines.push(kind === "board" ? "MESSAGE BOARDS" : "FILE CATALOGUES");
    if (areas.length === 0 && cats.length === 0) lines.push("  (none)");
    for (const c of cats) {
      lines.push(`  Category ${c.id}: ${c.name}   (sort order ${c.sort_order})`);
      const inside = areas.filter((a) => a.category_id === c.id);
      if (inside.length === 0) lines.push("      (empty)");
      for (const a of inside) lines.push(line(a));
    }
    const loose = areas.filter((a) => a.category_id === null || !cats.some((c) => c.id === a.category_id));
    if (loose.length > 0) {
      lines.push(cats.length > 0 ? `  No category (listed under "${OTHER_HEADING}")` : "  No categories yet");
      for (const a of loose) lines.push(line(a));
    }
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}

/** What the admin web page shows: for each kind, its categories (in sort order) and EVERY area (hidden ones
 *  included, with a count of posts or files) - the page does the grouping itself. */
export interface OverviewCategory { id: number; name: string; sort_order: number }
export interface OverviewArea {
  id: number;
  name: string;
  description: string | null; // catalogues only
  read_level: number;
  post_level: number;
  category_id: number | null;
  hidden: number;
  count: number;
}
export interface AreaOverview {
  boards: { categories: OverviewCategory[]; areas: OverviewArea[] };
  catalogs: { categories: OverviewCategory[]; areas: OverviewArea[] };
}

export function areaOverview(db: Database.Database): AreaOverview {
  const one = (kind: AreaKind): AreaOverview["boards"] => {
    const count = kind === "board" ? "(SELECT COUNT(*) FROM posts WHERE board_id = a.id)" : "(SELECT COUNT(*) FROM files WHERE catalog_id = a.id)";
    const description = kind === "catalog" ? "a.description" : "NULL";
    const areas = db
      .prepare(`SELECT a.id, a.name, ${description} AS description, a.read_level, a.post_level, a.category_id, a.hidden, ${count} AS count FROM ${tableOf(kind)} a ORDER BY a.id`)
      .all() as OverviewArea[];
    const categories = db.prepare("SELECT id, name, sort_order FROM categories WHERE kind = ? ORDER BY sort_order, id").all(kind) as OverviewCategory[];
    return { categories, areas };
  };
  return { boards: one("board"), catalogs: one("catalog") };
}

// ---- commands -----------------------------------------------------------------------------------------

export const AREA_USAGE = [
  "Usage: node dist/areasRun.js <command> ...        (names with spaces go in quotes)",
  "  list",
  "  category add|rename|order|remove  <board|catalog> <category> ...",
  "      category add    board \"The BBS\" [--order=N]",
  "      category rename board \"The BBS\" \"Our BBS\"",
  "      category order  board \"The BBS\" 20",
  "      category remove board \"The BBS\"      (its areas become uncategorised; nothing is deleted)",
  "  board|catalog add     \"Name\" [--category=NAME|ID] [--read=N] [--post=N]   (catalog: [--description=TEXT])",
  "  board|catalog move    <area> <category>      or  <area> --none   (no category)",
  "  board|catalog rename  <area> \"New name\"",
  "  board|catalog levels  <area> [--read=N] [--post=N]",
  "  board|catalog hide    <area>                 (callers stop seeing it; nothing is deleted)",
  "  board|catalog show    <area>",
  "  board|catalog remove  <area>                 (only if it holds no posts / files)",
  "  catalog describe      <area> \"Text\"",
  "An <area> or <category> is its id or its exact name (any capitalisation).",
].join("\n");

const OPTIONS = new Set(["order", "category", "read", "post", "description", "none"]);

/** Runs one command, given exactly as typed after `areasRun.js`. Returns what to tell the sysop. */
export function runAreaCommand(db: Database.Database, args: string[]): AreaResult {
  const opts = new Map<string, string>();
  const flags = new Set<string>();
  const pos: string[] = [];
  for (const a of args) {
    if (a === "--dev-seed") continue; // read by db.ts itself
    const m = /^--([a-z]+)(?:=(.*))?$/.exec(a);
    if (m) {
      if (!OPTIONS.has(m[1])) return fail(`Unknown option: ${a}`);
      if (m[2] === undefined) flags.add(m[1]);
      else opts.set(m[1], m[2]);
    } else {
      pos.push(a);
    }
  }

  const [noun, verb, ...rest] = pos;
  if (noun === undefined) return fail("Give a command.\n" + AREA_USAGE);
  if (noun === "list") return pos.length === 1 ? ok(report(db), false) : fail("`list` takes nothing else.");
  if (noun === "category") return categoryCommand(db, verb, rest, opts);
  if (noun === "board" || noun === "catalog") return areaCommand(db, noun, verb, rest, opts, flags);
  return fail(`Unknown command "${noun}".\n` + AREA_USAGE);
}

function categoryCommand(db: Database.Database, verb: string | undefined, rest: string[], opts: Map<string, string>): AreaResult {
  const kind = rest[0];
  if (kind !== "board" && kind !== "catalog") return fail('After "category <verb>" give board or catalog.\n' + AREA_USAGE);
  const args = rest.slice(1);
  const need = (n: number, usage: string): AreaResult | null => (args.length === n ? null : fail(`Expected: ${usage}  (put names with spaces in quotes)`));

  if (verb === "add") {
    const bad = need(1, `category add ${kind} "Name" [--order=N]`);
    if (bad) return bad;
    const name = clean(args[0]);
    if (name === "") return fail("The category name is empty.");
    if (name.length > MAX_CATEGORY_NAME) return fail(`The category name is ${name.length} characters; the limit is ${MAX_CATEGORY_NAME}.`);
    let order: number;
    if (opts.has("order")) {
      const o = asInt(opts.get("order"), 0, 100000);
      if (o === undefined) return fail("--order= must be a whole number from 0 to 100000.");
      order = o;
    } else {
      order = ((db.prepare("SELECT MAX(sort_order) AS m FROM categories WHERE kind = ?").get(kind) as { m: number | null }).m ?? 0) + 10;
    }
    if (findCategory(db, kind, name)) return fail(`There is already a ${nounOf(kind)} category called "${name}".`);
    const info = db.prepare("INSERT INTO categories (kind, name, sort_order) VALUES (?, ?, ?)").run(kind, name, order);
    return ok(`Added ${nounOf(kind)} category ${info.lastInsertRowid}: "${name}" (sort order ${order}).`);
  }

  if (verb === "rename") {
    const bad = need(2, `category rename ${kind} <category> "New name"`);
    if (bad) return bad;
    const c = findCategory(db, kind, args[0]);
    if (!c) return noCategory(db, kind, args[0]);
    const name = clean(args[1]);
    if (name === "") return fail("The new name is empty.");
    if (name.length > MAX_CATEGORY_NAME) return fail(`The name is ${name.length} characters; the limit is ${MAX_CATEGORY_NAME}.`);
    const clash = findCategory(db, kind, name);
    if (clash && clash.id !== c.id) return fail(`There is already a ${nounOf(kind)} category called "${name}".`);
    db.prepare("UPDATE categories SET name = ? WHERE id = ?").run(name, c.id);
    return ok(`Renamed category ${c.id} from "${c.name}" to "${name}".`);
  }

  if (verb === "order") {
    const bad = need(2, `category order ${kind} <category> <number>`);
    if (bad) return bad;
    const c = findCategory(db, kind, args[0]);
    if (!c) return noCategory(db, kind, args[0]);
    const o = asInt(args[1], 0, 100000);
    if (o === undefined) return fail("The sort order must be a whole number from 0 to 100000 (lower comes first).");
    db.prepare("UPDATE categories SET sort_order = ? WHERE id = ?").run(o, c.id);
    return ok(`Category "${c.name}" now has sort order ${o}.`);
  }

  if (verb === "remove") {
    const bad = need(1, `category remove ${kind} <category>`);
    if (bad) return bad;
    const c = findCategory(db, kind, args[0]);
    if (!c) return noCategory(db, kind, args[0]);
    const freed = db.transaction((): number => {
      const n = db.prepare(`UPDATE ${tableOf(kind)} SET category_id = NULL WHERE category_id = ?`).run(c.id).changes;
      db.prepare("DELETE FROM categories WHERE id = ?").run(c.id);
      return n;
    })();
    return ok(`Removed category "${c.name}". ${freed} ${freed === 1 ? "area is" : "areas are"} now uncategorised; nothing else was deleted.`);
  }

  return fail(`Unknown category command "${verb ?? ""}".\n` + AREA_USAGE);
}

function areaCommand(
  db: Database.Database,
  kind: AreaKind,
  verb: string | undefined,
  rest: string[],
  opts: Map<string, string>,
  flags: Set<string>
): AreaResult {
  const t = tableOf(kind);
  const noun = nounOf(kind);
  const need = (n: number, usage: string): AreaResult | null => (rest.length === n ? null : fail(`Expected: ${usage}  (put names with spaces in quotes)`));
  const level = (name: string): number | undefined | null => {
    // null = not given, undefined = given but invalid
    if (!opts.has(name)) return null;
    return asInt(opts.get(name), 0, MAX_LEVEL);
  };

  if (verb === "add") {
    const bad = need(1, `${kind} add "Name" [--category=NAME|ID] [--read=N] [--post=N]`);
    if (bad) return bad;
    const name = clean(rest[0]);
    if (name === "") return fail("The name is empty.");
    if (name.length > MAX_AREA_NAME) return fail(`The name is ${name.length} characters; the limit is ${MAX_AREA_NAME}.`);
    const read = level("read");
    const post = level("post");
    if (read === undefined || post === undefined) return fail(`--read= and --post= must be whole numbers from 0 to ${MAX_LEVEL}.`);
    let categoryId: number | null = null;
    let categoryName = "";
    if (opts.has("category")) {
      const c = findCategory(db, kind, opts.get("category") ?? "");
      if (!c) return noCategory(db, kind, opts.get("category") ?? "");
      categoryId = c.id;
      categoryName = c.name;
    }
    let description = "";
    if (opts.has("description")) {
      if (kind !== "catalog") return fail("--description= applies to catalogs only.");
      description = clean(opts.get("description") ?? "");
      if (description.length > MAX_CATALOG_DESCRIPTION) return fail(`The description is ${description.length} characters; the limit is ${MAX_CATALOG_DESCRIPTION}.`);
    }
    if (findArea(db, kind, name)) return fail(`There is already a ${noun} called "${name}".`);
    let id: number;
    try {
      const info =
        kind === "board"
          ? db.prepare("INSERT INTO boards (name, read_level, post_level, category_id) VALUES (?, ?, ?, ?)").run(name, read ?? 0, post ?? 1, categoryId)
          : db.prepare("INSERT INTO catalogs (name, description, read_level, post_level, category_id) VALUES (?, ?, ?, ?, ?)").run(name, description, read ?? 0, post ?? 1, categoryId);
      id = Number(info.lastInsertRowid);
    } catch (err) {
      return fail(`The database refused the new ${noun} (${(err as Error).message}). Nothing was added.`);
    }
    return ok(`Added ${noun} ${id}: "${name}"${categoryId !== null ? ` in category "${categoryName}"` : " (no category)"}, read level ${read ?? 0}, post level ${post ?? 1}.`);
  }

  // every other verb starts from an existing area
  const ref = rest[0];
  if (ref === undefined) return fail(`Which ${noun}? Give its id or name.\n` + AREA_USAGE);
  const a = findArea(db, kind, ref);
  if (!a) return noArea(db, kind, ref);

  if (verb === "move") {
    if (flags.has("none")) {
      const bad = need(1, `${kind} move <area> --none`);
      if (bad) return bad;
      db.prepare(`UPDATE ${t} SET category_id = NULL WHERE id = ?`).run(a.id);
      return ok(`"${a.name}" now has no category (listed under "${OTHER_HEADING}" while other categories exist).`);
    }
    const bad = need(2, `${kind} move <area> <category>   or   ${kind} move <area> --none`);
    if (bad) return bad;
    const c = findCategory(db, kind, rest[1]);
    if (!c) return noCategory(db, kind, rest[1]);
    db.prepare(`UPDATE ${t} SET category_id = ? WHERE id = ?`).run(c.id, a.id);
    return ok(`Moved "${a.name}" into category "${c.name}".`);
  }

  if (verb === "rename") {
    const bad = need(2, `${kind} rename <area> "New name"`);
    if (bad) return bad;
    const name = clean(rest[1]);
    if (name === "") return fail("The new name is empty.");
    if (name.length > MAX_AREA_NAME) return fail(`The name is ${name.length} characters; the limit is ${MAX_AREA_NAME}.`);
    const clash = findArea(db, kind, name);
    if (clash && clash.id !== a.id) return fail(`There is already a ${noun} called "${name}".`);
    db.prepare(`UPDATE ${t} SET name = ? WHERE id = ?`).run(name, a.id);
    return ok(`Renamed ${noun} ${a.id} from "${a.name}" to "${name}".`);
  }

  if (verb === "levels") {
    const bad = need(1, `${kind} levels <area> [--read=N] [--post=N]`);
    if (bad) return bad;
    const read = level("read");
    const post = level("post");
    if (read === undefined || post === undefined) return fail(`--read= and --post= must be whole numbers from 0 to ${MAX_LEVEL}.`);
    if (read === null && post === null) return fail("Give --read= and/or --post=.");
    if (read !== null) db.prepare(`UPDATE ${t} SET read_level = ? WHERE id = ?`).run(read, a.id);
    if (post !== null) db.prepare(`UPDATE ${t} SET post_level = ? WHERE id = ?`).run(post, a.id);
    const now = db.prepare(`SELECT read_level, post_level FROM ${t} WHERE id = ?`).get(a.id) as { read_level: number; post_level: number };
    return ok(`"${a.name}": read level ${now.read_level}, post level ${now.post_level}.`);
  }

  if (verb === "hide" || verb === "show") {
    const bad = need(1, `${kind} ${verb} <area>`);
    if (bad) return bad;
    const want = verb === "hide" ? 1 : 0;
    if (a.hidden === want) return ok(`"${a.name}" is already ${want ? "hidden" : "shown"}.`, false);
    db.prepare(`UPDATE ${t} SET hidden = ? WHERE id = ?`).run(want, a.id);
    return ok(want ? `Hid "${a.name}". Callers no longer see it; nothing was deleted. "${kind} show" brings it back.` : `"${a.name}" is shown to callers again.`);
  }

  if (verb === "remove") {
    const bad = need(1, `${kind} remove <area>`);
    if (bad) return bad;
    const n =
      kind === "board"
        ? (db.prepare("SELECT COUNT(*) AS n FROM posts WHERE board_id = ?").get(a.id) as { n: number }).n
        : (db.prepare("SELECT COUNT(*) AS n FROM files WHERE catalog_id = ?").get(a.id) as { n: number }).n;
    if (n > 0) {
      return fail(
        `"${a.name}" holds ${n} ${kind === "board" ? "post" : "file"}${n === 1 ? "" : "s"}, so it is not removed. ` +
          `Use "${kind} hide ${a.id}" to take it off callers' lists while keeping everything.`
      );
    }
    db.prepare(`DELETE FROM ${t} WHERE id = ?`).run(a.id);
    return ok(`Removed the empty ${noun} "${a.name}".`);
  }

  if (verb === "describe") {
    if (kind !== "catalog") return fail("Only catalogs have a description.");
    const bad = need(2, `catalog describe <area> "Text"`);
    if (bad) return bad;
    const text = clean(rest[1]);
    if (text.length > MAX_CATALOG_DESCRIPTION) return fail(`The description is ${text.length} characters; the limit is ${MAX_CATALOG_DESCRIPTION}.`);
    db.prepare("UPDATE catalogs SET description = ? WHERE id = ?").run(text, a.id);
    return ok(`"${a.name}" now has the description "${text}".`);
  }

  return fail(`Unknown ${kind} command "${verb ?? ""}".\n` + AREA_USAGE);
}
