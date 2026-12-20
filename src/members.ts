// Members and their security levels, for the admin web page (a database handle is passed in, so the self-check can
// use its own). Only two things can be done: look at the list, and change one member's level.
//
// The guard-rails exist because this is the one admin job that could lock the sysop out or hand over the BBS:
//   * the sysop cannot change their OWN level (no accidental self-demotion);
//   * accounts at level 9 or more (sysops) are never changed from the page, and no account is raised TO 9 from the
//     page: that stays a deliberate job at the server. The page offers levels 0 to 8;
//   * erased accounts (handle deleted_<id>) are not listed.
// The list shows real names and email addresses, which the login privacy notice says only the sysop sees; they are
// never written to the log.

import type Database from "better-sqlite3";

export const MAX_GRANTABLE_LEVEL = 8;
export const MEMBER_LIST_LIMIT = 1000;
const SYSOP_LEVEL = 9;

export interface MemberRow {
  id: number;
  handle: string;
  security_level: number;
  real_name: string | null;
  email: string | null;
  created_at: string | null;
  last_login_at: string | null;
}

export function listAllMembers(db: Database.Database, limit = MEMBER_LIST_LIMIT): { members: MemberRow[]; total: number; truncated: boolean } {
  const where = "handle NOT LIKE 'deleted\\_%' ESCAPE '\\'";
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM users WHERE ${where}`).get() as { n: number }).n;
  const members = db
    .prepare(`SELECT id, handle, security_level, real_name, email, created_at, last_login_at FROM users WHERE ${where} ORDER BY handle COLLATE NOCASE LIMIT ?`)
    .all(limit) as MemberRow[];
  return { members, total, truncated: total > members.length };
}

export type LevelResult = { ok: true; message: string; changed: boolean } | { ok: false; reason: string };

export function setMemberLevel(db: Database.Database, actorId: number, handle: string, level: number): LevelResult {
  if (!Number.isInteger(level) || level < 0 || level > MAX_GRANTABLE_LEVEL) {
    return { ok: false, reason: `A level from 0 to ${MAX_GRANTABLE_LEVEL} is needed (level ${SYSOP_LEVEL} is only given at the server).` };
  }
  const target = db.prepare("SELECT id, handle, security_level FROM users WHERE handle = ? COLLATE NOCASE").get(handle) as
    | { id: number; handle: string; security_level: number }
    | undefined;
  if (!target || target.handle.toLowerCase().startsWith("deleted_")) return { ok: false, reason: `There is no member called "${handle}".` };
  if (target.id === actorId) return { ok: false, reason: "You cannot change your own level." };
  if (target.security_level >= SYSOP_LEVEL) return { ok: false, reason: `${target.handle} is a sysop (level ${target.security_level}); that is not changed from this page.` };
  if (target.security_level === level) return { ok: true, message: `${target.handle} is already level ${level}.`, changed: false };
  db.prepare("UPDATE users SET security_level = ? WHERE id = ?").run(level, target.id);
  return { ok: true, message: `${target.handle}: level ${target.security_level} -> ${level}.`, changed: true };
}
