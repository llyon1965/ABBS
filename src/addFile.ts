// Adding a file to a download catalog FROM THE SERVER, bypassing the members' upload limit
// (a sysop tool; run: node dist\addFile.js ...). Members' uploads are capped at 10 MB by the
// upload route (LIMITS.FILE_UPLOAD_MAX_BYTES); a sysop with the file on the server's disk does
// not need the browser at all.
//
// WHY IT IS NOT JUST "COPY THE FILE INTO data\uploads": a file's real name, description, size
// and catalog are rows in the `files` table, and the file on disk is stored under a RANDOM
// 32-character name with no extension (storedName.ts). A file dropped into the folder by hand
// has no row, so the BBS never lists it; a row without the right stored name gives a download
// link that fails. This tool does both together, and undoes the first if the second fails.
//
// SAFE BY DESIGN:
//   * the file is copied to "<stored name>.partial" and renamed only once its size matches, so
//     a failed or interrupted copy never leaves something that looks like a real file;
//   * the database row is added only AFTER the file is in place; if the row is refused, the
//     copy is deleted again;
//   * with --move the ORIGINAL is deleted only after both of those have succeeded, so no
//     failure can lose it;
//   * it refuses when the disk does not have room (the file plus a 64 MB margin);
//   * names are checked the way the upload route's are: no path separators or control
//     characters, a sensible length; the description is limited like a member's.
//
// It does NOT apply the bad-words filter (the sysop is trusted to choose what members see).

import type Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { LIMITS } from "./limits";
import { makeStoredName } from "./storedName";

export const MAX_NAME_LENGTH = 120;
const SAFETY_MARGIN_BYTES = 64 * 1024 * 1024;

export interface AddFileOptions {
  /** Path of the file on this machine. */
  source: string;
  /** A catalog id (digits) or its exact name (any capitalisation). */
  catalog: string;
  description: string;
  /** The member shown as the uploader; default: the first sysop account. */
  uploader?: string;
  /** The name members see and download it as; default: the source file's own name. */
  name?: string;
  /** Delete the original once the file is safely added. */
  move: boolean;
  /** Check everything and report, but change nothing. */
  dryRun: boolean;
}

export type AddFileResult =
  | {
      ok: true;
      dryRun: boolean;
      id: number | null;
      storedName: string | null;
      originalName: string;
      sizeBytes: number;
      catalogName: string;
      uploaderHandle: string;
      /** True if --move was given and the original was deleted. */
      moved: boolean;
      /** A note for the sysop (e.g. the original could not be deleted). */
      warning?: string;
    }
  | { ok: false; reason: string };

const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

/** Control characters become spaces, runs of whitespace collapse, ends are trimmed. */
const clean = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim();

/** Free bytes on the volume holding `dir` (looking up to the nearest folder that exists).
 *  If the platform cannot say, assume plenty: the copy itself will fail loudly if not. */
export function defaultFreeBytes(dir: string): number {
  try {
    let probe = path.resolve(dir);
    while (!fs.existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
    const s = fs.statfsSync(probe);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

export function addLocalFile(
  db: Database.Database,
  uploadDir: string,
  opts: AddFileOptions,
  freeBytes: (dir: string) => number = defaultFreeBytes
): AddFileResult {
  // ---- the source file
  const source = path.resolve(opts.source);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(source);
  } catch {
    return fail(`Cannot read "${opts.source}": no such file, or no permission.`);
  }
  if (!stat.isFile()) return fail(`"${opts.source}" is not a file.`);
  if (stat.size === 0) return fail(`"${opts.source}" is empty (0 bytes); there is nothing to add.`);
  const uploads = path.resolve(uploadDir);
  if (source === uploads || source.startsWith(uploads + path.sep)) {
    return fail("That file is already inside the uploads folder. Put it somewhere else first: this tool copies files IN.");
  }

  // ---- the names members will see
  const originalName = clean(opts.name ?? path.basename(source));
  if (originalName === "" || originalName === "." || originalName === "..") return fail("The file name is empty or not allowed.");
  if (/[\\/]/.test(originalName)) return fail("The file name must not contain a slash or backslash.");
  if (originalName.length > MAX_NAME_LENGTH) return fail(`The file name is longer than ${MAX_NAME_LENGTH} characters; give a shorter one with --name=.`);
  const description = clean(opts.description);
  if (description === "") return fail("A description is required (--description=...).");
  if (description.length > LIMITS.LINE_FILE_DESCRIPTION) {
    return fail(`The description is ${description.length} characters; the limit is ${LIMITS.LINE_FILE_DESCRIPTION}.`);
  }

  // ---- the catalog
  const catalogs = db.prepare("SELECT id, name FROM catalogs ORDER BY id").all() as Array<{ id: number; name: string }>;
  const wanted = opts.catalog.trim();
  const catalog = /^\d+$/.test(wanted)
    ? catalogs.find((c) => c.id === parseInt(wanted, 10))
    : catalogs.find((c) => c.name.toLowerCase() === wanted.toLowerCase());
  if (!catalog) {
    const list = catalogs.length === 0 ? "(there are no catalogs)" : catalogs.map((c) => `${c.id} = ${c.name}`).join(", ");
    return fail(`No catalog matches "${opts.catalog}". Available: ${list}`);
  }

  // ---- the uploader
  const uploader = opts.uploader
    ? (db.prepare("SELECT id, handle FROM users WHERE handle = ? COLLATE NOCASE").get(opts.uploader.trim()) as { id: number; handle: string } | undefined)
    : (db.prepare("SELECT id, handle FROM users WHERE security_level >= 9 ORDER BY id LIMIT 1").get() as { id: number; handle: string } | undefined);
  if (!uploader) return fail(opts.uploader ? `There is no member called "${opts.uploader}".` : "There is no sysop account to credit as the uploader; use --uploader=HANDLE.");

  // ---- room on the disk
  const free = freeBytes(uploadDir);
  if (free < stat.size + SAFETY_MARGIN_BYTES) {
    return fail(
      `Not enough free disk space: the file is ${stat.size} bytes and ${Math.max(0, Math.floor(free))} are free ` +
        `(a ${SAFETY_MARGIN_BYTES / (1024 * 1024)} MB margin is kept).`
    );
  }

  if (opts.dryRun) {
    return { ok: true, dryRun: true, id: null, storedName: null, originalName, sizeBytes: stat.size, catalogName: catalog.name, uploaderHandle: uploader.handle, moved: false };
  }

  // ---- 1. copy into place (never overwrite; rename only when complete)
  try {
    fs.mkdirSync(uploadDir, { recursive: true });
  } catch (err) {
    return fail(`The uploads folder cannot be used (${(err as Error).message}). Nothing was added.`);
  }
  let storedName = makeStoredName();
  for (let i = 0; i < 5 && (fs.existsSync(path.join(uploadDir, storedName)) || db.prepare("SELECT 1 FROM files WHERE stored_filename = ?").get(storedName)); i++) {
    storedName = makeStoredName();
  }
  const finalPath = path.join(uploadDir, storedName);
  const partial = finalPath + ".partial";
  try {
    fs.copyFileSync(source, partial, fs.constants.COPYFILE_EXCL);
    const copied = fs.statSync(partial).size;
    if (copied !== stat.size) throw new Error(`the copy is ${copied} bytes but the original is ${stat.size}`);
    fs.renameSync(partial, finalPath);
  } catch (err) {
    fs.rmSync(partial, { force: true });
    fs.rmSync(finalPath, { force: true });
    return fail(`The copy failed (${(err as Error).message}). Nothing was added.`);
  }

  // ---- 2. the database row (undo the copy if it is refused)
  let id: number;
  try {
    const info = db
      .prepare("INSERT INTO files (catalog_id, original_filename, stored_filename, description, uploader_id, size_bytes) VALUES (?, ?, ?, ?, ?, ?)")
      .run(catalog.id, originalName, storedName, description, uploader.id, stat.size);
    id = Number(info.lastInsertRowid);
  } catch (err) {
    fs.rmSync(finalPath, { force: true });
    return fail(`The database refused the new file (${(err as Error).message}). The copy was removed and nothing was added.`);
  }

  // ---- 3. only now may the original go
  let moved = false;
  let warning: string | undefined;
  if (opts.move) {
    try {
      fs.rmSync(source);
      moved = true;
    } catch (err) {
      warning = `The file was added, but the original could not be deleted (${(err as Error).message}). Delete it yourself.`;
    }
  }
  return { ok: true, dryRun: false, id, storedName, originalName, sizeBytes: stat.size, catalogName: catalog.name, uploaderHandle: uploader.handle, moved, warning };
}

export type AddFileArgs =
  | { ok: true; listCatalogs: true }
  | { ok: true; listCatalogs: false; options: AddFileOptions }
  | { ok: false; reason: string };

/**
 * The command line: one file path, plus --catalog=, --description= (both required), and optionally
 * --uploader=, --name=, --move, --dry-run. --list-catalogs prints the catalogs and nothing else.
 * --dev-seed is accepted and ignored (db.ts reads it from the command line itself).
 */
export function parseAddFileArgs(args: string[]): AddFileArgs {
  let source: string | undefined;
  let catalog: string | undefined;
  let description: string | undefined;
  let uploader: string | undefined;
  let name: string | undefined;
  let move = false;
  let dryRun = false;
  let listCatalogs = false;

  const value = (arg: string, prefix: string): string | null => {
    const v = arg.slice(prefix.length).trim();
    return v === "" ? null : v;
  };
  for (const arg of args) {
    if (arg === "--dev-seed") continue;
    if (arg === "--move") move = true;
    else if (arg === "--dry-run") dryRun = true;
    else if (arg === "--list-catalogs") listCatalogs = true;
    else if (arg.startsWith("--catalog=")) catalog = value(arg, "--catalog=") ?? undefined;
    else if (arg.startsWith("--description=")) description = value(arg, "--description=") ?? undefined;
    else if (arg.startsWith("--uploader=")) uploader = value(arg, "--uploader=") ?? undefined;
    else if (arg.startsWith("--name=")) name = value(arg, "--name=") ?? undefined;
    else if (arg.startsWith("--")) return { ok: false, reason: `Unknown option: ${arg}` };
    else if (source === undefined) source = arg;
    else return { ok: false, reason: `Only one file can be added at a time (got "${source}" and "${arg}").` };
  }

  if (listCatalogs) return { ok: true, listCatalogs: true };
  if (source === undefined) return { ok: false, reason: "Give the path of the file to add." };
  if (catalog === undefined) return { ok: false, reason: "--catalog= is required (a catalog id or name; --list-catalogs shows them)." };
  if (description === undefined) return { ok: false, reason: "--description= is required." };
  return { ok: true, listCatalogs: false, options: { source, catalog, description, uploader, name, move, dryRun } };
}
