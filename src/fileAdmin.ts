// Managing files that are ALREADY in a catalogue, for the admin web page (a database handle and the uploads folder are
// passed in, so the self-check can use its own): list a catalogue's files, change a file's name, description or
// catalogue, and delete a file.
//
// The rules are those of addFile.ts (the tool that puts files in): the name callers see has no slash, backslash or
// control character and is at most MAX_NAME_LENGTH long; the description is one line of at most
// LIMITS.LINE_FILE_DESCRIPTION characters and is required. The file's stored name on disk never changes (it is random
// and nothing here can influence it), and only a name of exactly that shape is ever deleted from disk.
//
// Deleting removes the database row FIRST and the disk file second: a failure in between leaves an unlisted file on
// disk (reported as a warning, harmless) rather than a listed file that cannot be downloaded.

import type Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { MAX_NAME_LENGTH } from "./addFile";
import { LIMITS } from "./limits";
import { STORED_NAME_PATTERN } from "./storedName";

export const FILE_LIST_LIMIT = 500;

export interface FileRow {
  id: number;
  original_filename: string;
  description: string;
  uploader_handle: string | null;
  size_bytes: number;
  download_count: number;
  uploaded_at: string;
}

const clean = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim();

/** A catalogue's files, newest first (hidden catalogues too: this is the sysop's view). */
export function listCatalogFiles(db: Database.Database, catalogId: number, limit = FILE_LIST_LIMIT): { files: FileRow[]; total: number; truncated: boolean } {
  const total = (db.prepare("SELECT COUNT(*) AS n FROM files WHERE catalog_id = ?").get(catalogId) as { n: number }).n;
  const files = db
    .prepare(
      `SELECT files.id, files.original_filename, files.description, users.handle AS uploader_handle,
              files.size_bytes, files.download_count, files.uploaded_at
       FROM files LEFT JOIN users ON users.id = files.uploader_id
       WHERE files.catalog_id = ? ORDER BY files.id DESC LIMIT ?`
    )
    .all(catalogId, limit) as FileRow[];
  return { files, total, truncated: total > files.length };
}

export type FileResult = { ok: true; message: string; changed: boolean } | { ok: false; reason: string };

export interface FileChanges {
  name?: string;
  description?: string;
  catalog?: number;
}

export function updateFile(db: Database.Database, id: number, changes: FileChanges): FileResult {
  const row = db.prepare("SELECT id, catalog_id, original_filename, description FROM files WHERE id = ?").get(id) as
    | { id: number; catalog_id: number; original_filename: string; description: string }
    | undefined;
  if (!row) return { ok: false, reason: `There is no file number ${id}.` };

  let name = row.original_filename;
  let description = row.description;
  let catalogId = row.catalog_id;
  const did: string[] = [];

  if (changes.name !== undefined) {
    const n = clean(changes.name);
    if (n === "" || n === "." || n === "..") return { ok: false, reason: "The file name is empty or not allowed." };
    if (/[\\/]/.test(n)) return { ok: false, reason: "The file name must not contain a slash or backslash." };
    if (n.length > MAX_NAME_LENGTH) return { ok: false, reason: `The file name is longer than ${MAX_NAME_LENGTH} characters.` };
    if (n !== name) { name = n; did.push("renamed"); }
  }
  if (changes.description !== undefined) {
    const d = clean(changes.description);
    if (d === "") return { ok: false, reason: "A description is required." };
    if (d.length > LIMITS.LINE_FILE_DESCRIPTION) return { ok: false, reason: `The description is ${d.length} characters; the limit is ${LIMITS.LINE_FILE_DESCRIPTION}.` };
    if (d !== description) { description = d; did.push("description changed"); }
  }
  if (changes.catalog !== undefined) {
    if (!Number.isInteger(changes.catalog)) return { ok: false, reason: "That is not a catalogue number." };
    const target = db.prepare("SELECT id, name FROM catalogs WHERE id = ?").get(changes.catalog) as { id: number; name: string } | undefined;
    if (!target) return { ok: false, reason: `There is no catalogue number ${changes.catalog}.` };
    if (target.id !== catalogId) { catalogId = target.id; did.push(`moved to ${target.name}`); }
  }
  if (did.length === 0) return { ok: true, message: `File #${id}: no change.`, changed: false };
  db.prepare("UPDATE files SET original_filename = ?, description = ?, catalog_id = ? WHERE id = ?").run(name, description, catalogId, id);
  return { ok: true, message: `File #${id} "${name}": ${did.join(", ")}.`, changed: true };
}

export function deleteFile(db: Database.Database, uploadDir: string, id: number): FileResult {
  const row = db.prepare("SELECT id, original_filename, stored_filename FROM files WHERE id = ?").get(id) as
    | { id: number; original_filename: string; stored_filename: string }
    | undefined;
  if (!row) return { ok: false, reason: `There is no file number ${id}.` };
  db.prepare("DELETE FROM files WHERE id = ?").run(id);
  let warning = "";
  if (!STORED_NAME_PATTERN.test(row.stored_filename)) {
    warning = " (its stored name was not of the usual shape, so nothing was removed from disk)";
  } else {
    try {
      fs.rmSync(path.join(uploadDir, row.stored_filename), { force: true });
    } catch (err) {
      warning = ` (the listing is gone but the file could not be removed from disk: ${(err as Error).message})`;
    }
  }
  return { ok: true, message: `File #${id} "${row.original_filename}" deleted${warning}.`, changed: true };
}
