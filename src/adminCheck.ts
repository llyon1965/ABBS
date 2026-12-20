// Self-check of the admin web page (run: npm run admin-check). It starts the REAL admin app (adminApp.ts) on a
// throwaway loopback port with its own in-memory database and its own accounts, and talks to it over real HTTP:
// who may reach it at all, the SYSOP login and its lock-out, the session cookie, the CSRF and same-site rules,
// what commands are accepted, that a command really changes the database (and is logged with who did it),
// that an area holding posts is never removed, and the rules the page's own code must follow.

import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { AddressInfo } from "net";
import Database from "better-sqlite3";
import { AdminDeps, MAX_COMMANDS, createAdminApp, isPrivateAddress, parseCommands } from "./adminApp";
import { ADMIN_CSS, ADMIN_JS, adminHtml } from "./adminUi";
import { migrateAreaSchema } from "./areas";
import { listAllMembers } from "./members";

let checks = 0, failures = 0;
function check(n: string, ok: boolean, d = ""): void { checks++; if (!ok) { failures++; console.log(`FAIL  ${n}${d ? "  (" + d + ")" : ""}`); } }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
interface Res { status: number; headers: http.IncomingHttpHeaders; text: string; json: Json }

function request(port: number, method: string, path: string, headers: Record<string, string>, body?: string | Buffer): Promise<Res> {
  return new Promise((resolve, reject) => {
    const h = body !== undefined ? { ...headers, "content-length": String(Buffer.byteLength(body)) } : headers;
    const req = http.request({ host: "127.0.0.1", port, method, path, headers: h }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json: Json = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function newDb(): Database.Database {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE boards (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, read_level INTEGER NOT NULL DEFAULT 0, post_level INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE posts (id INTEGER PRIMARY KEY AUTOINCREMENT, board_id INTEGER NOT NULL, author_id INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE login_attempts (id INTEGER PRIMARY KEY AUTOINCREMENT, handle_attempted TEXT NOT NULL);
    CREATE TABLE private_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, from_user_id INTEGER NOT NULL, to_user_id INTEGER NOT NULL);
    CREATE TABLE catalogs (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, description TEXT NOT NULL DEFAULT '', read_level INTEGER NOT NULL DEFAULT 0, post_level INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE files (id INTEGER PRIMARY KEY AUTOINCREMENT, catalog_id INTEGER NOT NULL, original_filename TEXT NOT NULL DEFAULT '', stored_filename TEXT NOT NULL DEFAULT '' UNIQUE,
      description TEXT NOT NULL DEFAULT '', uploader_id INTEGER NOT NULL DEFAULT 0, size_bytes INTEGER NOT NULL DEFAULT 0, download_count INTEGER NOT NULL DEFAULT 0, uploaded_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE users (id INTEGER PRIMARY KEY, handle TEXT UNIQUE NOT NULL COLLATE NOCASE, security_level INTEGER NOT NULL DEFAULT 0, real_name TEXT, email TEXT, created_at TEXT, last_login_at TEXT, password_hash TEXT, credits INTEGER NOT NULL DEFAULT 0, registered_ip TEXT);
    CREATE TABLE system_texts (key TEXT PRIMARY KEY, body TEXT NOT NULL);
  `);
  db.prepare("INSERT INTO users (id, handle, security_level) VALUES (1, 'SYSOP', 9)").run();
  const addMember = db.prepare("INSERT INTO users (id, handle, security_level, real_name, email, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
  addMember.run(2, "TESTER", 1, "Test Person", "t@example.com", "2026-01-02 03:04:05", "2026-12-01 10:20:30");
  addMember.run(3, "Deputy", 8, "Dee Puty", "d@example.com", "2026-02-02 03:04:05", null);
  addMember.run(4, "newbie", 0, "New B", "n@example.com", "2026-12-19 03:04:05", null);
  addMember.run(5, "deleted_5", 0, null, null, "2026-03-03 03:04:05", null);
  addMember.run(6, "OtherSysop", 9, "Other S", "o@example.com", "2026-04-04 03:04:05", null);
  addMember.run(7, "x; DROP TABLE users; --", 1, "<b>Bold</b>", "x@example.com", "2026-05-05 03:04:05", null);
  db.prepare("INSERT INTO system_texts (key, body) VALUES ('news', 'Old news'), ('about', 'About text'), ('disclaimer', 'Disclaimer text')").run();
  db.prepare("INSERT INTO boards (name) VALUES ('General')").run();
  db.prepare("INSERT INTO boards (name) VALUES ('<img src=x onerror=alert(1)>')").run(); // id 2, will hold a post
  db.prepare("INSERT INTO posts (board_id) VALUES (2)").run();
  db.prepare("INSERT INTO catalogs (name, description) VALUES ('Files', 'Some files')").run();
  migrateAreaSchema(db);
  return db;
}

const USERS: Record<string, { id: number; handle: string; security_level: number; pw: string }> = {
  sysop: { id: 1, handle: "SYSOP", security_level: 9, pw: "sysop-pw" },
  tester: { id: 2, handle: "TESTER", security_level: 1, pw: "tester-pw" },
  deputy: { id: 3, handle: "DEPUTY", security_level: 8, pw: "deputy-pw" },
};

(async () => {
  // ---- the page's own code must follow its rules
  check("the page script has no backtick or dollar-brace (it sits inside String.raw)", !ADMIN_JS.includes("`") && !ADMIN_JS.includes("${"));
  check("the page script never builds HTML or runs strings as code",
    !/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|setTimeout\(\s*["']/.test(ADMIN_JS));
  check("the page script carries the CSRF token on every change and uses same-origin cookies", ADMIN_JS.includes("X-CSRF-Token") && ADMIN_JS.includes("same-origin"));
  check("the HTML has no inline script or style, and links only its own two files",
    !/<script(?![^>]*\bsrc=)/i.test(adminHtml("/abbsadmin")) && !/\sstyle=/i.test(adminHtml("/abbsadmin")) && !/https?:\/\//i.test(adminHtml("/abbsadmin")) && !/https?:\/\//i.test(ADMIN_JS) && !/@import|url\(/.test(ADMIN_CSS));
  check("the base path is escaped in the HTML", adminHtml('/x"><script>').includes("&quot;&gt;&lt;script&gt;") && !adminHtml('/x"><script>').includes('"><script>'));

  // ---- pure helpers
  check("isPrivateAddress: LAN and loopback yes, public no, boundaries exact",
    ["10.1.2.3", "127.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.110.5", "::1", "fd12:3456::1", "fc00::1", "::ffff:192.168.1.5"].every(isPrivateAddress) &&
    ["8.8.8.8", "172.15.0.1", "172.32.0.1", "192.169.0.1", "11.0.0.1", "169.254.1.1", "2001:db8::1", "fe80::1", "not-an-ip", ""].every((a) => !isPrivateAddress(a)));
  check("parseCommands accepts only category/board/catalog commands in sane shapes",
    parseCommands({ commands: [["board", "hide", "1"], ["category", "add", "board", "X"], ["catalog", "show", "2"]] })?.length === 3 &&
    parseCommands({ commands: [["list"]] }) === null &&
    parseCommands({ commands: [["board"]] }) === null &&
    parseCommands({ commands: [["rm", "-rf", "/"]] }) === null &&
    parseCommands({ commands: [["node", "x"]] }) === null &&
    parseCommands({ commands: [] }) === null &&
    parseCommands({ commands: Array.from({ length: MAX_COMMANDS + 1 }, () => ["board", "hide", "1"]) }) === null &&
    parseCommands({ commands: Array.from({ length: MAX_COMMANDS }, () => ["board", "hide", "1"]) }) !== null &&
    parseCommands({ commands: [["board", "hide", 1]] }) === null &&
    parseCommands({ commands: [["board", "x".repeat(201)]] }) === null &&
    parseCommands({ commands: [Array.from({ length: 13 }, () => "board")] }) === null &&
    parseCommands({ commands: "board hide 1" }) === null &&
    parseCommands(null) === null && parseCommands("x") === null && parseCommands({}) === null);

  // ---- the real app on a real port
  const db = newDb();
  const clock = { t: Date.parse("2026-12-20T12:00:00Z") };
  const logs: string[] = [];
  const warns: string[] = [];
  const attempts: Array<{ handle: string; ok: boolean; ip: string }> = [];
  const deps: AdminDeps = {
    db,
    findUser: (h) => Object.values(USERS).find((u) => u.handle.toLowerCase() === h.toLowerCase()),
    verifyPassword: (u, p) => USERS[u.handle.toLowerCase()].pw === p,
    isLoginBlocked: (_h, ip) => attempts.filter((a) => a.ip === ip && !a.ok).length >= 4,
    recordLoginAttempt: (handle, ok, ip) => { attempts.push({ handle, ok, ip }); },
    writeLog: (l) => { logs.push(l); },
    warn: (m) => { warns.push(m); },
    now: () => clock.t,
    version: "9.9.9",
  };
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "abbs-admin-check-"));
  const uploadDir = path.join(work, "uploads");
  const tmpDir = path.join(work, "incoming");
  const app = createAdminApp(deps, { basePath: "/abbsadmin", uploadDir, upload: { uploadDir, tmpDir, maxBytes: 2000 } });
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port;
  const B = "/abbsadmin";
  const LAN = "192.168.110.50";
  const get = (path: string, extra: Record<string, string> = {}) => request(port, "GET", path, { "x-forwarded-for": LAN, ...extra });
  const post = (path: string, body: unknown, extra: Record<string, string> = {}) =>
    request(port, "POST", path, { "x-forwarded-for": LAN, "content-type": "application/json", ...extra }, typeof body === "string" ? body : JSON.stringify(body));
  async function login(handle: string, password: string, extra: Record<string, string> = {}) {
    const res = await post(B + "/api/login", { handle, password }, extra);
    const cookie = (res.headers["set-cookie"]?.[0] ?? "").split(";")[0];
    return { res, cookie, csrf: (res.json?.csrf as string) ?? "" };
  }
  const auth = (s: { cookie: string; csrf: string }) => ({ cookie: s.cookie, "x-csrf-token": s.csrf });
  const cmd = (s: { cookie: string; csrf: string }, commands: string[][], extra: Record<string, string> = {}) =>
    post(B + "/api/commands", { commands }, { ...auth(s), ...extra });

  // ---- who may reach it at all
  const noXff = await request(port, "GET", B + "/", {});
  check("a request with no X-Forwarded-For is refused (the proxy is not set up) and the operator is told", noXff.status === 400 && warns.length === 1 && warns[0].includes("PROXY"));
  await request(port, "GET", B + "/", {});
  check("...but the warning is not repeated within a minute", warns.length === 1);
  clock.t += 61_000;
  await request(port, "GET", B + "/", {});
  check("...and comes again after a minute", warns.length === 2);
  check("a public address is refused", (await get(B + "/", { "x-forwarded-for": "8.8.8.8" })).status === 403);
  check("a visitor cannot dress up as a LAN address: only the LAST entry counts",
    (await get(B + "/", { "x-forwarded-for": "192.168.1.5, 8.8.8.8" })).status === 403 && (await get(B + "/", { "x-forwarded-for": "8.8.8.8, 192.168.1.5" })).status === 200);
  check("an address just outside 172.16/12 is refused, one just inside is allowed",
    (await get(B + "/", { "x-forwarded-for": "172.32.0.1" })).status === 403 && (await get(B + "/", { "x-forwarded-for": "172.16.0.1" })).status === 200);
  check("a garbage address is refused", (await get(B + "/", { "x-forwarded-for": "banana" })).status === 400);
  check("IPv6 private (fd..) and IPv4-mapped LAN addresses are allowed", (await get(B + "/", { "x-forwarded-for": "fd12:3456::1" })).status === 200 && (await get(B + "/", { "x-forwarded-for": "::ffff:192.168.1.5" })).status === 200);
  check("a refused request gets nothing but a bare word (no hint what is here)", (await get(B + "/api/state", { "x-forwarded-for": "8.8.8.8" })).text === "Forbidden");

  // ---- the page and its headers
  const page = await get(B + "/");
  check("the page is served, with its base path and links to its script and stylesheet", page.status === 200 && page.text.includes('data-base="/abbsadmin"') && page.text.includes('src="admin.js"') && page.text.includes('href="admin.css"'));
  const csp = String(page.headers["content-security-policy"] ?? "");
  check("a strict Content-Security-Policy: scripts and styles only from this server, nothing inline, no framing",
    csp.includes("script-src 'self'") && csp.includes("style-src 'self'") && csp.includes("default-src 'none'") && csp.includes("frame-ancestors 'none'") && !csp.includes("unsafe-inline") && !csp.includes("unsafe-eval"));
  check("responses are never cached, not sniffed, not indexed, no referrer, no framing",
    page.headers["cache-control"] === "no-store" && page.headers["x-content-type-options"] === "nosniff" && String(page.headers["x-robots-tag"]).includes("noindex") && page.headers["referrer-policy"] === "no-referrer" && page.headers["x-frame-options"] === "DENY");
  check("the framework does not announce itself", page.headers["x-powered-by"] === undefined);
  const js = await get(B + "/admin.js");
  const css = await get(B + "/admin.css");
  check("the script and the stylesheet are served with the right types", js.status === 200 && String(js.headers["content-type"]).includes("javascript") && js.text === ADMIN_JS && css.status === 200 && String(css.headers["content-type"]).includes("text/css") && css.text === ADMIN_CSS);
  const bare = await get(B);
  check("the bare address redirects to the address with a slash", bare.status === 302 && bare.headers.location === B + "/");
  check("nothing exists outside the base path, and unknown paths are 404", (await get("/")).status === 404 && (await get(B + "/nothing")).status === 404 && (await get(B + "/api/login")).status === 404);
  check("a PUT or DELETE to the API is 404", (await request(port, "PUT", B + "/api/commands", { "x-forwarded-for": LAN })).status === 404 && (await request(port, "DELETE", B + "/api/state", { "x-forwarded-for": LAN })).status === 404);

  // ---- not logged in
  const anon = await get(B + "/api/session");
  check("the session endpoint says nobody is logged in, and shows the version", anon.status === 200 && anon.json.loggedIn === false && anon.json.version === "9.9.9" && anon.json.csrf === undefined);
  check("the lists and the commands need a login", (await get(B + "/api/state")).status === 401 && (await post(B + "/api/commands", { commands: [["board", "hide", "1"]] })).status === 401);
  check("a made-up session cookie is no use", (await get(B + "/api/state", { cookie: "abbs_admin=bogus" })).status === 401);

  // ---- logging in
  const ipA = "192.168.110.61", ipB = "192.168.110.62", ipC = "192.168.110.63";
  const bad1 = await post(B + "/api/login", { handle: "SYSOP", password: "wrong" }, { "x-forwarded-for": ipA });
  const bad2 = await post(B + "/api/login", { handle: "NOBODY", password: "x" }, { "x-forwarded-for": ipA });
  const bad3 = await post(B + "/api/login", { handle: "TESTER", password: "tester-pw" }, { "x-forwarded-for": ipA });
  check("a wrong password, an unknown handle and a correct password at too low a level are all refused with the SAME message",
    bad1.status === 401 && bad2.status === 401 && bad3.status === 401 && bad1.text === bad2.text && bad2.text === bad3.text && bad1.json.error === "Login refused.");
  check("the level-8 account is refused too (the sysop level is 9)", (await post(B + "/api/login", { handle: "DEPUTY", password: "deputy-pw" }, { "x-forwarded-for": ipB })).status === 401);
  check("no cookie is set by a refused login", bad1.headers["set-cookie"] === undefined);
  check("each failure was recorded against the caller's address", attempts.filter((a) => !a.ok && a.ip === ipA).length === 3);
  check("empty fields, over-long fields and non-text fields are refused before any password test",
    (await post(B + "/api/login", { handle: "", password: "x" }, { "x-forwarded-for": ipC })).status === 400 &&
    (await post(B + "/api/login", { handle: "SYSOP" }, { "x-forwarded-for": ipC })).status === 400 &&
    (await post(B + "/api/login", { handle: "S".repeat(33), password: "x" }, { "x-forwarded-for": ipC })).status === 400 &&
    (await post(B + "/api/login", { handle: "SYSOP", password: "p".repeat(73) }, { "x-forwarded-for": ipC })).status === 400 &&
    (await post(B + "/api/login", { handle: ["SYSOP"], password: { a: 1 } }, { "x-forwarded-for": ipC })).status === 400);
  check("a login must be JSON", (await request(port, "POST", B + "/api/login", { "x-forwarded-for": ipC, "content-type": "application/x-www-form-urlencoded" }, "handle=SYSOP&password=sysop-pw")).status === 415);
  check("a login from another site's page is refused", (await post(B + "/api/login", { handle: "SYSOP", password: "sysop-pw" }, { "x-forwarded-for": ipC, origin: "http://evil.example" })).status === 403);
  check("malformed JSON and an oversized body are refused cleanly", (await post(B + "/api/login", "{not json", { "x-forwarded-for": ipC })).status === 400 && (await post(B + "/api/login", JSON.stringify({ handle: "a", password: "x".repeat(40000) }), { "x-forwarded-for": ipC })).status === 413);
  check("none of those attempts got in", attempts.every((a) => !a.ok));

  // the lock-out: 4 failures from one address block it, even with the right password
  for (let i = 0; i < 4; i++) await post(B + "/api/login", { handle: "SYSOP", password: "nope" }, { "x-forwarded-for": "192.168.110.70" });
  const locked = await post(B + "/api/login", { handle: "SYSOP", password: "sysop-pw" }, { "x-forwarded-for": "192.168.110.70" });
  check("after repeated failures an address is locked out - even with the right password", locked.status === 429 && locked.headers["set-cookie"] === undefined);
  check("...and the lock-out is per address (another address is unaffected)", (await login("SYSOP", "sysop-pw", { "x-forwarded-for": "192.168.110.71" })).res.status === 200);

  const s = await login("sysop", "sysop-pw");
  const flags = String((await post(B + "/api/login", { handle: "SYSOP", password: "sysop-pw" })).headers["set-cookie"]?.[0] ?? "");
  check("the SYSOP can log in (the handle is not case-sensitive)", s.res.status === 200 && s.res.json.ok === true && s.res.json.handle === "SYSOP" && s.csrf.length >= 20 && s.cookie.startsWith("abbs_admin="));
  check("the cookie is HttpOnly, SameSite=Strict, limited to the page's path, with a lifetime, and is not Secure over plain HTTP",
    flags.includes("HttpOnly") && flags.includes("SameSite=Strict") && flags.includes("Path=/abbsadmin/") && /Max-Age=\d+/.test(flags) && !flags.includes("Secure"));
  const secure = await post(B + "/api/login", { handle: "SYSOP", password: "sysop-pw" }, { "x-forwarded-proto": "https" });
  check("behind HTTPS (as the proxy reports) the cookie is also Secure", String(secure.headers["set-cookie"]?.[0]).includes("; Secure"));
  const s2 = await login("SYSOP", "sysop-pw");
  check("every login gets a NEW session token and CSRF token", s2.cookie !== s.cookie && s2.csrf !== s.csrf && s.cookie.length > 40);
  check("a successful login is NOT recorded as a BBS login attempt (it would inflate the BBS's call count)", attempts.every((a) => !a.ok));
  check("a successful login is written to the audit log with who and from where", logs.some((l) => l.includes("web:SYSOP@" + LAN) && l.includes("login")));
  const who = await get(B + "/api/session", auth(s));
  check("a reloaded page gets its session back, with the CSRF token", who.json.loggedIn === true && who.json.handle === "SYSOP" && who.json.csrf === s.csrf);

  // ---- reading the lists
  const st = await get(B + "/api/state", auth(s));
  check("the state lists every board and catalogue with counts, and no categories yet",
    st.status === 200 && st.json.boards.areas.length === 2 && st.json.boards.categories.length === 0 && st.json.boards.areas[1].count === 1 && st.json.catalogs.areas[0].description === "Some files" && st.json.catalogs.areas[0].count === 0);
  check("names are sent as plain JSON data (the page puts them in with textContent)", st.json.boards.areas[1].name === "<img src=x onerror=alert(1)>");

  // ---- changing things: the protections
  const body = [["category", "add", "board", "Misc Things"]];
  check("a change with no CSRF token is refused", (await post(B + "/api/commands", { commands: body }, { cookie: s.cookie })).status === 403);
  check("a change with the wrong CSRF token is refused", (await cmd({ cookie: s.cookie, csrf: "x".repeat(s.csrf.length) }, body)).status === 403 && (await cmd({ cookie: s.cookie, csrf: "short" }, body)).status === 403);
  check("another session's CSRF token does not work for this session", (await cmd({ cookie: s.cookie, csrf: s2.csrf }, body)).status === 403);
  check("a change from another site's page is refused even with the right token", (await cmd(s, body, { origin: "http://evil.example" })).status === 403 && (await cmd(s, body, { origin: "null" })).status === 403);
  check("a change must be JSON", (await request(port, "POST", B + "/api/commands", { "x-forwarded-for": LAN, ...auth(s), "content-type": "text/plain" }, JSON.stringify({ commands: body }))).status === 415);
  check("none of those changed anything", (db.prepare("SELECT COUNT(*) AS n FROM categories").get() as { n: number }).n === 0 && logs.every((l) => !l.includes("Misc Things")));
  check("commands outside category/board/catalog are refused", (await cmd(s, [["list"]])).status === 400 && (await cmd(s, [["rm", "-rf", "/"]])).status === 400 && (await cmd(s, [["board", "hide", "1"], ["bash", "x"]])).status === 400);
  check("malformed command lists are refused", (await cmd(s, [])).status === 400 && (await post(B + "/api/commands", { commands: "board hide 1" }, auth(s))).status === 400 && (await post(B + "/api/commands", {}, auth(s))).status === 400);
  check("a refused batch ran NONE of its commands", (db.prepare("SELECT hidden FROM boards WHERE id = 1").get() as { hidden: number }).hidden === 0);

  // ---- changing things: it works
  const add = await cmd(s, body);
  check("a category can be added from the page", add.status === 200 && add.json.ok === true && add.json.message.includes("Misc Things") && !!db.prepare("SELECT 1 FROM categories WHERE name = 'Misc Things' AND kind = 'board'").get());
  check("...and the change was logged with the person, address and command, quoted as typed", logs.some((l) => l.includes("web:SYSOP@" + LAN) && l.includes('category add board "Misc Things"')));
  const mv = await cmd(s, [["board", "move", "1", "1"]]);
  check("an area can be moved into it", mv.json.ok === true && (db.prepare("SELECT category_id FROM boards WHERE id = 1").get() as { category_id: number }).category_id === 1);
  const st2 = await get(B + "/api/state", auth(s));
  check("the new state shows the category and the move", st2.json.boards.categories.length === 1 && st2.json.boards.categories[0].name === "Misc Things" && st2.json.boards.areas[0].category_id === 1);
  const before = logs.length;
  const noop = await cmd(s, [["board", "show", "1"]]);
  check("a command that changes nothing says so and is not logged", noop.json.ok === true && logs.length === before);
  const hide = await cmd(s, [["board", "hide", "1"]]);
  check("hide works (the data stays)", hide.json.ok === true && (db.prepare("SELECT hidden FROM boards WHERE id = 1").get() as { hidden: number }).hidden === 1 && !!db.prepare("SELECT 1 FROM boards WHERE id = 1").get());
  await cmd(s, [["board", "show", "1"]]);

  // the rule that nothing is destroyed by accident
  const rm = await cmd(s, [["board", "remove", "2"]]);
  check("removing a board that holds posts is REFUSED, with the way to hide it - and nothing is lost",
    rm.status === 200 && rm.json.ok === false && rm.json.message.includes("hide") && !!db.prepare("SELECT 1 FROM boards WHERE id = 2").get() && (db.prepare("SELECT COUNT(*) AS n FROM posts").get() as { n: number }).n === 1);
  const batch = await cmd(s, [["category", "add", "board", "Zed"], ["board", "remove", "2"], ["category", "add", "board", "Never"]]);
  check("a batch stops at the first refusal: earlier commands stay done, later ones are not run",
    batch.json.ok === false && batch.json.results.length === 2 && !!db.prepare("SELECT 1 FROM categories WHERE name = 'Zed'").get() && !db.prepare("SELECT 1 FROM categories WHERE name = 'Never'").get());
  const renum = await cmd(s, [["category", "order", "board", "2", "10"], ["category", "order", "board", "1", "20"]]);
  check("a batch of changes (as 'move up') is applied in order and summarised",
    renum.json.ok === true && renum.json.message === "Done (2 changes)." && (db.prepare("SELECT sort_order FROM categories WHERE id = 2").get() as { sort_order: number }).sort_order === 10);
  const empty = await cmd(s, [["board", "show", "1"], ["catalog", "show", "1"]]);
  check("a batch where nothing needed changing says so", empty.json.ok === true && empty.json.message === "Nothing needed changing.");
  const refusedCmd = await cmd(s, [["board", "frobnicate", "1"]]);
  check("the tool's own refusals reach the page as messages, not errors", refusedCmd.status === 200 && refusedCmd.json.ok === false && typeof refusedCmd.json.message === "string" && refusedCmd.json.message.length > 0);
  check("an injected-looking name is stored as text and never executed",
    (await cmd(s, [["board", "add", "x; DROP TABLE boards; --"]])).json.ok === true && (db.prepare("SELECT COUNT(*) AS n FROM boards").get() as { n: number }).n >= 3);

  // ---- the texts
  const tget = await get(B + "/api/texts", auth(s));
  check("the texts list needs a login and shows the three main texts", (await get(B + "/api/texts")).status === 401 && tget.status === 200 &&
    tget.json.texts.map((t: Json) => t.key).join() === "news,about,disclaimer" && tget.json.texts[0].body === "Old news" && tget.json.texts.every((t: Json) => t.core === true));
  const bodyOf = (key: string) => (db.prepare("SELECT body FROM system_texts WHERE key = ?").get(key) as { body: string } | undefined)?.body;
  const tsave = (key: unknown, text: unknown, extra: Record<string, string> = {}) => post(B + "/api/texts/save", { key, body: text }, { ...auth(s), ...extra });
  check("saving a text needs the CSRF token, the same site and JSON",
    (await post(B + "/api/texts/save", { key: "news", body: "x" }, { cookie: s.cookie })).status === 403 &&
    (await tsave("news", "x", { origin: "http://evil.example" })).status === 403 &&
    (await request(port, "POST", B + "/api/texts/save", { "x-forwarded-for": LAN, ...auth(s), "content-type": "text/plain" }, "{}")).status === 415 &&
    (await post(B + "/api/texts/save", { key: "news", body: "x" })).status === 401 && bodyOf("news") === "Old news");
  const logsBefore = logs.length;
  const t1 = await tsave("news", "Line one\r\nLine two\twith tab\u001b[2J and escape\u202e\n\n\n");
  check("a saved text is cleaned: one kind of new line, tabs as spaces, escape and bidi characters gone, no trailing blank lines",
    t1.json.ok === true && bodyOf("news") === "Line one\nLine two    with tab[2J and escape");
  check("...and the log names the text and its size but never its words", logs.length === logsBefore + 1 && logs[logs.length - 1].includes("text save news") && logs[logs.length - 1].includes("web:SYSOP@") && !logs[logs.length - 1].includes("Line one"));
  const t2 = await tsave("news", "Line one\nLine two    with tab[2J and escape");
  check("saving the same text again says no change and is not logged", t2.json.ok === true && t2.json.message.includes("no change") && logs.length === logsBefore + 1);
  check("an empty text, an over-long text and too many lines are refused with a reason, and nothing changes",
    (await tsave("news", "  \n ")).json.ok === false && (await tsave("news", "x".repeat(8001))).json.ok === false &&
    (await tsave("news", Array.from({ length: 201 }, () => "a").join("\n"))).json.ok === false && bodyOf("news") === "Line one\nLine two    with tab[2J and escape");
  check("exactly the limits are accepted", (await tsave("about", "y".repeat(8000))).json.ok === true && (await tsave("about", Array.from({ length: 200 }, () => "a").join("\n"))).json.ok === true);
  check("only the known keys exist: nothing else can be written",
    (await tsave("users", "x")).json.ok === false && (await tsave("news_10", "x")).json.ok === false && (await tsave("news_-1", "x")).json.ok === false &&
    (await tsave("../x", "x")).json.ok === false && (await tsave("NEWS", "x")).json.ok === false && (await tsave("news ", "x")).json.ok === false &&
    (db.prepare("SELECT COUNT(*) AS n FROM system_texts").get() as { n: number }).n === 3);
  check("a key or body that is not text is a bad request", (await tsave(5, "x")).status === 400 && (await tsave("news", 5)).status === 400 && (await tsave(undefined, undefined)).status === 400);
  check("a text with a name that looks like code or SQL is stored as plain text", (await tsave("disclaimer", "'); DROP TABLE users; -- <script>alert(1)</script>")).json.ok === true && bodyOf("disclaimer")!.startsWith("'); DROP") && !!db.prepare("SELECT 1 FROM boards").get());
  const t3 = await tsave("news_3", "Level three news");
  const tl = await get(B + "/api/texts", auth(s));
  check("News for one level can be added, and then lists after the main texts, with its label", t3.json.ok === true && tl.json.texts.length === 4 && tl.json.texts[3].key === "news_3" && tl.json.texts[3].core === false && tl.json.texts[3].label.includes("level 3"));
  const trm = (key: unknown, extra: Record<string, string> = {}) => post(B + "/api/texts/remove", { key }, { ...auth(s), ...extra });
  check("the main texts cannot be removed", (await trm("news")).json.ok === false && (await trm("about")).json.ok === false && (await trm("disclaimer")).json.ok === false && bodyOf("news") !== undefined);
  check("removing needs the CSRF token and the same site", (await post(B + "/api/texts/remove", { key: "news_3" }, { cookie: s.cookie })).status === 403 && (await trm("news_3", { origin: "http://evil.example" })).status === 403 && bodyOf("news_3") !== undefined);
  check("a per-level News can be removed, and removing it again is harmless", (await trm("news_3")).json.ok === true && bodyOf("news_3") === undefined && (await trm("news_3")).json.message.includes("nothing to remove"));
  check("removing a made-up key is refused", (await trm("x")).json.ok === false && (await trm(5)).status === 400);

  // ---- file upload
  check("the page's script knows the upload address", ADMIN_JS.includes("/api/upload") && ADMIN_JS.includes("FormData"));
  check("the login and session answers say how large a file may be", s.res.json.uploadMaxBytes === 2000 && (await get(B + "/api/session", auth(s))).json.uploadMaxBytes === 2000);
  const mp = (fields: Record<string, string>, file?: { field?: string; filename: string; data: Buffer }) => {
    const b = "----abbscheck" + Math.random().toString(16).slice(2);
    const parts: Buffer[] = [];
    for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
    if (file) {
      parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${file.field ?? "file"}"; filename="${file.filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`));
      parts.push(file.data, Buffer.from("\r\n"));
    }
    parts.push(Buffer.from(`--${b}--\r\n`));
    return { body: Buffer.concat(parts), type: `multipart/form-data; boundary=${b}` };
  };
  const upl = (m: { body: Buffer; type: string }, extra: Record<string, string> = {}) =>
    request(port, "POST", B + "/api/upload", { "x-forwarded-for": LAN, "content-type": m.type, ...auth(s), ...extra }, m.body);
  const fileCount = (): number => (db.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n;
  const leftovers = (): number => (fs.existsSync(tmpDir) ? fs.readdirSync(tmpDir).length : 0);
  const stored = (): string[] => (fs.existsSync(uploadDir) ? fs.readdirSync(uploadDir) : []);
  const data = Buffer.from([0, 1, 2, 255, 254, 13, 10, 65, 66]);
  const good = (): { body: Buffer; type: string } => mp({ catalog: "1", description: "A test", name: "My Game.prg" }, { filename: "ignored.bin", data });

  check("an upload with no login is refused before the file is read", (await request(port, "POST", B + "/api/upload", { "x-forwarded-for": LAN, "content-type": good().type }, good().body)).status === 401);
  check("an upload with no CSRF token, from another site, or not as a form is refused",
    (await upl(good(), { "x-csrf-token": "" })).status === 403 && (await upl(good(), { origin: "http://evil.example" })).status === 403 &&
    (await upl(good(), { "x-csrf-token": "x".repeat(s.csrf.length) })).status === 403 && (await upl(good(), { "content-type": "application/json" })).status === 415 &&
    fileCount() === 0 && stored().length === 0 && leftovers() === 0);

  const ok1 = await upl(good());
  const row = db.prepare("SELECT * FROM files WHERE id = 1").get() as { original_filename: string; description: string; uploader_id: number; catalog_id: number; size_bytes: number; stored_filename: string } | undefined;
  check("an upload is added to the catalogue, with the name, description and size, credited to the person logged in",
    ok1.status === 200 && ok1.json.ok === true && fileCount() === 1 && row?.original_filename === "My Game.prg" && row.description === "A test" && row.uploader_id === 1 && row.catalog_id === 1 && row.size_bytes === 9);
  check("...stored on disk under 32 random hex characters with no extension, byte for byte, and nothing left in the arrival folder",
    !!row && /^[0-9a-f]{32}$/.test(row.stored_filename) && stored().length === 1 && stored()[0] === row.stored_filename && fs.readFileSync(path.join(uploadDir, row.stored_filename)).equals(data) && leftovers() === 0);
  check("...and logged with who, from where, and the file name", logs.some((l) => l.includes("web:SYSOP@" + LAN) && l.includes("upload") && l.includes("My Game.prg")));
  const ok2 = await upl(mp({ catalog: "Files", description: "By name", name: "" }, { filename: "fallback.bin", data }));
  check("with no name given, the file's own name is used; the catalogue can be given by name",
    ok2.json.ok === true && (db.prepare("SELECT original_filename FROM files WHERE id = 2").get() as { original_filename: string }).original_filename === "fallback.bin");
  const stCount = await get(B + "/api/state", auth(s));
  check("the catalogue list shows the new file count", stCount.json.catalogs.areas[0].count === 2);

  const filesBefore = fileCount();
  const big = await upl(mp({ catalog: "1", description: "Too big", name: "big.bin" }, { filename: "big.bin", data: Buffer.alloc(5000, 65) }));
  check("a file over the limit is refused (413) and nothing is kept", big.status === 413 && fileCount() === filesBefore && stored().length === filesBefore && leftovers() === 0);
  const refusals: Array<[string, { body: Buffer; type: string }]> = [
    ["unknown catalogue", mp({ catalog: "99", description: "d", name: "a.bin" }, { filename: "a.bin", data })],
    ["empty description", mp({ catalog: "1", description: "  ", name: "a.bin" }, { filename: "a.bin", data })],
    ["description over 80", mp({ catalog: "1", description: "d".repeat(81), name: "a.bin" }, { filename: "a.bin", data })],
    ["slash in the name", mp({ catalog: "1", description: "d", name: "a/b.bin" }, { filename: "a.bin", data })],
    ["dot-dot name", mp({ catalog: "1", description: "d", name: ".." }, { filename: "a.bin", data })],
    ["empty file", mp({ catalog: "1", description: "d", name: "a.bin" }, { filename: "a.bin", data: Buffer.alloc(0) })],
  ];
  for (const [why, m] of refusals) {
    const r = await upl(m);
    check(`refused with a reason, and nothing kept: ${why}`, r.status === 200 && r.json.ok === false && typeof r.json.message === "string" && fileCount() === filesBefore && stored().length === filesBefore && leftovers() === 0, `status ${r.status}`);
  }
  const nofile = await upl(mp({ catalog: "1", description: "d" }));
  const wrongField = await upl(mp({ catalog: "1", description: "d" }, { field: "other", filename: "a.bin", data }));
  check("no file, or a file under another field name, is a bad request", nofile.status === 400 && wrongField.status === 400 && fileCount() === filesBefore && leftovers() === 0);
  check("the same checks apply when the catalogue is hidden from callers (the sysop can still add to it)",
    (await cmd(s, [["catalog", "hide", "1"]])).json.ok === true && (await upl(good())).json.ok === true && (await cmd(s, [["catalog", "show", "1"]])).json.ok === true && fileCount() === filesBefore + 1);

  // ---- members and their levels
  check("the member list needs a login", (await get(B + "/api/members")).status === 401);
  const ml = await get(B + "/api/members", auth(s));
  check("the list is A-Z without erased accounts, marks you, and shows names and emails to the sysop",
    ml.status === 200 && ml.json.total === 6 && ml.json.truncated === false &&
    ml.json.members.map((m: Json) => m.handle).join("|") === "Deputy|newbie|OtherSysop|SYSOP|TESTER|x; DROP TABLE users; --" &&
    ml.json.members.filter((m: Json) => m.self).map((m: Json) => m.handle).join() === "SYSOP" &&
    ml.json.members[1].level === 0 && ml.json.members[1].email === "n@example.com" && ml.json.members[4].real_name === "Test Person" && ml.json.members[4].password_hash === undefined);
  check("a long list is cut at the limit and says so", (() => { const r = listAllMembers(db, 2); return r.members.length === 2 && r.total === 6 && r.truncated === true; })());
  const levelOf = (h: string): number | undefined => (db.prepare("SELECT security_level AS l FROM users WHERE handle = ? COLLATE NOCASE").get(h) as { l: number } | undefined)?.l;
  const lvl = (handle: unknown, level: unknown, extra: Record<string, string> = {}) => post(B + "/api/members/level", { handle, level }, { ...auth(s), ...extra });
  check("changing a level needs a login, the CSRF token, the same site and JSON",
    (await post(B + "/api/members/level", { handle: "newbie", level: 3 })).status === 401 &&
    (await post(B + "/api/members/level", { handle: "newbie", level: 3 }, { cookie: s.cookie })).status === 403 &&
    (await lvl("newbie", 3, { origin: "http://evil.example" })).status === 403 &&
    (await request(port, "POST", B + "/api/members/level", { "x-forwarded-for": LAN, ...auth(s), "content-type": "text/plain" }, "{}")).status === 415 &&
    levelOf("newbie") === 0);
  const lvBefore = logs.length;
  const up3 = await lvl("NEWBIE", 3);
  check("a member's level can be changed (the handle is not case-sensitive)", up3.json.ok === true && levelOf("newbie") === 3 && up3.json.message.includes("0 -> 3"));
  check("...and logged with who, the member's handle and the levels - never their name or email",
    logs.length === lvBefore + 1 && logs[logs.length - 1].includes("web:SYSOP@" + LAN) && logs[logs.length - 1].includes("member level") && logs[logs.length - 1].includes("0 -> 3") &&
    !logs[logs.length - 1].includes("example.com") && !logs[logs.length - 1].includes("New B"));
  const same = await lvl("newbie", 3);
  check("setting the level it already has says so and is not logged", same.json.ok === true && same.json.message.includes("already") && logs.length === lvBefore + 1);
  check("every level from 0 to 8 can be given", (await lvl("newbie", 8)).json.ok === true && levelOf("newbie") === 8 && (await lvl("newbie", 0)).json.ok === true && levelOf("newbie") === 0);
  check("you cannot change your own level", (await lvl("SYSOP", 1)).json.ok === false && (await lvl("sysop", 5)).json.ok === false && levelOf("SYSOP") === 9);
  check("another sysop (level 9) is not changed from the page, nor is anyone raised to 9 or beyond, or below 0",
    (await lvl("OtherSysop", 1)).json.ok === false && levelOf("OtherSysop") === 9 &&
    (await lvl("newbie", 9)).json.ok === false && (await lvl("newbie", 10)).json.ok === false && (await lvl("newbie", -1)).json.ok === false && levelOf("newbie") === 0);
  check("a level that is not a whole number is refused", (await lvl("newbie", 1.5)).json.ok === false && levelOf("newbie") === 0);
  check("a made-up member, an erased account and a missing handle are refused", (await lvl("nobody", 2)).json.ok === false && (await lvl("deleted_5", 2)).json.ok === false && levelOf("deleted_5") === 0);
  check("a level or handle that is not the right kind of value is a bad request", (await lvl("newbie", "3")).status === 400 && (await lvl(5, 3)).status === 400 && (await lvl("", 3)).status === 400 && (await lvl("x".repeat(33), 3)).status === 400 && (await lvl("newbie", null)).status === 400 && levelOf("newbie") === 0);
  check("a handle that looks like SQL is just a name", (await lvl("x; DROP TABLE users; --", 2)).json.ok === true && levelOf("x; DROP TABLE users; --") === 2 && levelOf("TESTER") === 1);
  check("the page's script knows the members address", ADMIN_JS.includes("/api/members"));

  // ---- files already uploaded: list, rename / describe / move, delete
  check("the session answer says file management is on, and the page's script knows its addresses",
    (await get(B + "/api/session", auth(s))).json.canManageFiles === true && ADMIN_JS.includes("/api/files/update") && ADMIN_JS.includes("/api/files/delete") && ADMIN_JS.includes("/api/members/erase"));
  check("the file list needs a login and a catalogue number", (await get(B + "/api/files?catalog=1")).status === 401 && (await get(B + "/api/files", auth(s))).status === 400 && (await get(B + "/api/files?catalog=x", auth(s))).status === 400 && (await get(B + "/api/files?catalog=0", auth(s))).status === 400);
  const fl = await get(B + "/api/files?catalog=1", auth(s));
  check("a catalogue's files are listed newest first with who uploaded them", fl.status === 200 && fl.json.total === fileCount() && fl.json.files[0].id > fl.json.files[fl.json.files.length - 1].id && fl.json.files[0].uploader_handle === "SYSOP" && fl.json.truncated === false && fl.json.files[0].stored_filename === undefined);
  const fup = (body: unknown, extra: Record<string, string> = {}) => post(B + "/api/files/update", body, { ...auth(s), ...extra });
  const fdel = (body: unknown, extra: Record<string, string> = {}) => post(B + "/api/files/delete", body, { ...auth(s), ...extra });
  const fileRow = (id: number) => db.prepare("SELECT * FROM files WHERE id = ?").get(id) as { original_filename: string; description: string; catalog_id: number; stored_filename: string } | undefined;
  check("changing or deleting a file needs a login, the CSRF token, the same site and JSON",
    (await post(B + "/api/files/update", { id: 1, name: "z" })).status === 401 && (await post(B + "/api/files/update", { id: 1, name: "z" }, { cookie: s.cookie })).status === 403 &&
    (await fup({ id: 1, name: "z" }, { origin: "http://evil.example" })).status === 403 &&
    (await post(B + "/api/files/delete", { id: 1 })).status === 401 && (await post(B + "/api/files/delete", { id: 1 }, { cookie: s.cookie })).status === 403 && (await fdel({ id: 1 }, { origin: "http://evil.example" })).status === 403 &&
    (await request(port, "POST", B + "/api/files/delete", { "x-forwarded-for": LAN, ...auth(s), "content-type": "text/plain" }, "{}")).status === 415 &&
    fileRow(1)?.original_filename === "My Game.prg" && stored().length === fileCount());
  const storedBefore = fileRow(1)!.stored_filename;
  const fLogs = logs.length;
  const rn = await fup({ id: 1, name: "  Renamed\tGame.prg ", description: "New words" });
  check("a file can be renamed and re-described (cleaned like any name), and its stored name on disk never changes",
    rn.json.ok === true && fileRow(1)!.original_filename === "Renamed Game.prg" && fileRow(1)!.description === "New words" && fileRow(1)!.stored_filename === storedBefore && fs.existsSync(path.join(uploadDir, storedBefore)));
  check("...and logged with the file number and what changed", logs.length === fLogs + 1 && logs[logs.length - 1].includes("file update 1") && logs[logs.length - 1].includes("web:SYSOP@"));
  check("changing nothing says so and is not logged", (await fup({ id: 1, name: "Renamed Game.prg", description: "New words" })).json.message.includes("no change") && logs.length === fLogs + 1);
  check("a catalogue to move to must exist", (await cmd(s, [["catalog", "add", "Second"]])).json.ok === true);
  const moveRes = await fup({ id: 1, catalog: 2 });
  check("a file can be moved to another catalogue", moveRes.json.ok === true && moveRes.json.message.includes("moved to Second") && fileRow(1)!.catalog_id === 2 && (await get(B + "/api/files?catalog=2", auth(s))).json.total === 1);
  check("names, descriptions and catalogues that are not allowed are refused with a reason, and nothing changes",
    (await fup({ id: 1, name: "" })).json.ok === false && (await fup({ id: 1, name: "a/b" })).json.ok === false && (await fup({ id: 1, name: "a\\b" })).json.ok === false && (await fup({ id: 1, name: ".." })).json.ok === false &&
    (await fup({ id: 1, name: "n".repeat(121) })).json.ok === false && (await fup({ id: 1, description: "  " })).json.ok === false && (await fup({ id: 1, description: "d".repeat(81) })).json.ok === false &&
    (await fup({ id: 1, catalog: 99 })).json.ok === false && (await fup({ id: 1, catalog: 1.5 })).json.ok === false && (await fup({ id: 999, name: "x" })).json.ok === false &&
    fileRow(1)!.original_filename === "Renamed Game.prg" && fileRow(1)!.description === "New words" && fileRow(1)!.catalog_id === 2);
  check("a refused change in a batch of fields changes none of them", (await fup({ id: 1, name: "Fine name", description: "" })).json.ok === false && fileRow(1)!.original_filename === "Renamed Game.prg");
  check("values of the wrong kind are a bad request", (await fup({ id: "1", name: "x" })).status === 400 && (await fup({ id: 1.5, name: "x" })).status === 400 && (await fup({ id: 1, name: 5 })).status === 400 && (await fup({ id: 1, catalog: "2" })).status === 400 && (await fdel({ id: "1" })).status === 400 && (await fdel({})).status === 400);
  check("markup in a name is only text (a closing tag has a slash, which no file name may contain)",
    (await fup({ id: 2, name: "<b>bold<b> <img src=x onerror=alert(1)>" })).json.ok === true && fileRow(2)!.original_filename === "<b>bold<b> <img src=x onerror=alert(1)>" &&
    (await fup({ id: 2, name: "<b>x</b>" })).json.ok === false && fileRow(2)!.original_filename.startsWith("<b>bold<b>"));

  const doomed = fileRow(3)!;
  const dl = await fdel({ id: 3 });
  check("deleting a file removes its listing AND its file on disk, and nothing else",
    dl.json.ok === true && fileRow(3) === undefined && !fs.existsSync(path.join(uploadDir, doomed.stored_filename)) && fileRow(1) !== undefined && fs.existsSync(path.join(uploadDir, storedBefore)) && stored().length === fileCount());
  check("...and it is logged", logs[logs.length - 1].includes("file delete 3"));
  check("deleting a file that is gone is refused", (await fdel({ id: 3 })).json.ok === false);
  fs.writeFileSync(path.join(work, "evil"), "must survive");
  db.prepare("INSERT INTO files (id, catalog_id, original_filename, stored_filename, description, uploader_id, size_bytes) VALUES (50, 1, 'trav', '../evil', 'd', 1, 1)").run();
  const trav = await fdel({ id: 50 });
  check("a stored name of the wrong shape never touches the disk (the row goes, with a warning, and nothing outside the uploads folder is removed)",
    trav.json.ok === true && trav.json.message.includes("not of the usual shape") && fileRow(50) === undefined && fs.readFileSync(path.join(work, "evil"), "utf8") === "must survive");

  // ---- erasing a member
  db.prepare("INSERT INTO posts (board_id, author_id) VALUES (1, 4), (1, 7)").run();
  db.prepare("INSERT INTO private_messages (from_user_id, to_user_id) VALUES (4, 2), (2, 4), (2, 3)").run();
  db.prepare("INSERT INTO login_attempts (handle_attempted) VALUES ('newbie'), ('NEWBIE'), ('TESTER')").run();
  const memberRow = (id: number) => db.prepare("SELECT * FROM users WHERE id = ?").get(id) as { handle: string; real_name: string | null; email: string | null; security_level: number; password_hash: string | null };
  const count = (sql: string): number => (db.prepare(sql).get() as { n: number }).n;
  const erase = (body: unknown, extra: Record<string, string> = {}) => post(B + "/api/members/erase", body, { ...auth(s), ...extra });
  check("erasing needs a login, the CSRF token, the same site and JSON; the handle must be a proper value",
    (await post(B + "/api/members/erase", { handle: "newbie" })).status === 401 && (await post(B + "/api/members/erase", { handle: "newbie" }, { cookie: s.cookie })).status === 403 &&
    (await erase({ handle: "newbie" }, { origin: "http://evil.example" })).status === 403 &&
    (await request(port, "POST", B + "/api/members/erase", { "x-forwarded-for": LAN, ...auth(s), "content-type": "text/plain" }, "{}")).status === 415 &&
    (await erase({ handle: 5 })).status === 400 && (await erase({ handle: "" })).status === 400 && (await erase({ handle: "x".repeat(33) })).status === 400 && memberRow(4).handle === "newbie");
  const eraseLogs = logs.length;
  const prev = await erase({ handle: "newbie" });
  check("without confirmation it is only a PREVIEW: it lists what would change and changes nothing",
    prev.json.ok === true && prev.json.dryRun === true && prev.json.newHandle === "deleted_4" && Array.isArray(prev.json.steps) && prev.json.steps.length > 3 &&
    memberRow(4).handle === "newbie" && memberRow(4).email === "n@example.com" && count("SELECT COUNT(*) AS n FROM private_messages") === 3 && count("SELECT COUNT(*) AS n FROM login_attempts") === 3 && logs.length === eraseLogs);
  check("confirming without the handle typed, or with a different one, does nothing",
    (await erase({ handle: "newbie", confirm: true })).json.ok === false && (await erase({ handle: "newbie", confirm: true, confirmHandle: "TESTER" })).json.ok === false && (await erase({ handle: "newbie", confirm: true, confirmHandle: 4 })).json.ok === false &&
    (await erase({ handle: "newbie", confirm: "yes", confirmHandle: "newbie" })).json.dryRun === true && memberRow(4).handle === "newbie");
  check("you cannot erase yourself, and another sysop is refused",
    (await erase({ handle: "SYSOP", confirm: true, confirmHandle: "SYSOP" })).json.ok === false && (await erase({ handle: "sysop", confirm: true, confirmHandle: "sysop" })).json.ok === false &&
    (await erase({ handle: "OtherSysop", confirm: true, confirmHandle: "OtherSysop" })).json.ok === false && memberRow(1).handle === "SYSOP" && memberRow(6).handle === "OtherSysop" && memberRow(6).email === "o@example.com");
  check("an unknown member and an already-erased account are refused", (await erase({ handle: "nobody", confirm: true, confirmHandle: "nobody" })).json.ok === false && (await erase({ handle: "deleted_5", confirm: true, confirmHandle: "deleted_5" })).json.ok === false);
  const done = await erase({ handle: "NewBie", confirm: true, confirmHandle: " newbie " });
  const gone = memberRow(4);
  check("a confirmed erase anonymises the account: handle, name, email, password and level",
    done.json.ok === true && done.json.dryRun === false && gone.handle === "deleted_4" && gone.real_name === null && gone.email === null && gone.security_level === 0 && String(gone.password_hash).startsWith("ERASED-"));
  check("...deletes their messages and login records, but by default keeps their posts",
    count("SELECT COUNT(*) AS n FROM private_messages") === 1 && count("SELECT COUNT(*) AS n FROM login_attempts") === 1 && count("SELECT COUNT(*) AS n FROM posts WHERE author_id = 4") === 1);
  check("...and is logged by handle and choice only, never by name or email",
    logs.length === eraseLogs + 1 && logs[logs.length - 1].includes("member erase NewBie") && logs[logs.length - 1].includes("deleted_4") && logs[logs.length - 1].includes("kept") && !logs[logs.length - 1].includes("example.com") && !logs[logs.length - 1].includes("New B"));
  check("the erased account no longer appears in the member list", !(await get(B + "/api/members", auth(s))).json.members.some((m: Json) => m.handle === "newbie" || m.handle.startsWith("deleted_")));
  const del2 = await erase({ handle: "x; DROP TABLE users; --", deletePosts: true, confirm: true, confirmHandle: "x; DROP TABLE users; --" });
  check("with the board-posts choice ticked, their posts go too", del2.json.ok === true && count("SELECT COUNT(*) AS n FROM posts WHERE author_id = 7") === 0 && memberRow(7).handle === "deleted_7" && logs[logs.length - 1].includes("deleted") && count("SELECT COUNT(*) AS n FROM users") === 7);

  // ---- logging out, expiry, limits
  check("logging out needs the CSRF token", (await post(B + "/api/logout", {}, { cookie: s2.cookie })).status === 403);
  const out = await post(B + "/api/logout", {}, auth(s2));
  check("logging out ends that session and clears the cookie", out.status === 200 && String(out.headers["set-cookie"]?.[0]).includes("Max-Age=0") && (await get(B + "/api/state", auth(s2))).status === 401);
  check("...other sessions carry on", (await get(B + "/api/state", auth(s))).status === 200);

  const idle = await login("SYSOP", "sysop-pw");
  clock.t += 30 * 60 * 1000 + 1;
  check("a session with no activity for 30 minutes ends", (await get(B + "/api/state", auth(idle))).status === 401);
  const active = await login("SYSOP", "sysop-pw");
  let steps = 0;
  for (; steps < 40; steps++) {
    clock.t += 25 * 60 * 1000;
    if ((await get(B + "/api/state", auth(active))).status === 401) break;
  }
  check("an ACTIVE session still ends 8 hours after login", steps >= 15 && steps < 25, `ended after ${steps} steps`);

  const first = await login("SYSOP", "sysop-pw");
  let newest = first;
  for (let i = 0; i < 25; i++) { clock.t += 1000; newest = await login("SYSOP", "sysop-pw"); }
  check("there is a cap on open sessions: after many logins the oldest is dropped and the newest works",
    (await get(B + "/api/state", auth(first))).status === 401 && (await get(B + "/api/state", auth(newest))).status === 200);

  // ---- a stricter level setting
  const strict = createAdminApp(deps, { basePath: "/abbsadmin", minLevel: 10 });
  const strictServer = http.createServer(strict);
  await new Promise<void>((r) => strictServer.listen(0, "127.0.0.1", () => r()));
  const sp = (strictServer.address() as AddressInfo).port;
  const sres = await request(sp, "POST", B + "/api/login", { "x-forwarded-for": "192.168.110.99", "content-type": "application/json" }, JSON.stringify({ handle: "SYSOP", password: "sysop-pw" }));
  check("the minimum level can be raised (a level-9 sysop is then refused)", sres.status === 401);
  strictServer.close();
  server.close();
  fs.rmSync(work, { recursive: true, force: true });

  console.log(`\n${checks} checks, ${failures} failed.`);
  if (failures > 0) process.exitCode = 1; else console.log("All admin-page checks passed.");
})().catch((err) => {
  console.error("admin-check crashed:", err);
  process.exit(1);
});
