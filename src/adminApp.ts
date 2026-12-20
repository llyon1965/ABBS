// The ADMIN WEB PAGE (1.5.0): a browser version of the area tool (areasRun.js) for the sysop.
//
// WHY IT IS SEPARATE FROM THE BBS: the public BBS has no admin features, by design - a bug in it must never
// give anyone control. So this is its own small server (adminServer.ts), its own process, switched OFF unless
// the sysop enables it. It reaches the database only through areas.ts's runAreaCommand - the very code the
// command-line tool uses - so a button on the page can do nothing the command line cannot, and has the same
// refusals (for example: an area holding posts or files can never be removed, only hidden).
//
// THE LAYERS, outermost first (each is meant to be enough on its own to stop a stranger):
//   1. it listens on 127.0.0.1 only (adminServer.ts), and nginx lets only the LAN reach it (DEPLOY notes);
//   2. every request must come, via the trusted local proxy, from a PRIVATE address (10/8, 172.16/12,
//      192.168/16, loopback, fc00::/7) - anything else is refused before it is even read;
//   3. a SYSOP login (level 9 or more) with the BBS's own lock-out after repeated failures;
//   4. sessions: a random cookie (HttpOnly, SameSite=Strict, Secure behind HTTPS), idle and absolute expiry;
//   5. every change needs the session's CSRF token in a header AND a same-site Origin (if the browser sends one),
//      and only JSON is accepted;
//   6. the page is plain HTML/CSS/JS served by this server (no third-party code), under a strict
//      Content-Security-Policy, and it never puts data into the page as HTML (textContent only);
//   7. only the commands "category ...", "board ..." and "catalog ..." can be run, as an argument LIST: there is
//      no shell anywhere, so nothing typed can become a command.
// Every change is logged to data/area-admin.log with who made it.

import crypto from "crypto";
import express, { NextFunction, Request, Response } from "express";
import fs from "fs";
import multer from "multer";
import net from "net";
import type Database from "better-sqlite3";
import { areaOverview, runAreaCommand } from "./areas";
import { areaLogLine, quoteArgs } from "./areaLog";
import { canonicalIp, resolveClientIp } from "./clientIp";
import { LIMITS } from "./limits";
import { listTexts, removeText, saveText } from "./texts";
import { addLocalFile } from "./addFile";
import { listAllMembers, setMemberLevel } from "./members";
import { deleteFile, listCatalogFiles, updateFile } from "./fileAdmin";
import { eraseAccount } from "./dataRetention";
import { ADMIN_CSS, ADMIN_JS, adminHtml } from "./adminUi";

export const SESSION_COOKIE = "abbs_admin";
export const MAX_COMMANDS = 30;
const MAX_ARGS = 12;
const MAX_ARG_LENGTH = 200;
const MAX_SESSIONS = 20;
const ALLOWED_FIRST_WORDS: ReadonlySet<string> = new Set(["category", "board", "catalog"]);

/** What the admin page needs from the BBS - passed in, so the self-check can run the REAL app against an
 *  isolated in-memory database with its own accounts. adminServer.ts wires in the real ones. */
export interface AdminUser {
  id: number;
  handle: string;
  security_level: number;
}
export interface AdminDeps {
  db: Database.Database;
  findUser(handle: string): AdminUser | undefined;
  verifyPassword(user: AdminUser, password: string): boolean;
  isLoginBlocked(handle: string, ip: string): boolean;
  recordLoginAttempt(handle: string, success: boolean, ip: string): void;
  /** Receives one finished log line (with its newline). */
  writeLog(line: string): void;
  /** Receives a message for the operator's console (refused requests that point at a setup problem). */
  warn(message: string): void;
  now(): number;
  version: string;
}
export interface AdminOptions {
  /** Where the page is mounted, e.g. "/abbsadmin" (never empty, never ends with a slash). */
  basePath: string;
  /** Lowest security level allowed in (default 9: the sysop). */
  minLevel?: number;
  /** A session with no request for this long ends (default 30 minutes). */
  idleMs?: number;
  /** A session ends this long after login whatever it does (default 8 hours). */
  maxAgeMs?: number;
  /** Switches on file upload: where the BBS keeps its files, a folder (NOT inside it) for files arriving, and the
   *  largest file in bytes. Without it there is no upload. */
  upload?: { uploadDir: string; tmpDir: string; maxBytes: number };
  /** Where the BBS keeps its files. Switches on managing files already uploaded (rename, move, delete). */
  uploadDir?: string;
}

/** Is this one of the private address ranges a LAN uses (or this machine)? */
export function isPrivateAddress(ip: string): boolean {
  const a = canonicalIp(ip);
  if (net.isIPv4(a)) {
    const [p, q] = a.split(".").map(Number);
    return p === 10 || p === 127 || (p === 172 && q >= 16 && q <= 31) || (p === 192 && q === 168);
  }
  if (net.isIPv6(a)) return a === "::1" || /^f[cd][0-9a-f]{2}:/.test(a);
  return false;
}

interface AdminSession {
  handle: string;
  userId: number;
  csrf: string;
  created: number;
  lastSeen: number;
}

function parseCookies(header: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    if (name !== "" && !out.has(name)) out.set(name, part.slice(i + 1).trim());
  }
  return out;
}

const randomToken = (bytes: number): string => crypto.randomBytes(bytes).toString("base64url");

/** The command lists the page may send: 1 to MAX_COMMANDS commands, each an argument list that starts with
 *  category, board or catalog. Anything else is refused outright (null). */
export function parseCommands(body: unknown): string[][] | null {
  if (typeof body !== "object" || body === null) return null;
  const list = (body as { commands?: unknown }).commands;
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_COMMANDS) return null;
  const out: string[][] = [];
  for (const c of list) {
    if (!Array.isArray(c) || c.length < 2 || c.length > MAX_ARGS) return null;
    for (const a of c) if (typeof a !== "string" || a.length > MAX_ARG_LENGTH) return null;
    if (!ALLOWED_FIRST_WORDS.has(c[0] as string)) return null;
    out.push(c as string[]);
  }
  return out;
}

export function createAdminApp(deps: AdminDeps, options: AdminOptions): express.Express {
  const base = options.basePath;
  const minLevel = options.minLevel ?? 9;
  const idleMs = options.idleMs ?? 30 * 60 * 1000;
  const maxAgeMs = options.maxAgeMs ?? 8 * 60 * 60 * 1000;
  const sessions = new Map<string, AdminSession>();

  const app = express();
  app.disable("x-powered-by");

  // ---- headers on EVERY response
  app.use((_req, res, next) => {
    res.setHeader(
      "Content-Security-Policy",
      [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self'",
        "img-src 'self' data:",
        "connect-src 'self'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join("; ")
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    next();
  });

  // ---- who is asking? Only a private address, arriving through the trusted local proxy, gets any further.
  let lastWarned = 0;
  app.use((req, res, next) => {
    const r = resolveClientIp(req.headers["x-forwarded-for"], req.socket.remoteAddress, true, []);
    if (!r.ok) {
      const now = deps.now();
      if (now - lastWarned > 60_000) {
        lastWarned = now;
        deps.warn(`ADMIN PROXY SETUP PROBLEM: ${r.reason}. Requests are being refused until this is fixed.`);
      }
      res.status(400).type("text/plain").send("Bad request");
      return;
    }
    if (!isPrivateAddress(r.ip)) {
      res.status(403).type("text/plain").send("Forbidden");
      return;
    }
    res.locals.ip = r.ip;
    next();
  });

  // ---- sessions
  function sessionFor(req: Request): { token: string; session: AdminSession } | undefined {
    const token = parseCookies(req.headers.cookie).get(SESSION_COOKIE);
    if (!token) return undefined;
    const session = sessions.get(token);
    if (!session) return undefined;
    const now = deps.now();
    if (now - session.lastSeen > idleMs || now - session.created > maxAgeMs) {
      sessions.delete(token);
      return undefined;
    }
    session.lastSeen = now;
    return { token, session };
  }
  const cookieFlags = (req: Request): string =>
    `Path=${base}/; HttpOnly; SameSite=Strict${req.headers["x-forwarded-proto"] === "https" ? "; Secure" : ""}`;

  /** Same-site check for requests that change things: a browser always sends Origin on a POST, and it must be
   *  this very host. (No Origin = not a browser page; the CSRF token below is still required.) */
  function sameOrigin(req: Request): boolean {
    const origin = req.headers.origin;
    if (origin === undefined) return true;
    try {
      return new URL(origin).host === req.headers.host;
    } catch {
      return false;
    }
  }
  const refuse = (res: Response, status: number, error: string): void => {
    res.status(status).json({ ok: false, error });
  };
  /** Common gate for every POST: JSON only, same site. */
  function postGate(req: Request, res: Response): boolean {
    if (!sameOrigin(req)) {
      refuse(res, 403, "Refused (the request did not come from this page).");
      return false;
    }
    if (!req.is("application/json")) {
      refuse(res, 415, "Refused (JSON only).");
      return false;
    }
    return true;
  }
  function csrfOk(req: Request, session: AdminSession): boolean {
    const header = req.headers["x-csrf-token"];
    if (typeof header !== "string") return false;
    const a = Buffer.from(header);
    const b = Buffer.from(session.csrf);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  const router = express.Router();
  const json = express.json({ limit: "32kb" }); // a text may be 8000 characters, up to 3 bytes each in JSON

  // ---- the page itself
  router.get("/", (_req, res) => {
    res.type("html").send(adminHtml(base));
  });
  router.get("/admin.js", (_req, res) => {
    res.type("application/javascript; charset=utf-8").send(ADMIN_JS);
  });
  router.get("/admin.css", (_req, res) => {
    res.type("text/css; charset=utf-8").send(ADMIN_CSS);
  });

  // ---- who am I (also how a reloaded page gets its CSRF token back)
  router.get("/api/session", (req, res) => {
    const s = sessionFor(req);
    if (!s) {
      res.json({ loggedIn: false, version: deps.version });
      return;
    }
    res.json({ loggedIn: true, handle: s.session.handle, csrf: s.session.csrf, version: deps.version, uploadMaxBytes: options.upload?.maxBytes ?? 0, canManageFiles: !!options.uploadDir });
  });

  // ---- login
  router.post("/api/login", json, (req, res) => {
    if (!postGate(req, res)) return;
    const body = req.body as { handle?: unknown; password?: unknown };
    const handle = typeof body.handle === "string" ? body.handle.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (handle === "" || password === "" || handle.length > LIMITS.LINE_HANDLE || password.length > LIMITS.LINE_PASSWORD) {
      refuse(res, 400, "Give a handle and a password.");
      return;
    }
    const ip: string = res.locals.ip;
    // The BBS's own lock-out, checked BEFORE the slow password test (as the BBS does).
    if (deps.isLoginBlocked(handle, ip)) {
      refuse(res, 429, "Too many failed login attempts. Please try again later.");
      return;
    }
    const user = deps.findUser(handle);
    const allowed = !!user && deps.verifyPassword(user, password) && user.security_level >= minLevel;
    if (!allowed || !user) {
      // Only FAILURES are recorded: a success would be counted as a BBS "call" in System Stats.
      deps.recordLoginAttempt(handle, false, ip);
      // One message for every kind of failure, so it cannot be used to discover accounts or levels.
      refuse(res, 401, "Login refused.");
      return;
    }

    if (sessions.size >= MAX_SESSIONS) {
      const oldest = Array.from(sessions.entries()).sort((a, b) => a[1].lastSeen - b[1].lastSeen)[0];
      if (oldest) sessions.delete(oldest[0]);
    }
    const now = deps.now();
    const token = randomToken(32); // a NEW token on every login (no session fixation)
    const session: AdminSession = { handle: user.handle, userId: user.id, csrf: randomToken(24), created: now, lastSeen: now };
    sessions.set(token, session);
    res.setHeader("Set-Cookie", `${SESSION_COOKIE}=${token}; ${cookieFlags(req)}; Max-Age=${Math.floor(maxAgeMs / 1000)}`);
    deps.writeLog(areaLogLine(new Date(now), `web:${user.handle}@${ip}`, "login", "logged in to the admin page"));
    res.json({ ok: true, handle: user.handle, csrf: session.csrf, uploadMaxBytes: options.upload?.maxBytes ?? 0, canManageFiles: !!options.uploadDir });
  });

  // ---- logout
  router.post("/api/logout", json, (req, res) => {
    if (!postGate(req, res)) return;
    const s = sessionFor(req);
    if (!s) {
      refuse(res, 401, "Not logged in.");
      return;
    }
    if (!csrfOk(req, s.session)) {
      refuse(res, 403, "Refused (missing or wrong token).");
      return;
    }
    sessions.delete(s.token);
    res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; ${cookieFlags(req)}; Max-Age=0`);
    res.json({ ok: true });
  });

  // ---- what to show
  router.get("/api/state", (req, res) => {
    if (!sessionFor(req)) {
      refuse(res, 401, "Not logged in.");
      return;
    }
    res.json(areaOverview(deps.db));
  });

  // ---- make changes (the same commands as areasRun.js)
  router.post("/api/commands", json, (req, res) => {
    if (!postGate(req, res)) return;
    const s = sessionFor(req);
    if (!s) {
      refuse(res, 401, "Not logged in.");
      return;
    }
    if (!csrfOk(req, s.session)) {
      refuse(res, 403, "Refused (missing or wrong token).");
      return;
    }
    const commands = parseCommands(req.body);
    if (!commands) {
      refuse(res, 400, "That is not a command this page accepts.");
      return;
    }

    const ip: string = res.locals.ip;
    const results: Array<{ ok: boolean; message: string; changed: boolean }> = [];
    let failed = false;
    for (const args of commands) {
      const r = runAreaCommand(deps.db, args);
      if (!r.ok) {
        results.push({ ok: false, message: r.reason, changed: false });
        failed = true;
        break; // stop at the first refusal, as a typed list of commands would
      }
      results.push({ ok: true, message: r.message, changed: r.changed });
      if (r.changed) deps.writeLog(areaLogLine(new Date(deps.now()), `web:${s.session.handle}@${ip}`, quoteArgs(args), r.message));
    }
    const changedCount = results.filter((r) => r.changed).length;
    const message = failed
      ? results[results.length - 1].message
      : results.length === 1
      ? results[0].message
      : changedCount === 0
      ? "Nothing needed changing."
      : `Done (${changedCount} change${changedCount === 1 ? "" : "s"}).`;
    res.json({ ok: !failed, message, results });
  });

  // ---- file upload: a file goes to a temporary place, then addLocalFile (the same code as the add-file tool)
  // copies it in under a random name, adds its database row, and removes the temporary file.
  if (options.upload) {
    const up = options.upload;
    const receiver = multer({
      storage: multer.diskStorage({
        destination: (_req, _file, cb) => {
          try {
            fs.mkdirSync(up.tmpDir, { recursive: true });
            cb(null, up.tmpDir);
          } catch (err) {
            cb(err as Error, up.tmpDir);
          }
        },
        filename: (_req, _file, cb) => cb(null, randomToken(16) + ".tmp"),
      }),
      limits: { fileSize: up.maxBytes, files: 1, fields: 6, fieldSize: 2048, fieldNameSize: 40, parts: 10 },
    });
    // Everything that can be checked WITHOUT reading the file is checked first, so a stranger or a forged page
    // cannot make the server accept a large body.
    router.post("/api/upload", (req, res, next) => {
      if (!sameOrigin(req)) {
        refuse(res, 403, "Refused (the request did not come from this page).");
        return;
      }
      if (!req.is("multipart/form-data")) {
        refuse(res, 415, "Refused (a form upload only).");
        return;
      }
      const s = sessionFor(req);
      if (!s) {
        refuse(res, 401, "Not logged in.");
        return;
      }
      if (!csrfOk(req, s.session)) {
        refuse(res, 403, "Refused (missing or wrong token).");
        return;
      }
      res.locals.session = s.session;
      next();
    }, (req, res) => {
      receiver.single("file")(req, res, (err: unknown) => {
        const tmp = req.file?.path;
        const discard = (): void => {
          if (tmp) fs.rmSync(tmp, { force: true });
        };
        if (err) {
          discard();
          const code = (err as { code?: string }).code;
          if (code === "LIMIT_FILE_SIZE") {
            refuse(res, 413, `That file is larger than the ${Math.floor(up.maxBytes / (1024 * 1024))} MB limit.`);
          } else {
            refuse(res, 400, "That upload could not be read.");
          }
          return;
        }
        if (!req.file) {
          refuse(res, 400, "Choose a file.");
          return;
        }
        const fields = req.body as { catalog?: unknown; description?: unknown; name?: unknown };
        const text = (v: unknown): string => (typeof v === "string" ? v : "");
        const session: AdminSession = res.locals.session;
        const name = text(fields.name).trim() !== "" ? text(fields.name) : req.file.originalname;
        const result = addLocalFile(deps.db, up.uploadDir, {
          source: req.file.path,
          catalog: text(fields.catalog),
          description: text(fields.description),
          uploader: session.handle,
          name,
          move: true,
          dryRun: false,
        });
        discard(); // a no-op once the file has been moved in
        if (!result.ok) {
          res.json({ ok: false, message: result.reason });
          return;
        }
        const message = `Added "${result.originalName}" (${result.sizeBytes} bytes) to ${result.catalogName} as file #${result.id}.` + (result.warning ? ` ${result.warning}` : "");
        deps.writeLog(areaLogLine(new Date(deps.now()), `web:${session.handle}@${res.locals.ip}`, `upload ${JSON.stringify(result.originalName)} to catalog ${text(fields.catalog)}`, message));
        res.json({ ok: true, message, id: result.id });
      });
    });
  }

  // ---- members and their security levels
  router.get("/api/members", (req, res) => {
    const s = sessionFor(req);
    if (!s) {
      refuse(res, 401, "Not logged in.");
      return;
    }
    const r = listAllMembers(deps.db);
    res.json({
      total: r.total,
      truncated: r.truncated,
      members: r.members.map((m) => ({
        handle: m.handle,
        level: m.security_level,
        real_name: m.real_name,
        email: m.email,
        created_at: m.created_at,
        last_login_at: m.last_login_at,
        self: m.id === s.session.userId,
      })),
    });
  });
  router.post("/api/members/level", json, (req, res) => {
    if (!postGate(req, res)) return;
    const s = sessionFor(req);
    if (!s) {
      refuse(res, 401, "Not logged in.");
      return;
    }
    if (!csrfOk(req, s.session)) {
      refuse(res, 403, "Refused (missing or wrong token).");
      return;
    }
    const body = req.body as { handle?: unknown; level?: unknown };
    if (typeof body.handle !== "string" || body.handle === "" || body.handle.length > LIMITS.LINE_HANDLE || typeof body.level !== "number") {
      refuse(res, 400, "Bad request.");
      return;
    }
    const r = setMemberLevel(deps.db, s.session.userId, body.handle, body.level);
    if (!r.ok) {
      res.json({ ok: false, message: r.reason });
      return;
    }
    // Logged by handle and levels only, never names or addresses.
    if (r.changed) deps.writeLog(areaLogLine(new Date(deps.now()), `web:${s.session.handle}@${res.locals.ip}`, `member level ${body.handle}`, r.message));
    res.json({ ok: true, message: r.message });
  });

  /** The gate every JSON change passes: same site, JSON, logged in, CSRF token. Null (after answering) if refused. */
  function authedPost(req: Request, res: Response): AdminSession | null {
    if (!postGate(req, res)) return null;
    const s = sessionFor(req);
    if (!s) {
      refuse(res, 401, "Not logged in.");
      return null;
    }
    if (!csrfOk(req, s.session)) {
      refuse(res, 403, "Refused (missing or wrong token).");
      return null;
    }
    return s.session;
  }
  const logChange = (res: Response, who: AdminSession, command: string, message: string): void =>
    deps.writeLog(areaLogLine(new Date(deps.now()), `web:${who.handle}@${res.locals.ip}`, command, message));

  // ---- files already in a catalogue: list, rename/describe/move, delete
  if (options.uploadDir) {
    const filesDir = options.uploadDir;
    router.get("/api/files", (req, res) => {
      if (!sessionFor(req)) {
        refuse(res, 401, "Not logged in.");
        return;
      }
      const catalog = Number(req.query.catalog);
      if (!Number.isInteger(catalog) || catalog < 1) {
        refuse(res, 400, "Bad request.");
        return;
      }
      res.json(listCatalogFiles(deps.db, catalog));
    });
    router.post("/api/files/update", json, (req, res) => {
      const who = authedPost(req, res);
      if (!who) return;
      const b = req.body as { id?: unknown; name?: unknown; description?: unknown; catalog?: unknown };
      const ok = (v: unknown, type: string): boolean => v === undefined || typeof v === type;
      if (typeof b.id !== "number" || !Number.isInteger(b.id) || !ok(b.name, "string") || !ok(b.description, "string") || !ok(b.catalog, "number")) {
        refuse(res, 400, "Bad request.");
        return;
      }
      const r = updateFile(deps.db, b.id, { name: b.name as string | undefined, description: b.description as string | undefined, catalog: b.catalog as number | undefined });
      if (!r.ok) {
        res.json({ ok: false, message: r.reason });
        return;
      }
      if (r.changed) logChange(res, who, `file update ${b.id}`, r.message);
      res.json({ ok: true, message: r.message });
    });
    router.post("/api/files/delete", json, (req, res) => {
      const who = authedPost(req, res);
      if (!who) return;
      const b = req.body as { id?: unknown };
      if (typeof b.id !== "number" || !Number.isInteger(b.id)) {
        refuse(res, 400, "Bad request.");
        return;
      }
      const r = deleteFile(deps.db, filesDir, b.id);
      if (!r.ok) {
        res.json({ ok: false, message: r.reason });
        return;
      }
      logChange(res, who, `file delete ${b.id}`, r.message);
      res.json({ ok: true, message: r.message });
    });
  }

  // ---- erasing a member's personal data (the same code as `npm run account-erase`). Two steps: with confirm absent
  // it is a DRY RUN that reports what would happen and changes nothing; to do it, the request must say confirm and
  // repeat the member's handle.
  router.post("/api/members/erase", json, (req, res) => {
    const who = authedPost(req, res);
    if (!who) return;
    const b = req.body as { handle?: unknown; deletePosts?: unknown; confirm?: unknown; confirmHandle?: unknown };
    if (typeof b.handle !== "string" || b.handle.trim() === "" || b.handle.length > LIMITS.LINE_HANDLE) {
      refuse(res, 400, "Bad request.");
      return;
    }
    const confirm = b.confirm === true;
    if (confirm && (typeof b.confirmHandle !== "string" || b.confirmHandle.trim().toLowerCase() !== b.handle.trim().toLowerCase())) {
      res.json({ ok: false, message: "To erase, type the member's handle exactly." });
      return;
    }
    const target = deps.findUser(b.handle.trim());
    if (target && target.id === who.userId) {
      res.json({ ok: false, message: "You cannot erase your own account." });
      return;
    }
    const deletePosts = b.deletePosts === true;
    const r = eraseAccount(deps.db, b.handle, { deletePosts, dryRun: !confirm });
    if (!r.ok) {
      res.json({ ok: false, message: r.reason });
      return;
    }
    // The log names the account and what was chosen, nothing personal.
    if (confirm) logChange(res, who, `member erase ${b.handle.trim()}`, `erased as ${r.newHandle} (board posts ${deletePosts ? "deleted" : "kept"})`);
    res.json({ ok: true, dryRun: !confirm, oldHandle: r.oldHandle, newHandle: r.newHandle, steps: r.steps, message: confirm ? `${r.oldHandle} erased (now ${r.newHandle}).` : "Preview only: nothing has been changed." });
  });

  // ---- the sysop's texts (News, About, disclaimer, per-level News)
  router.get("/api/texts", (req, res) => {
    if (!sessionFor(req)) {
      refuse(res, 401, "Not logged in.");
      return;
    }
    res.json({ texts: listTexts(deps.db) });
  });
  const textChange = (what: "save" | "remove") => (req: Request, res: Response): void => {
    if (!postGate(req, res)) return;
    const s = sessionFor(req);
    if (!s) {
      refuse(res, 401, "Not logged in.");
      return;
    }
    if (!csrfOk(req, s.session)) {
      refuse(res, 403, "Refused (missing or wrong token).");
      return;
    }
    const body = req.body as { key?: unknown; body?: unknown };
    if (typeof body.key !== "string" || (what === "save" && typeof body.body !== "string")) {
      refuse(res, 400, "Bad request.");
      return;
    }
    const r = what === "save" ? saveText(deps.db, body.key, body.body as string) : removeText(deps.db, body.key);
    if (!r.ok) {
      res.json({ ok: false, message: r.reason });
      return;
    }
    // The log names the text and its size, never the text itself.
    if (r.changed) deps.writeLog(areaLogLine(new Date(deps.now()), `web:${s.session.handle}@${res.locals.ip}`, `text ${what} ${body.key}`, r.message));
    res.json({ ok: true, message: r.message });
  };
  router.post("/api/texts/save", json, textChange("save"));
  router.post("/api/texts/remove", json, textChange("remove"));

  // The bare address goes to the page (its relative links need the trailing slash).
  // (Express would also match base + "/" here, so the path must be compared exactly or the page redirects to itself.)
  app.get(base, (req, res, next) => {
    if (req.path !== base) {
      next();
      return;
    }
    res.redirect(base + "/");
  });
  app.use(base, router);

  // ---- anything else, and bad request bodies
  app.use((_req, res) => {
    res.status(404).type("text/plain").send("Not found");
  });
  app.use((err: { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    const status = err && err.status === 413 ? 413 : 400;
    res.status(status).json({ ok: false, error: "Bad request." });
  });

  return app;
}
