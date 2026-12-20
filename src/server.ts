// Milestone 3: real login/auth (SQLite + bcrypt) replaces milestone 2's
// ?level=N testing hook entirely - security level now comes from an
// actual authenticated user record. Sessions must be told to
// disconnect() on WebSocket close, so they stop being discoverable for
// chat requests (see sessions.ts). The caller's IP address is captured at
// connect time and handed to the session, so login failures and
// registrations can be limited per IP across connections (see db.ts).
// This update: INPUT SIZE / RESOURCE LIMITS (see limits.ts) - a cap on
// WebSocket message size, a cap on simultaneous connections per IP, and
// binary frames are ignored. Then: ORIGIN CHECKING (see origins.ts) - a
// WebSocket handshake whose Origin header isn't on the allowed list is
// refused with 403 before it completes; and in dev mode the server binds
// to loopback only, so a dev server with well-known test logins isn't
// reachable from the rest of the network.

// This update: FILE TRANSFER ("D - Downloads") - two plain HTTP routes,
// /dl/:token and /ul/:token, that sit alongside the WebSocket terminal.
// xterm.js can only show text, so the terminal session hands out a
// single-use token (see fileTokens.ts) and a plain link; the caller's
// BROWSER does the actual binary transfer over ordinary HTTP, not the
// WebSocket. Uploads are parsed with multer (Express has no built-in way
// to read multipart/form-data).

import express from "express";
import http from "http";
import { WebSocketServer, WebSocket } from "ws";
import path from "path";
import fs from "fs";
import multer from "multer";
import { Session } from "./session";
import { LIMITS } from "./limits";
import { BASE_PATH } from "./config";
import { DEV_MODE, getCatalogById, createFileRecord, getFileById, getUserById, incrementDownloadCount } from "./db";
import { checkRate } from "./rateLimit";
import { startRetention } from "./retention";
import { idleConfig, idleAction, secondsUntilClose } from "./idle";
import { buildAllowedOrigins, isOriginAllowed } from "./origins";
import { securityHeaders } from "./securityHeaders";
import { mountVendorAssets, missingVendorFiles } from "./vendorAssets";
import { peekUploadToken, consumeUploadToken, consumeDownloadToken } from "./fileTokens";
import { requestPathname } from "./requestPath";
import { makeStoredName } from "./storedName";
import { resolveClientIp, parseTrustedProxies } from "./clientIp";

const PORT = parseInt(process.env.PORT || "3000", 10);

// TRUST_PROXY: set to "1" ONLY when this app sits behind exactly one
// reverse proxy that appends the real client address to X-Forwarded-For.
//
// Why it matters: brute-force, registration, and connection limiting are
// all per IP. Behind a proxy, every caller's socket address is the
// PROXY's, so without this setting 10 bad logins (or 10 connections) from
// anyone would lock out EVERYONE. Why it's off by default: if no proxy is
// actually in front, a client could send its own X-Forwarded-For and forge
// any address, defeating every per-IP limit.
const TRUST_PROXY = process.env.TRUST_PROXY === "1";

// TRUSTED_PROXIES: with TRUST_PROXY=1, the EXACT addresses (comma-separated) of reverse
// proxies that run on OTHER machines - e.g. Apache on a different PC on the same network.
// A proxy on THIS machine is always trusted. Exact addresses only (no names, no ranges): a
// range would let any device in it forge visitor addresses. See clientIp.ts. A malformed
// value stops the server starting - a typo here must never silently trust the wrong thing.
const trustedProxiesSetting = parseTrustedProxies(process.env.TRUSTED_PROXIES);
if (!trustedProxiesSetting.ok) {
  console.error(`\n${trustedProxiesSetting.reason}\n`);
  process.exit(1);
}
const TRUSTED_PROXIES: readonly string[] = trustedProxiesSetting.list;
if (TRUSTED_PROXIES.length > 0 && !TRUST_PROXY) {
  console.warn("WARNING: TRUSTED_PROXIES is set but TRUST_PROXY is not 1, so it has no effect.");
}

// HOST: which network interface to listen on. In dev mode (--dev-seed) the
// default is loopback only, because a dev server has well-known test
// logins (SYSOP/sysop123) and must not be reachable from the rest of the
// network. Otherwise the default is all interfaces, as a deployed server
// needs. Set HOST explicitly to override either default.
const HOST = process.env.HOST || (DEV_MODE ? "127.0.0.1" : "0.0.0.0");

// ALLOWED_ORIGINS: comma-separated list of origins (e.g.
// "https://www.example.com,https://example.com") permitted to open a
// WebSocket - see origins.ts. Replaces the built-in production defaults
// when set; localhost forms are added automatically in dev mode.
const ALLOWED_ORIGINS = buildAllowedOrigins({
  devMode: DEV_MODE,
  port: PORT,
  envValue: process.env.ALLOWED_ORIGINS,
});

const app = express();

// Security headers on EVERY response (see securityHeaders.ts): a Content-Security-Policy
// that lets the browser load only from this server, plus nosniff, no-referrer and
// no-framing. Registered first so nothing below can skip it.
app.use(securityHeaders());

// The browser terminal (xterm.js) is served from here, not a public CDN (see
// vendorAssets.ts). Registered before the static files below.
mountVendorAssets(app, BASE_PATH);
const missingTerminalFiles = missingVendorFiles();
if (missingTerminalFiles.length > 0) {
  console.error(
    `\nWARNING: the browser terminal files are missing (${missingTerminalFiles.join(", ")}).\n` +
      `Run 'npm install' - until then the web page will show an error instead of the terminal.\n`
  );
}

app.use(BASE_PATH, express.static(path.join(__dirname, "..", "public")));

app.get(`${BASE_PATH}/health`, (_req, res) => {
  res.json({ status: "ok", basePath: BASE_PATH });
});

// Under a prefix (e.g. /abbs) the bare site address redirects into it. At the site root
// (BASE_PATH empty) there is nothing to redirect to: the static files above serve "/".
if (BASE_PATH !== "") {
  app.get("/", (_req, res) => {
    res.redirect(BASE_PATH + "/");
  });
}

// ---- file transfer ("D - Downloads") HTTP routes ----

const UPLOAD_DIR = path.join(__dirname, "..", "data", "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/** Escapes text for safe inclusion in an HTML page (the upload form) -
 *  a DIFFERENT job from textSafety.ts's terminal sanitizing, which
 *  guards xterm.js, not a browser's HTML parser. Needed here because the
 *  file description (caller-supplied) is echoed into the upload page. */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const upload = multer({
  limits: { fileSize: LIMITS.FILE_UPLOAD_MAX_BYTES, files: 1 },
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    // The file is NEVER stored under the caller-supplied name (path
    // traversal, collisions, unsafe characters) - a random name is
    // generated here, and the original name is kept only as DATA (the
    // files.original_filename column), never as a real path. The stored name
    // has NO extension either (see storedName.ts): a web server that runs
    // .cgi/.pl/.asp files must never find anything to run in the upload folder.
    filename: (_req, _file, cb) => {
      cb(null, makeStoredName());
    },
  }),
});

app.get(`${BASE_PATH}/dl/:token`, (req, res) => {
  const data = consumeDownloadToken(req.params.token);
  if (!data) {
    res.status(410).type("text/plain").send("This download link is invalid or has expired.");
    return;
  }
  const file = getFileById(data.fileId);
  if (!file) {
    res.status(404).type("text/plain").send("That file no longer exists.");
    return;
  }
  incrementDownloadCount(file.id);
  res.download(path.join(UPLOAD_DIR, file.stored_filename), file.original_filename, (err) => {
    if (err) console.error("Download stream error:", err.message);
  });
});

app.get(`${BASE_PATH}/ul/:token`, (req, res) => {
  const data = peekUploadToken(req.params.token);
  if (!data) {
    res.status(410).type("text/plain").send("This upload link is invalid or has expired.");
    return;
  }
  const catalog = getCatalogById(data.catalogId);
  res.type("html").send(`<!doctype html>
<html><head><meta charset="utf-8"><title>Upload a file</title></head>
<body style="font-family:sans-serif;max-width:32rem;margin:3rem auto">
<h2>Upload to ${escapeHtml(catalog?.name ?? "file catalog")}</h2>
<p><strong>Description:</strong> ${escapeHtml(data.description)}</p>
<form method="post" enctype="multipart/form-data">
<input type="file" name="file" required>
<button type="submit">Upload</button>
</form>
<p>This link expires a few minutes after it was created and can only be used once.</p>
</body></html>`);
});

app.post(`${BASE_PATH}/ul/:token`, (req, res) => {
  // Check the link BEFORE reading the body: otherwise anyone, with no login, could make the server write up to
  // the size limit to disk for every request with a made-up link. 'Connection: close' stops Node reading the
  // rest of the refused body. (The check after the upload is kept: the link may die while the file arrives.)
  if (!peekUploadToken(req.params.token)) {
    res.setHeader("Connection", "close");
    res.status(410).type("text/plain").send("This upload link is invalid or has expired.");
    return;
  }
  upload.single("file")(req, res, (err) => {
    if (err) {
      const message =
        err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE"
          ? `That file is larger than the ${LIMITS.FILE_UPLOAD_MAX_BYTES / (1024 * 1024)} MB limit.`
          : "Upload failed.";
      res.status(400).type("text/plain").send(message);
      return;
    }

    const data = peekUploadToken(req.params.token);
    if (!data || !req.file) {
      // Token died between the GET and this POST (expired/already used),
      // or no file was actually attached - clean up anything multer wrote
      // to disk before it becomes an orphaned file with no database row.
      if (req.file) fs.unlink(req.file.path, () => {});
      res.status(410).type("text/plain").send("This upload link is invalid or has expired.");
      return;
    }

    const uploader = getUserById(data.userId);
    const limit = checkRate("upload", data.userId, uploader?.security_level ?? 0);
    if (!limit.ok) {
      // The upload limit is also enforced here, not only when the link is
      // handed out: the file has just been written by multer, so remove it.
      if (req.file) fs.unlink(req.file.path, () => {});
      res.status(429).type("text/plain").send(limit.message);
      return;
    }

    consumeUploadToken(req.params.token);
    createFileRecord(
      data.catalogId,
      req.file.originalname,
      req.file.filename,
      data.description,
      data.userId,
      req.file.size
    );
    res
      .type("html")
      .send(
        `<!doctype html><html><body style="font-family:sans-serif;max-width:32rem;margin:3rem auto">` +
        `<h2>Upload complete</h2><p>You can close this tab and return to the terminal.</p></body></html>`
      );
  });
});

const server = http.createServer(app);

// maxPayload: the ws library's own default is 100 MiB per message, which
// would let a single client hand the server a huge blob. A message over
// the limit closes that connection (WebSocket close code 1009).
const wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.WS_MESSAGE_BYTES });
const WS_PATH = `${BASE_PATH}/ws`;

// Heartbeat: every connection is pinged this often, and one that doesn't
// answer before the NEXT ping is considered dead and terminated. Two jobs:
// (1) steady traffic keeps a reverse proxy's idle timeout (commonly 60s)
// from cutting a session while the caller is just reading; (2) it detects
// half-open connections (network dropped, no close frame sent) that would
// otherwise linger as ghost sessions forever. Browsers answer pings
// automatically. (A connection that is merely IDLE - a human who wandered
// away - is handled separately, below: see idle.ts.)
const HEARTBEAT_INTERVAL_MS = 30000;

// IDLE LOGOFF (see idle.ts and limits.ts). A connection with no keystroke for
// 15 minutes is logged off, with a warning a minute before; one that never logs
// in is dropped after 3. IDLE_TIMEOUT_SECONDS overrides the logged-in limit - it
// exists so the feature can be tested without waiting a quarter of an hour.
const IDLE_OVERRIDE = parseInt(process.env.IDLE_TIMEOUT_SECONDS ?? "", 10);
const IDLE_CONFIG = idleConfig(Number.isFinite(IDLE_OVERRIDE) ? IDLE_OVERRIDE : undefined);
const IDLE_CHECK_INTERVAL_MS = 5000;

// PERSONAL-DATA RETENTION (see retention.ts and limits.ts): one cleanup pass now and
// one a day - old login records, registration IP addresses and private messages
// are deleted once they have outlived their purpose.
startRetention();

/**
 * The address to attribute this connection to, for LOGGING and for the connection
 * count. The decision itself is clientIp.ts's resolveClientIp: with TRUST_PROXY=1 it
 * believes X-Forwarded-For only on a connection from this machine, and only if the
 * header is present and its last entry (the one the proxy appended; earlier entries
 * can be forged) is a real IP address. Where it cannot decide it says "unknown" here,
 * and the WebSocket handshake REFUSES the connection (see the upgrade handler).
 */
function getClientIp(request: http.IncomingMessage): string {
  const resolved = resolveClientIp(request.headers["x-forwarded-for"], request.socket.remoteAddress, TRUST_PROXY, TRUSTED_PROXIES);
  return resolved.ok ? resolved.ip : "unknown";
}

/** A proxy that is not set up properly would otherwise be a silent failure; say so, but
 *  at most once a minute so a flood of bad requests cannot flood the log. */
let lastProxyProblemLogged = 0;
function logProxyProblem(reason: string): void {
  const now = Date.now();
  if (now - lastProxyProblemLogged < 60_000) return;
  lastProxyProblemLogged = now;
  console.error(`PROXY SETUP PROBLEM: ${reason}. WebSocket connections are being refused until this is fixed.`);
}

/**
 * The scheme+host this connection's download/upload LINKS should be built
 * on, e.g. "https://www.bbssupersite.com" - so session.ts can print a
 * working URL without needing to know PORT/HOST/TRUST_PROXY itself. Taken
 * from the WebSocket handshake's own Host header (which is the page's own
 * origin, since the Origin check above already confirmed that) and, with
 * TRUST_PROXY=1, the scheme the proxy reports via X-Forwarded-Proto -
 * otherwise assumed http (this app itself never terminates TLS; a direct
 * connection with no proxy is dev-mode-only, see the Security hardening
 * section of the project roadmap).
 */
function getOrigin(request: http.IncomingMessage): string {
  const host = request.headers.host ?? `localhost:${PORT}`;
  const scheme = TRUST_PROXY && request.headers["x-forwarded-proto"] === "https" ? "https" : "http";
  return `${scheme}://${host}`;
}

// How many WebSocket connections each IP currently has open. Incremented
// when a connection is established and decremented when it closes.
const openConnectionsByIp = new Map<string, number>();

server.on("upgrade", (request, socket, head) => {
  // The request's PATH only - NOT built from the Host header: a malformed Host
  // made `new URL()` throw here and crash the whole server (see requestPath.ts).
  const pathname = requestPathname(request.url);
  if (pathname !== WS_PATH) {
    socket.destroy();
    return;
  }

  // ORIGIN CHECK first (cheapest, and the most specific refusal): the
  // browser's Origin header names the site the page came from. Anything
  // not on the allowed list is refused before the handshake completes.
  // The header is attacker-controlled text, so it is logged via
  // JSON.stringify (which escapes control characters) and truncated -
  // otherwise a crafted Origin could inject terminal escape sequences into
  // the OPERATOR's console, the very attack textSafety.ts guards against
  // on the caller side.
  const origin = request.headers.origin;
  if (!isOriginAllowed(origin, ALLOWED_ORIGINS)) {
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    console.log(
      `Refused WebSocket from ${getClientIp(request)}: origin ` +
      `${JSON.stringify((origin ?? "(none)").slice(0, 200))} is not allowed ` +
      `(set ALLOWED_ORIGINS to change the allowed list)`
    );
    return;
  }

  // Refuse over-the-limit IPs BEFORE completing the WebSocket handshake,
  // so a connection flood costs almost nothing per attempt. (There's a
  // small race - a burst of simultaneous handshakes can each see the
  // count before any of them increments it - so the cap can be exceeded
  // slightly under a burst. Acceptable for a limit meant to stop
  // hoarding, not to be exact.)
  const resolved = resolveClientIp(request.headers["x-forwarded-for"], request.socket.remoteAddress, TRUST_PROXY, TRUSTED_PROXIES);
  if (!resolved.ok) {
    // Fail CLOSED: with TRUST_PROXY=1 and no trustworthy address, refusing is better
    // than letting every visitor share one address (and one lockout allowance).
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    logProxyProblem(resolved.reason);
    return;
  }
  const ip = resolved.ip;
  if ((openConnectionsByIp.get(ip) ?? 0) >= LIMITS.CONNECTIONS_PER_IP) {
    socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    socket.destroy();
    console.log(`Refused connection from ${ip}: over the per-IP connection limit`);
    return;
  }

  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit("connection", ws, request);
  });
});

wss.on("connection", (ws: WebSocket, request: http.IncomingMessage) => {
  const ip = getClientIp(request);
  openConnectionsByIp.set(ip, (openConnectionsByIp.get(ip) ?? 0) + 1);
  console.log(`Client connected from ${ip}`);

  const session = new Session(ws, ip, getOrigin(request));
  session.start();

  let isAlive = true;
  // Idle tracking: when the caller last sent anything, and whether the
  // "are you still there?" warning has already gone out.
  let lastActivity = Date.now();
  let idleWarned = false;
  ws.on("pong", () => {
    isAlive = true;
  });
  const heartbeat = setInterval(() => {
    if (!isAlive) {
      ws.terminate();
      return;
    }
    isAlive = false;
    ws.ping();
  }, HEARTBEAT_INTERVAL_MS);

  const idleTimer = setInterval(() => {
    const idleMs = Date.now() - lastActivity;
    const action = idleAction(idleMs, session.loggedIn, idleWarned, IDLE_CONFIG);
    if (action === "warn") {
      idleWarned = true;
      session.idleWarning(secondsUntilClose(idleMs, true, IDLE_CONFIG));
    } else if (action === "close") {
      clearInterval(idleTimer);
      console.log(`Idle logoff${session.handle ? ` (${session.handle})` : " (never logged in)"}`);
      session.idleLogoff();
      ws.close(1000, "idle");
    }
  }, IDLE_CHECK_INTERVAL_MS);

  ws.on("message", (data, isBinary) => {
    // The client only ever sends text. Ignoring binary frames removes a
    // whole class of odd input for no loss.
    if (isBinary) return;
    lastActivity = Date.now();
    idleWarned = false;
    session.handleInput(data.toString());
  });

  ws.on("close", () => {
    const remaining = (openConnectionsByIp.get(ip) ?? 1) - 1;
    if (remaining <= 0) openConnectionsByIp.delete(ip);
    else openConnectionsByIp.set(ip, remaining);

    console.log(`Client disconnected${session.handle ? ` (was: ${session.handle})` : " (never logged in)"}`);
    clearInterval(heartbeat);
    clearInterval(idleTimer);
    session.disconnect();
  });

  ws.on("error", (err) => {
    console.error("WebSocket error:", err);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Server listening on ${HOST}:${PORT}${DEV_MODE ? " (dev mode: loopback only)" : ""}`);
  console.log(`Allowed WebSocket origins: ${ALLOWED_ORIGINS.join(", ")}`);
  console.log(`Open http://localhost:${PORT}${BASE_PATH}/ in your browser`);
  console.log(`WebSocket endpoint: ws://localhost:${PORT}${WS_PATH}`);
  console.log(
    `Idle logoff: ${IDLE_CONFIG.loggedInCloseMs / 1000}s when logged in ` +
      `(warning ${IDLE_CONFIG.warnLeadMs / 1000}s before), ${IDLE_CONFIG.beforeLoginCloseMs / 1000}s before login.`
  );
  if (TRUST_PROXY) {
    console.log(
      "TRUST_PROXY=1: client IPs are read from X-Forwarded-For (last entry), believed only from this machine" +
        (TRUSTED_PROXIES.length > 0 ? ` and from: ${TRUSTED_PROXIES.join(", ")}` : " (no other proxies are trusted)") +
        "."
    );
  }
});
