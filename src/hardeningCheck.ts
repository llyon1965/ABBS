// Self-check of the hardening logic that can be tested without a database or a
// network (run: npm run hd-check): the idle-logoff timeline (idle.ts), the
// rate-limit arithmetic (rateRules.ts) and the sanity of the numbers in
// limits.ts. It exits non-zero if anything is wrong.
//
// What it cannot test - the database counting in rateLimit.ts, the timer in
// server.ts and the screens - is covered by the manual test list.

import { idleAction, idleConfig, secondsUntilClose } from "./idle";
import { LIMITS } from "./limits";
import { describeWait, Rule, waitSeconds, WindowState } from "./rateRules";
import { sanitizeForDisplay, stripEscapeSequences } from "./textSafety";
import { BOOT_LINES, COLOUR, FRAME_WIDTH, ROLE, blockWord, endsReset, frame, gauge, loginScreen, logoScreen, paint, rule, stripSgr, visibleWidth } from "./screen";
import { MAIN_MENU_COMMANDS } from "./commands";
import { CREDITS_LINES, getCreditsText } from "./credits";
import { getVersionScreen, ORIGINAL_AUTHOR, ORIGINAL_NAME } from "./version";
import fs from "fs";
import path from "path";
import { CONTENT_SECURITY_POLICY, SECURITY_HEADERS } from "./securityHeaders";
import { missingVendorFiles, VENDOR_FILES } from "./vendorAssets";
import { requestPathname } from "./requestPath";
import { makeStoredName, STORED_NAME_PATTERN } from "./storedName";
import { resolveClientIp, parseTrustedProxies, canonicalIp } from "./clientIp";
import { parseBasePath } from "./basePath";

let checks = 0;
let failures = 0;

function check(name: string, ok: boolean, detail = ""): void {
  checks++;
  if (!ok) {
    failures++;
    console.log(`FAIL  ${name}${detail ? "  (" + detail + ")" : ""}`);
  }
}

const SEC = 1000;
const MIN = 60 * SEC;

// -------------------------------------------------------------- the idle timeline
{
  const cfg = idleConfig();
  check("a logged-in connection is logged off after 15 minutes", cfg.loggedInCloseMs === 15 * MIN);
  check("...with a warning 1 minute before", cfg.warnLeadMs === MIN);
  check("a connection that never logs in is dropped after 3 minutes", cfg.beforeLoginCloseMs === 3 * MIN);

  // Logged in.
  check("0 seconds idle: nothing", idleAction(0, true, false, cfg) === "none");
  check("13m59s idle: still nothing", idleAction(14 * MIN - SEC, true, false, cfg) === "none");
  check("14m00s idle: the warning", idleAction(14 * MIN, true, false, cfg) === "warn");
  check("...but only ONCE (already warned)", idleAction(14 * MIN + 30 * SEC, true, true, cfg) === "none");
  check("14m59s idle, warned: nothing yet", idleAction(15 * MIN - SEC, true, true, cfg) === "none");
  check("15m00s idle: log off", idleAction(15 * MIN, true, true, cfg) === "close");
  check("...even if the warning was never sent", idleAction(15 * MIN, true, false, cfg) === "close");
  check("long past the limit: log off", idleAction(2 * 60 * MIN, true, true, cfg) === "close");

  // Not logged in.
  check("before login: 2m59s is fine", idleAction(3 * MIN - SEC, false, false, cfg) === "none");
  check("before login: 3m00s drops the connection", idleAction(3 * MIN, false, false, cfg) === "close");
  check("before login there is no warning", idleAction(2 * MIN + 30 * SEC, false, false, cfg) === "none");

  // Counting down.
  check("seconds until logoff", secondsUntilClose(14 * MIN, true, cfg) === 60 && secondsUntilClose(14 * MIN + 30 * SEC, true, cfg) === 30);
  check("...is never less than 1", secondsUntilClose(15 * MIN, true, cfg) === 1 && secondsUntilClose(20 * MIN, true, cfg) === 1);

  // A test override (IDLE_TIMEOUT_SECONDS=40).
  const quick = idleConfig(40);
  check("an override of 40s: log off at 40s", quick.loggedInCloseMs === 40 * SEC);
  check("...warning at half the time (20s) rather than a full minute before", quick.warnLeadMs === 20 * SEC && idleAction(20 * SEC, true, false, quick) === "warn");
  check("...and the pre-login limit shrinks with it", quick.beforeLoginCloseMs === 40 * SEC);
  check("a bad override (0, negative, NaN) falls back to the default",
    idleConfig(0).loggedInCloseMs === 15 * MIN && idleConfig(-5).loggedInCloseMs === 15 * MIN && idleConfig(undefined).loggedInCloseMs === 15 * MIN);

  // For any timeout, the warning comes strictly before the logoff.
  let ordered = true;
  for (const s of [10, 30, 40, 60, 120, 900, 3600]) {
    const c = idleConfig(s);
    if (!(c.loggedInCloseMs - c.warnLeadMs > 0 && c.warnLeadMs > 0)) ordered = false;
    if (idleAction(c.loggedInCloseMs - c.warnLeadMs, true, false, c) !== "warn") ordered = false;
    if (idleAction(c.loggedInCloseMs - c.warnLeadMs - 1, true, false, c) !== "none") ordered = false;
  }
  check("for any timeout the warning is sent before the logoff, once", ordered);
}

// ---------------------------------------------------------- the rate arithmetic
{
  const burst: Rule = { seconds: 600, max: 5 };
  const daily: Rule = { seconds: 86400, max: 50 };
  const state = (rule: Rule, count: number, age = 0): WindowState => ({ rule, count, blockingAgeSeconds: age });

  check("nothing recent: allowed", waitSeconds([state(burst, 0), state(daily, 0)]) === 0);
  check("under every limit: allowed", waitSeconds([state(burst, 4), state(daily, 49)]) === 0);
  check("no rules at all: allowed", waitSeconds([]) === 0);

  // Five posts 30 seconds apart: the sixth, at t=150, must wait until the first (150s old) leaves the window.
  check("a full burst window: wait until the oldest action ages out (600 - 150 = 450s)", waitSeconds([state(burst, 5, 150)]) === 450);
  check("the wait shrinks as time passes (the blocking action is older)", waitSeconds([state(burst, 5, 400)]) === 200);
  check("an action just inside the window waits almost the whole window", waitSeconds([state(burst, 5, 1)]) === 599);

  check("when two rules are full the LONGER wait decides",
    waitSeconds([state(burst, 5, 150), state(daily, 50, 1000)]) === 85400);
  check("a full rule never costs less than 1 second", waitSeconds([state(burst, 5, 600)]) === 1 && waitSeconds([state(burst, 5, 700)]) === 1);
  check("a rule that is not full is ignored whatever its age", waitSeconds([state(burst, 4, 5), state(daily, 10, 5)]) === 0);
  check("more actions than the limit still counts as full", waitSeconds([state(burst, 9, 100)]) === 500);

  check("describing a wait: seconds", describeWait(1) === "1 second" && describeWait(45) === "45 seconds" && describeWait(59) === "59 seconds");
  check("...minutes, rounded UP so it never promises too little", describeWait(60) === "1 minute" && describeWait(61) === "2 minutes" && describeWait(450) === "8 minutes");
  check("...hours", describeWait(3600) === "60 minutes" && describeWait(3601) === "2 hours" && describeWait(85400) === "24 hours");
  check("...never zero or negative", describeWait(0) === "1 second" && describeWait(-5) === "1 second");
}

// ------------------------------------------------------- sanity of the numbers
{
  const lists: Array<[string, readonly Rule[]]> = [
    ["posts", LIMITS.RATE_POSTS],
    ["messages", LIMITS.RATE_MESSAGES],
    ["per-recipient messages", LIMITS.RATE_MESSAGES_PER_RECIPIENT],
    ["uploads", LIMITS.RATE_UPLOADS],
  ];
  for (const [name, rules] of lists) {
    check(`${name}: has at least one rule`, rules.length >= 1);
    check(`${name}: every window and maximum is positive`, rules.every((r) => r.seconds > 0 && r.max > 0 && Number.isInteger(r.max)));
    let ascending = true;
    for (let i = 1; i < rules.length; i++) {
      if (!(rules[i].seconds > rules[i - 1].seconds && rules[i].max >= rules[i - 1].max)) ascending = false;
    }
    check(`${name}: longer windows allow at least as many actions as shorter ones`, ascending);
  }

  const dailyMessages = LIMITS.RATE_MESSAGES[LIMITS.RATE_MESSAGES.length - 1].max;
  check("the per-recipient limit is no more than the daily message limit", LIMITS.RATE_MESSAGES_PER_RECIPIENT[0].max <= dailyMessages);
  check("the exemption is for the sysop level (9)", LIMITS.RATE_EXEMPT_LEVEL === 9);

  check("the idle warning is shorter than the logged-in limit", LIMITS.IDLE_WARNING_SECONDS < LIMITS.IDLE_LOGGED_IN_SECONDS);
  check("the pre-login limit is shorter than the logged-in one", LIMITS.IDLE_BEFORE_LOGIN_SECONDS < LIMITS.IDLE_LOGGED_IN_SECONDS);
  check("the logged-in limit is at least a few minutes (a web terminal is left open while reading)", LIMITS.IDLE_LOGGED_IN_SECONDS >= 5 * 60);
}

// ------------------------------------------- stored text shown on a terminal
{
  // A terminal needs "\r\n" to return to the left edge. Stored text (the login
  // disclaimer, the news, About) is full of bare "\n", so every screen that shows
  // it must pass it through sanitizeForDisplay() - a missed call once made the privacy
  // paragraph print staircased, starting part-way across the screen.
  // Counts line feeds that are NOT preceded by a carriage return (a plain loop: no
  // regex lookbehind, which older build targets do not accept).
  const bareLineFeeds = (s: string): number => {
    let n = 0;
    for (let i = 0; i < s.length; i++) if (s[i] === "\n" && s[i - 1] !== "\r") n++;
    return n;
  };

  const paragraphs = "First paragraph.\n\nSECOND paragraph.\nThird line.";
  check("raw stored text with line breaks DOES contain bare line feeds (the bug's cause)", bareLineFeeds(paragraphs) === 3);
  const shown = sanitizeForDisplay(paragraphs);
  check("after sanitizeForDisplay there is no bare line feed left", bareLineFeeds(shown) === 0);
  check("...every line break became a CRLF, and none was lost", shown === "First paragraph.\r\n\r\nSECOND paragraph.\r\nThird line.");
  check("text that already has CRLF is not doubled", sanitizeForDisplay("a\r\nb") === "a\r\nb");
  check("a lone carriage return becomes a normal line break", sanitizeForDisplay("a\rb") === "a\r\nb");
  check("a blank line stays a blank line", sanitizeForDisplay("a\n\nb").split("\r\n").length === 3);
  check("terminal control characters are stripped (defence in depth)", sanitizeForDisplay("hi\u001b[2Jthere\u0007") === "hi[2Jthere");
  check("ordinary text, accents and emoji pass through untouched", sanitizeForDisplay("caf\u00e9 \u2713") === "caf\u00e9 \u2713");
}

// ------------------------------------------------------------------ the credits
{
  const text = getCreditsText();
  const longest = CREDITS_LINES.reduce((a, b) => (b.length > a.length ? b : a), "");

  check("every credits line fits an 80-column terminal", longest.length <= 78, `${longest.length}: ${longest}`);
  check("the credits are not so long they scroll off the screen at once (32 lines at most)", CREDITS_LINES.length <= 32, String(CREDITS_LINES.length));
  let bare = 0;
  for (let i = 0; i < text.length; i++) if (text[i] === "\n" && text[i - 1] !== "\r") bare++;
  check("line breaks are CRLF, none bare (so nothing staircases)", bare === 0 && text.endsWith("\r\n"));

  const required = [
    "THE ORIGINAL", "THE GAMES", "SOFTWARE USED", "Nick Smith", "Andrew Wiskow", "Cottonwood BBS", "2007", "1985-1990",
    "All American BBS 128", "12.5B", "Hacker Master", "Hangman", "Wordstar", "Creative Computing", "David H. Ahl",
    "People's Computer Company", "Quadrant Conflict", "MIT", "Feedback (F)",
  ];
  const missing = required.filter((s) => !text.includes(s));
  check("every credit the provenance audit found is present", missing.length === 0, "missing: " + missing.join(", "));

  // The original author's private details are in the original source; none may be repeated.
  const privateBits = ["Ward", "Martinez", "Concord", "P.O.", "94553", "94520", "326", "415", "Skyles"];
  const leaked = privateBits.filter((s) => text.includes(s));
  check("no address, PO box or phone number of the original author appears", leaked.length === 0, "found: " + leaked.join(", "));
  check("...and nothing that looks like a phone number", !/\b\d{3}[-. ]\d{3}[-. ]\d{4}\b/.test(text) && !/\d{7,}/.test(text));

  // The source names no author for the classics; the screen must not invent one.
  const invented = ["Mayfield", "Albrecht", "Storer", "Dyment", "Leibowitz", "Noftle", "Lynch"].filter((s) => text.includes(s));
  check("no individual is credited for the classic games (the source names none)", invented.length === 0, "found: " + invented.join(", "));

  const screen = getVersionScreen();
  check("V shows the version, the port's author and then the credits",
    screen.includes("VERSION AND CREDITS") && screen.includes("Version ") && screen.includes("by Lance Lyon") && screen.endsWith(text));
  check("the names other code imports from version.ts still work", ORIGINAL_AUTHOR === "Nick Smith" && ORIGINAL_NAME === "All American BBS 128");
}

// ------------------------------------- the browser page, self-hosting and the security policy
{
  const root = path.join(__dirname, "..");
  const publicDir = path.join(root, "public");
  const html = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
  const js = fs.readFileSync(path.join(publicDir, "terminal.js"), "utf8");

  // ---- the Content-Security-Policy, parsed into directives
  const policy = new Map<string, string[]>();
  for (const part of CONTENT_SECURITY_POLICY.split(";")) {
    const words = part.trim().split(/\s+/);
    if (words[0]) policy.set(words[0], words.slice(1));
  }
  const dir = (name: string): string[] => policy.get(name) ?? ["(missing)"];

  check("the policy lets scripts come only from this server", dir("script-src").join(" ") === "'self'", dir("script-src").join(" "));
  check("...with no inline scripts and no eval anywhere", !CONTENT_SECURITY_POLICY.includes("unsafe-eval") && !["default-src", "script-src"].some((d) => dir(d).includes("'unsafe-inline'")));
  check("everything defaults to this server", dir("default-src").join(" ") === "'self'");
  check("no directive names a remote host or a wildcard (no http:, https: or *)",
    !/(^|\s)(https?:|\*)/.test(CONTENT_SECURITY_POLICY.replace(/ws: wss:/g, "")), CONTENT_SECURITY_POLICY);
  check("plug-ins, <base> tags and framing are all forbidden", dir("object-src").join() === "'none'" && dir("base-uri").join() === "'none'" && dir("frame-ancestors").join() === "'none'");
  check("forms may post only to this server", dir("form-action").join() === "'self'");
  check("the WebSocket is allowed (same server, ws: and wss:)", dir("connect-src").includes("'self'") && dir("connect-src").includes("ws:") && dir("connect-src").includes("wss:"));
  check("the one relaxation is inline STYLES, which xterm.js needs and which cannot run code", dir("style-src").includes("'unsafe-inline'"));

  const headerNames = SECURITY_HEADERS.map(([n]) => n);
  const headerValue = (n: string): string => SECURITY_HEADERS.find(([name]) => name === n)?.[1] ?? "(missing)";
  check("the other security headers are present, once each",
    new Set(headerNames).size === headerNames.length && headerValue("X-Content-Type-Options") === "nosniff" &&
      headerValue("Referrer-Policy") === "no-referrer" && headerValue("X-Frame-Options") === "DENY");

  // ---- only five whitelisted files can ever be served from node_modules
  check("exactly seven vendor files are whitelisted", VENDOR_FILES.size === 7 && [...VENDOR_FILES.keys()].sort().join() === "xterm-LICENSE.txt,xterm-addon-canvas-LICENSE.txt,xterm-addon-canvas.js,xterm-addon-fit-LICENSE.txt,xterm-addon-fit.js,xterm.css,xterm.js", [...VENDOR_FILES.keys()].join());
  check("every one of them lives inside the xterm packages (no path escapes)",
    [...VENDOR_FILES.values()].every((v) => /^@xterm\/(xterm|addon-(fit|canvas))\//.test(v.file) && !v.file.includes("..")));
  check("the licences are among them (xterm's MIT licence asks for its notice)", VENDOR_FILES.has("xterm-LICENSE.txt") && VENDOR_FILES.has("xterm-addon-fit-LICENSE.txt") && VENDOR_FILES.has("xterm-addon-canvas-LICENSE.txt"));

  // ---- the page itself must stay self-contained
  check("index.html has NO inline script", !/<script(?![^>]*\bsrc=)[^>]*>/i.test(html));
  check("index.html loads nothing from another site (no http(s):// src or href)", !/(?:src|href)\s*=\s*["']\s*(?:https?:)?\/\//i.test(html));
  check("...and does not mention a CDN", !/jsdelivr|unpkg|cdnjs|googleapis|gstatic/i.test(html + js));
  // The real tags, in document order (not words that happen to appear in a comment).
  const scriptSrcs: string[] = [];
  const scriptTag = /<script[^>]*\bsrc="([^"]+)"/gi;
  let tag: RegExpExecArray | null;
  while ((tag = scriptTag.exec(html)) !== null) scriptSrcs.push(tag[1]);
  const linkHrefs: string[] = [];
  const linkTag = /<link[^>]*\bhref="([^"]+)"/gi;
  while ((tag = linkTag.exec(html)) !== null) linkHrefs.push(tag[1]);
  check("index.html loads exactly the self-hosted stylesheet", linkHrefs.join() === "vendor/xterm.css", linkHrefs.join());
  check("...and the scripts, in order: xterm.js, the canvas and fit add-ons, then terminal.js (which needs them)",
    scriptSrcs.join() === "vendor/xterm.js,vendor/xterm-addon-canvas.js,vendor/xterm-addon-fit.js,terminal.js", scriptSrcs.join());
  // The phone fit: pull fitFontSize() out of terminal.js and run it. DESKTOP MUST NOT CHANGE.
  const fitSrc = /function fitFontSize\([^)]*\) \{[\s\S]*?\n\}/.exec(js);
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const fit = fitSrc ? (new Function(fitSrc[0] + "; return fitFontSize;")() as (w: number, m: number, r: number) => number) : null;
  let desktopSame = fit !== null;
  if (fit) for (let w = 640; w <= 6000; w += 7) if (fit(w, 16, 0.5) !== 16) desktopSame = false;
  check("phone fit: any page wide enough for 80 columns at size 16 (640 pixels of text) keeps size 16 exactly - desktop is unchanged", desktopSame);
  check("phone fit: narrower pages shrink the font so 80 columns fit (390-pixel phone -> 9, a larger size never wins, never below 7)",
    fit !== null && fit(367, 16, 0.5) === 9 && fit(300, 16, 0.5) === 7 && fit(0, 16, 0.5) === 7 && fit(100000, 12, 0.5) === 12 && fit(639, 16, 0.5) === 15 &&
      [320, 360, 390, 414, 480, 600].every((w) => fit !== null && fit(w - 25, 16, 0.5) * 0.5 * 80 <= w - 25 || fit !== null && fit(w - 25, 16, 0.5) === 7));
  check("phone fit: an explicit ?size= switches the shrinking off, and the font is re-fitted when the window is resized",
    js.includes("explicitSize") && js.includes("sizeNow") && /addEventListener\("resize"[\s\S]*?sizeNow\(\)/.test(js));
  check("terminal.js loads the canvas renderer after open(), tolerates its absence, and keeps custom box drawing on",
    js.indexOf("term.open(") > 0 && js.indexOf("CanvasAddon") > js.indexOf("term.open(") && js.includes("customGlyphs: true") && js.includes("try {"));
  check("terminal.js contains no web address, eval or Function constructor", !/https?:\/\//.test(js.replace(/\/\/.*$/gm, "")) && !/\beval\s*\(|new\s+Function\s*\(/.test(js));
  check("terminal.js still does its job: opens the /ws WebSocket and handles input", js.includes("/ws") && js.includes("new WebSocket") && js.includes("term.onData"));

  // ---- nothing stray may sit in public/ (it would be served to the world)
  const stray = fs.readdirSync(publicDir).filter((f) => /copy|backup|\.bak$|\.old$|~$|\.orig$/i.test(f));
  check("public/ holds no stray copy or backup file (anything there is served)", stray.length === 0, stray.join(", "));

  // ---- the libraries are pinned and installed
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as { dependencies: Record<string, string> };
  check("xterm and its fit add-on are pinned to the exact versions the page used (no ^ or ~)",
    pkg.dependencies["@xterm/xterm"] === "5.5.0" && pkg.dependencies["@xterm/addon-fit"] === "0.10.0" && pkg.dependencies["@xterm/addon-canvas"] === "0.7.0" && !pkg.dependencies["xterm"],
    `${pkg.dependencies["@xterm/xterm"]} / ${pkg.dependencies["@xterm/addon-fit"]} / ${pkg.dependencies["@xterm/addon-canvas"]}`);
  const missing = missingVendorFiles();
  check("the vendor files are installed (if this fails, run: npm install)", missing.length === 0, "missing: " + missing.join(", "));
}

// ------------------------------- request paths and stored file names (deployment review)
{
  check("requestPathname: an ordinary path, with or without a query string",
    requestPathname("/abbs/ws") === "/abbs/ws" && requestPathname("/abbs/ws?x=1") === "/abbs/ws" && requestPathname("/") === "/");
  check("...but '//host/path', an absolute URL, or a target not starting with / is refused",
    requestPathname("//evil.com/abbs/ws") === null && requestPathname("http://evil.com/abbs/ws") === null &&
      requestPathname("abbs/ws") === null && requestPathname("") === null && requestPathname(undefined) === null);
  let pathThrew = false;
  try {
    for (const nasty of ["/\u0000", "/a b", "/%zz", "/\\\\", "/[", "/%", "/?", "/#", "/..", "/../..", "/\ud800", "/a\r\nb"]) requestPathname(nasty);
    for (let i = 0; i < 5000; i++) {
      let s = "/";
      const len = Math.floor(Math.random() * 40);
      for (let j = 0; j < len; j++) s += String.fromCharCode(Math.floor(Math.random() * 0x3000));
      requestPathname(s);
    }
  } catch {
    pathThrew = true;
  }
  check("hostile request targets never throw (one that did used to kill the server)", !pathThrew);

  const names = new Set<string>();
  for (let i = 0; i < 300; i++) names.add(makeStoredName());
  check("stored upload names are 32 random hex characters with no dot and no extension", [...names].every((n) => STORED_NAME_PATTERN.test(n) && !n.includes(".")));
  check("...they are unique, and nothing the member sent can influence them (no parameters)", names.size === 300 && makeStoredName.length === 0);

  // Tripwires on server.ts itself, so neither bug can quietly come back.
  const serverSource = fs.readFileSync(path.join(__dirname, "..", "src", "server.ts"), "utf8");
  check("server.ts never builds a URL from the Host header (that crashed the server)", !/new URL\([^)]*headers\.host/.test(serverSource));
  check("server.ts uses the safe path parser for WebSocket upgrades", serverSource.includes("requestPathname(request.url)"));
  check("server.ts never keeps the extension of an uploaded file's name", !/extname\(\s*file\.originalname/.test(serverSource));
  check("server.ts stores uploads under makeStoredName()", serverSource.includes("makeStoredName()"));
}

// -------------------------------------------- who a connection is from (deployment review)
{
  const who = (xff: string | string[] | undefined, remote: string | undefined, trust: boolean): string => {
    const r = resolveClientIp(xff, remote, trust);
    return r.ok ? r.ip : "REFUSED";
  };

  check("no proxy: the socket's own address is used (::ffff: stripped) and a forged header is IGNORED",
    who(undefined, "203.0.113.7", false) === "203.0.113.7" && who(undefined, "::ffff:203.0.113.7", false) === "203.0.113.7" && who("1.2.3.4", "203.0.113.7", false) === "203.0.113.7");
  check("behind the proxy: the address Apache added is used", who("203.0.113.5", "127.0.0.1", true) === "203.0.113.5" && who("203.0.113.5", "::1", true) === "203.0.113.5" && who("203.0.113.5", "::ffff:127.0.0.1", true) === "203.0.113.5");
  check("...the LAST entry counts, never the first (a visitor can forge earlier ones)",
    who("6.6.6.6, 203.0.113.5", "127.0.0.1", true) === "203.0.113.5" && who("6.6.6.6, 7.7.7.7, 8.8.8.8, 203.0.113.5", "127.0.0.1", true) === "203.0.113.5" && who(["6.6.6.6", "203.0.113.5"], "127.0.0.1", true) === "203.0.113.5");
  check("...IPv6 visitors work, and an IPv4-mapped one is normalised", who("2001:db8::1", "127.0.0.1", true) === "2001:db8::1" && who("::ffff:203.0.113.5", "127.0.0.1", true) === "203.0.113.5");
  check("FAILS CLOSED: no header means REFUSED (never quietly 'everyone is 127.0.0.1')",
    who(undefined, "127.0.0.1", true) === "REFUSED" && who("", "127.0.0.1", true) === "REFUSED" && who("   ", "127.0.0.1", true) === "REFUSED" && who("203.0.113.5,", "127.0.0.1", true) === "REFUSED");
  check("...a last entry that is not an IP address is refused, never stored as one",
    ["not-an-ip", "203.0.113.5:443", "999.1.1.1", "<script>", "1.2.3", "203.0.113.5 evil", "-"].every((v) => who(v, "127.0.0.1", true) === "REFUSED"));
  check("...and a header on a connection NOT from this machine is not believed (forgery if the port were exposed)",
    who("203.0.113.5", "198.51.100.9", true) === "REFUSED" && who("203.0.113.5", "10.0.0.5", true) === "REFUSED" && who("203.0.113.5", undefined, true) === "REFUSED" &&
      who("203.0.113.5", "1.127.0.0.1", true) === "REFUSED" && who("203.0.113.5", "localhost", true) === "REFUSED" && who("203.0.113.5", "128.0.0.1", true) === "REFUSED");
  let ipThrew = false;
  try {
    for (let i = 0; i < 5000; i++) {
      let s = "";
      const n = Math.floor(Math.random() * 30);
      for (let j = 0; j < n; j++) s += String.fromCharCode(Math.floor(Math.random() * 0x3000));
      resolveClientIp(s, Math.random() < 0.5 ? "127.0.0.1" : s, true);
      resolveClientIp([s, s], s, Math.random() < 0.5);
    }
  } catch {
    ipThrew = true;
  }
  check("hostile headers never throw", !ipThrew);

  // ---- a proxy on ANOTHER machine (TRUSTED_PROXIES)
  const proxies = ["192.168.1.10"];
  check("a LISTED proxy on another machine is believed; an unlisted machine on the same LAN is NOT",
    who("203.0.113.5", "192.168.1.10", true) === "REFUSED" && resolveClientIp("203.0.113.5", "192.168.1.10", true, proxies).ok &&
      !resolveClientIp("203.0.113.5", "192.168.1.11", true, proxies).ok && !resolveClientIp("203.0.113.5", "192.168.1.1", true, proxies).ok);
  check("...this machine stays trusted, the LAST entry still counts, and a missing header is still refused",
    resolveClientIp("203.0.113.5", "127.0.0.1", true, proxies).ok && JSON.stringify(resolveClientIp("6.6.6.6, 203.0.113.5", "192.168.1.10", true, proxies)) === '{"ok":true,"ip":"203.0.113.5"}' &&
      !resolveClientIp(undefined, "192.168.1.10", true, proxies).ok);
  check("every spelling of an IPv4-mapped address is ONE address (the visitor's and the proxy's)",
    ["::FFFF:10.0.0.5", "::ffff:10.0.0.5", "::ffff:a00:5", "::FFFF:A00:5"].every((v) => canonicalIp(v) === "10.0.0.5") &&
      who("::FFFF:203.0.113.5", "127.0.0.1", true) === "203.0.113.5" && resolveClientIp("203.0.113.5", "::ffff:a00:5", true, ["10.0.0.5"]).ok);
  const parsedProxies = (v: string | undefined): string => { const p = parseTrustedProxies(v); return p.ok ? p.list.join("|") : "ERROR"; };
  check("TRUSTED_PROXIES: unset or empty means none; exact addresses are read, spaces tolerated, duplicates removed",
    parsedProxies(undefined) === "" && parsedProxies("  ") === "" && parsedProxies(" 192.168.1.10 , 10.0.0.2 ,192.168.1.10") === "192.168.1.10|10.0.0.2");
  check("...a RANGE is refused (it would let any LAN device forge visitor addresses)", ["192.168.1.0/24", "10.0.0.0/8", "fd00::/8"].every((v) => parsedProxies(v) === "ERROR"));
  check("...so are names, junk, empty entries and unspecified addresses (a typo must stop the server, never trust the wrong thing)",
    ["apache-pc", "localhost", "192.168.1", "999.1.1.1", "192.168.1.10,", ",192.168.1.10", "192.168.1.10,,10.0.0.2", "0.0.0.0", "::", "*", "192.168.1.10 10.0.0.2"].every((v) => parsedProxies(v) === "ERROR"));

  const serverText = fs.readFileSync(path.join(__dirname, "..", "src", "server.ts"), "utf8");
  check("server.ts stops at startup on a malformed TRUSTED_PROXIES, and passes the list to BOTH places that resolve an address",
    serverText.includes("parseTrustedProxies(process.env.TRUSTED_PROXIES)") && serverText.includes("process.exit(1)") &&
      (serverText.match(/resolveClientIp\([^)]*TRUST_PROXY, TRUSTED_PROXIES\)/g) ?? []).length === 2);
  check("server.ts decides the client address only through resolveClientIp, and refuses when it cannot",
    serverText.includes("resolveClientIp(") && serverText.includes("if (!resolved.ok)") && !/\.split\(","\)\.pop\(\)/.test(serverText));
}

// -------------------------------------------------------------- BASE_PATH (site root or /abbs)
{
  const bp = (v: string | undefined): string => { const r = parseBasePath(v); return r.ok ? JSON.stringify(r.value) : "ERROR"; };
  check("BASE_PATH: unset keeps the original /abbs", bp(undefined) === '"/abbs"');
  check("...empty or a lone slash means the site root (the empty string, so routes become /health, /ws, /dl/...)", bp("") === '""' && bp("/") === '""' && bp("  ") === '""');
  check("...a trailing slash is dropped, nested paths are kept", bp("/abbs/") === '"/abbs"' && bp("/bbs/x") === '"/bbs/x"' && bp("/a.b_c~d-e") === '"/a.b_c~d-e"');
  check("...junk is refused (a typo must stop the server, never mount it somewhere odd)",
    ["abbs", "//", "/abbs//x", "/a b", "/..", "/a/../b", "/./a", "/abbs?x=1", "/abbs#", "http://x/abbs", "/ab\\cd"].every((v) => bp(v) === "ERROR"));
  const serverSrc = fs.readFileSync(path.join(__dirname, "..", "src", "server.ts"), "utf8");
  check("server.ts only redirects / into the base path when there IS one (no redirect loop at the site root)",
    /if \(BASE_PATH !== ""\) \{\s*app\.get\("\/"/.test(serverSrc));
}

// -------------------------------------------------------------- the screen font (Pet Me 128 2Y)
{
  const pub = path.join(__dirname, "..", "public");
  const ttfPath = path.join(pub, "fonts", "PetMe1282Y.ttf");
  const licPath = path.join(pub, "fonts", "FreeLicense.txt");
  const ttf = fs.existsSync(ttfPath) ? fs.readFileSync(ttfPath) : Buffer.alloc(0);
  const magic = ttf.length >= 4 ? ttf.readUInt32BE(0) : 0;
  check("the screen font file is present and is an unconverted TrueType font (the licence forbids modifying it)",
    ttf.length > 10_000 && (magic === 0x00010000 || magic === 0x74727565));
  const lic = fs.existsSync(licPath) ? fs.readFileSync(licPath, "utf8") : "";
  check("its licence (Kreative Software Relay Fonts Free Use License 1.2f) is served beside it, in full",
    lic.startsWith("KREATIVE SOFTWARE RELAY FONTS FREE USE LICENSE") && lic.includes("version 1.2f") &&
      lic.includes("may not modify, reverse-engineer, or create any derivative works") && lic.includes("credit is given to Kreative Korporation or Kreative Software"));
  const indexHtml = fs.readFileSync(path.join(pub, "index.html"), "utf8");
  check("index.html loads the font from this server only (a same-origin @font-face, no external URL)",
    indexHtml.includes("@font-face") && indexHtml.includes('url("fonts/PetMe1282Y.ttf")') && !/url\(\s*["']?(https?:)?\/\//i.test(indexHtml));
  const termJs = fs.readFileSync(path.join(pub, "terminal.js"), "utf8");
  check("terminal.js waits for the font before opening the terminal, and falls back to the plain font",
    termJs.includes("document.fonts.load") && termJs.includes("PLAIN_FONT") && termJs.includes("setTimeout"));
  check("the credits name Kreative Software, as the licence requires, and every line still fits 80 columns",
    getCreditsText().includes("Kreative Software") && CREDITS_LINES.every((l) => l.length <= 80));
}

// -------------------------------------------------------------- colour (retro look stage 2a)
{
  const ESC = String.fromCharCode(27);
  const slots = Object.values(COLOUR) as number[];
  check("the 16 colour slots are exactly the ANSI 30-37 and 90-97 codes, each once",
    slots.length === 16 && new Set(slots).size === 16 && slots.every((c) => (c >= 30 && c <= 37) || (c >= 90 && c <= 97)));
  check("every colour role used by the screens is one of those slots", Object.values(ROLE).every((c) => slots.includes(c as number)));

  const p = paint(COLOUR.lightRed, "Invalid handle or password.");
  check("paint() ends with a reset, and removing the colour codes gives back exactly the plain text",
    p.endsWith(ESC + "[0m") && endsReset(p) && stripSgr(p) === "Invalid handle or password.");
  check("paint() of nothing is nothing (no stray codes)", paint(COLOUR.white, "") === "");
  check("visibleWidth ignores colour codes", visibleWidth(paint(COLOUR.white, "abc")) === 3 && visibleWidth(rule()) === FRAME_WIDTH - 2);

  // Frames: three lines, every one exactly 80 columns, whatever the title.
  const framed = frame("MAIN MENU", "SYSOP", "Level 9").split("\r\n");
  const plainFrame = framed.map(stripSgr);
  check("frame(): three lines, each exactly 80 columns, with the title and the handle and level on the middle line",
    framed.length === 3 && framed.every((l) => visibleWidth(l) === FRAME_WIDTH) && plainFrame[0].startsWith("┏━") && plainFrame[0].endsWith("━┓") &&
      plainFrame[2].startsWith("┗━") && plainFrame[2].endsWith("━┛") && plainFrame[1].startsWith("┃ MAIN MENU ") && plainFrame[1].endsWith("SYSOP  Level 9 ┃"));
  check("frame(): every line ends with a reset", framed.every(endsReset));
  const odd = [frame(""), frame("X"), frame("A".repeat(300)), frame("A".repeat(300), "SYSOP", "Level 9"), frame("T", "H".repeat(50), "L".repeat(50)), frame("é ü ñ", "naïve", "Level 10")];
  check("frame(): empty, tiny and very long titles, handles and levels still give exactly 80-column lines",
    odd.every((f) => f.split("\r\n").length === 3 && f.split("\r\n").every((l) => visibleWidth(l) === FRAME_WIDTH)));
  const injected = frame(`Board${ESC}[2J${ESC}]0;x\u0007`, `ha${ESC}[31mck`, `Lv${ESC}[0m`);
  check("frame(): control characters in a title, handle or level are removed (a board name cannot inject escapes)",
    stripSgr(injected).split("").every((c) => c === "\r" || c === "\n" || c >= " ") && visibleWidth(injected.split("\r\n")[1]) === FRAME_WIDTH);

  // The login logo.
  const logo = logoScreen();
  const logoLines = logo.split("\r\n");
  check("the logo: every line fits 80 columns, ends with a reset, uses only block characters and spaces, and ends with a blank line",
    logoLines.every((l) => visibleWidth(l) <= FRAME_WIDTH && endsReset(l)) && logo.endsWith("\r\n\r\n") && logo.includes("A Commodore 128 bulletin board") &&
      blockWord("ALL AMERICAN").concat(blockWord("BBS 128")).every((r) => /^[█ ]*$/.test(r)));
  check("the logo: both words are five rows tall and the same indent is used on every row of a word (letters stay aligned)",
    blockWord("ALL AMERICAN").length === 5 && blockWord("BBS 128").length === 5 &&
      blockWord("ALL AMERICAN").every((r) => r.length <= 70) && blockWord("BBS 128").every((r) => r.length <= 40));

  // The whole login sequence: banner (centred), READY/DLOAD/RUN, THEN the logo, then (in session.ts) Handle:.
  const login = loginScreen();
  const loginPlain = stripSgr(login);
  const loginLines = loginPlain.split("\r\n");
  check("login screen order: the C128 banner, then READY / DLOAD / RUN, then the logo, ending with a blank line",
    loginPlain.indexOf("COMMODORE BASIC V7.0") >= 0 && loginPlain.indexOf("COMMODORE BASIC V7.0") < loginPlain.indexOf("READY") && loginPlain.indexOf("READY") < loginPlain.indexOf("DLOAD") &&
      loginPlain.indexOf("DLOAD") < loginPlain.indexOf("RUN") && loginPlain.indexOf("RUN") < loginPlain.indexOf("█") && loginPlain.indexOf("█") < loginPlain.indexOf("A Commodore 128 bulletin board") &&
      login.endsWith("\r\n\r\n"));
  check("login screen: the four banner lines are each centred in 80 columns (the same indent either side, within one)",
    BOOT_LINES.length === 4 && BOOT_LINES.every((t) => { const row = loginLines.find((l) => l.trim() === t) ?? ""; const left = row.length - row.trimStart().length; const right = FRAME_WIDTH - left - t.length; return row.length > 0 && Math.abs(left - right) <= 1; }));
  check("login screen: every line fits 80 columns and ends cleanly (colour reset)", login.split("\r\n").every((l) => visibleWidth(l) <= FRAME_WIDTH && endsReset(l)));

  // Rule 1: a member can never get a colour or cursor code through the display path.
  const hostile = `Hi ${ESC}[31mRED${ESC}[0m ${ESC}[2J${ESC}]0;title\u0007 there`;
  check("member and sysop text is stripped of every escape character before it is shown, so it cannot carry colour",
    !sanitizeForDisplay(hostile).includes(ESC) && !stripEscapeSequences(hostile).includes(ESC));

  // The main menu, painted exactly as session.ts paints it, reads the same without colour and fits 80 columns.
  check("session.ts frames every section heading through head() (no leftover '=== TITLE ===' headings) and shows the logo",
    !/\\r\\n=== |"=== /.test(fs.readFileSync(path.join(__dirname, "..", "src", "session.ts"), "utf8")) && fs.readFileSync(path.join(__dirname, "..", "src", "session.ts"), "utf8").includes("loginScreen()"));
  const menuLines = MAIN_MENU_COMMANDS.map((cmd) => `  ${paint(ROLE.key, cmd.key)}  ${cmd.label}${paint(ROLE.dim, "  [locked]")}`);
  check("every main-menu line, with the colour removed, is the old plain line and fits 80 columns",
    menuLines.every((l, i) => stripSgr(l) === `  ${MAIN_MENU_COMMANDS[i].key}  ${MAIN_MENU_COMMANDS[i].label}  [locked]` && visibleWidth(l) <= 80));

  // Colour is chosen only through screen.ts: no hand-written escape in the session code.
  const sessionSrc = fs.readFileSync(path.join(__dirname, "..", "src", "session.ts"), "utf8");
  check("session.ts never writes a raw escape code of its own (colour comes only from screen.ts)",
    !/\\u001[bB]|\\x1[bB]|\\033/.test(sessionSrc) && sessionSrc.includes('from "./screen"'));

  // The browser theme defines all 16 palette colours (C128 80-column / VDC RGBI values).
  const themeJs = fs.readFileSync(path.join(__dirname, "..", "public", "terminal.js"), "utf8");
  const vdc: Record<string, string> = {
    black: "#000000", red: "#AA0000", green: "#00AA00", yellow: "#AA5500", blue: "#0000AA", magenta: "#AA00AA", cyan: "#00AAAA", white: "#AAAAAA",
    brightBlack: "#555555", brightRed: "#FF5555", brightGreen: "#55FF55", brightYellow: "#FFFF55", brightBlue: "#5555FF", brightMagenta: "#FF55FF", brightCyan: "#55FFFF", brightWhite: "#FFFFFF",
  };
  check("terminal.js paints all 16 ANSI slots with the C128 80-column (VDC) colours, default text light cyan, block cursor",
    Object.entries(vdc).every(([k, v]) => new RegExp(`\\b${k}: "${v}"`, "i").test(themeJs)) && /foreground: "#55FFFF"/i.test(themeJs) && themeJs.includes('cursorStyle: "block"'));
}

// -------------------------------------------------------------- colour setting, games, gauges (retro look stage 2c)
{
  const ESC = String.fromCharCode(27);
  const root = path.join(__dirname, "..", "src");
  const sessionSrc = fs.readFileSync(path.join(root, "session.ts"), "utf8");
  const dbSrc = fs.readFileSync(path.join(root, "db.ts"), "utf8");

  // The setting and the one choke point that enforces it.
  check("db.ts: migration adds users.colour (default 1 = on) and setColour() exists; UserRecord has colour",
    dbSrc.includes('ADD COLUMN colour INTEGER NOT NULL DEFAULT 1') && dbSrc.includes("export function setColour") && /colour: number/.test(dbSrc));
  check("session.ts: send() strips colour for members who turned it off (the single choke point), and login reads the saved setting",
    /this\.colourOn \? text : stripSgr\(text\)/.test(sessionSrc) && sessionSrc.includes("this.colourOn = user.colour !== 0") && sessionSrc.includes("private colourOn = true"));
  check("session.ts: the account menu shows the colour toggle (C) and saves it with setColour",
    sessionSrc.includes("Colour: ${this.colourOn") && sessionSrc.includes("setColour(this.user!.id, this.colourOn)"));
  // What send() does to a coloured screen when colour is off: no escape left, text unchanged.
  const sample = frame("GAMES", "SYSOP", "Level 9") + "\r\n" + paint(ROLE.bad, "Pirates!") + " " + gauge(40, 100);
  check("with colour off, a coloured screen (frame, painted text, gauge) loses every escape and keeps its characters",
    !stripSgr(sample).includes(ESC) && stripSgr(sample).includes("Pirates!") && stripSgr(sample).includes("█"));

  // gauge(): always the right width, sensible at the edges, never throws.
  const w = (g: string) => Array.from(stripSgr(g)).length;
  const cases: Array<[number, number]> = [[0, 100], [1, 100], [50, 100], [99, 100], [100, 100], [150, 100], [-5, 100], [5, 0], [5, -3], [NaN, 100], [5, NaN], [Infinity, 100], [3, Infinity]];
  check("gauge(): exactly 10 cells for every value and maximum, including zero, negative, over-full, NaN and Infinity",
    cases.every(([v, m]) => w(gauge(v, m)) === 10) && w(gauge(5, 10, 24)) === 24 && w(gauge(5, 10, 0)) === 1 && w(gauge(5, 10, 9999)) === 60);
  const fullCells = (g: string) => Array.from(stripSgr(g)).filter((c) => c === "█").length;
  check("gauge(): empty at 0, full at the maximum, never full when below it, never empty when above 0",
    fullCells(gauge(0, 100)) === 0 && fullCells(gauge(100, 100)) === 10 && fullCells(gauge(150, 100)) === 10 &&
      fullCells(gauge(99, 100)) === 9 && fullCells(gauge(1, 100)) === 1 && fullCells(gauge(1, 1000)) === 1);
  check("gauge(): green above half, yellow from a quarter to half, red below a quarter; ends with a reset; shows only block characters",
    gauge(80, 100).includes(`[${ROLE.good}m`) && gauge(40, 100).includes(`[${ROLE.warn}m`) && gauge(10, 100).includes(`[${ROLE.bad}m`) &&
      endsReset(gauge(40, 100)) && /^[█░]{10}$/.test(stripSgr(gauge(40, 100))));

  // Every game: colour only through screen.ts helpers, never a hand-written escape.
  const gameFiles = fs.readdirSync(path.join(root, "games")).filter((f) => f.endsWith(".ts"));
  const rawEscape = /\\u001[bB]|\\x1[bB]|\\033|\\e\[/;
  check("no game file writes a raw escape code of its own", gameFiles.every((f) => !rawEscape.test(fs.readFileSync(path.join(root, "games", f), "utf8"))));

  // Quadrant Conflict: colour helpers wrap whole strings; no print builds a colour code in pieces.
  const qc = fs.readFileSync(path.join(root, "games", "quadrantConflict.ts"), "utf8");
  check("Quadrant Conflict uses the shared colour roles and gauges, and no paint() call is left unclosed in a print",
    qc.includes('from "../screen"') && qc.includes("gauge") && qc.includes("ROLE.heading") && !/io\.print\([^)]*paint\(/.test(qc));
  // The painted market price still lines up: padding is worked out from the plain price.
  const plainPrice = "pay 63/get 54";
  check("market rows keep their columns: padding is computed from the plain price text", qc.includes("14 - price.length") && plainPrice.length <= 14);
  // Batch 1 games: colour only through screen.ts, never inside a prompt built across calls.
  const batch1 = ["starTrek", "galacticSpace", "hammurabi", "lunar", "lem", "nukem", "boxing", "dragonslayer", "wrestling", "speedway", "football", "basketball", "hackerMaster", "presidentialCampaign",
    "betweenCards", "darts", "depthCharge", "doubleOrNothing", "estimate", "gunner", "howLong", "hurkle",
    "battleship", "bug", "dice", "findBoga", "flightPilot", "invalidNumber",
    "dayOfTheWeek", "dealersChoice", "journey", "joust", "literatureQuiz", "luckAChuck", "manEatingRabbit",
    "nicomachus", "paperRockScissors", "playCube", "quiz", "slotMachine", "war", "weatherman",
    "winANumber", "wordstar", "xPotion", "hangman"];
  check("colour batches 1 to 3 (the other 46 games, all but Quadrant Conflict which has its own check) takes colour only from screen.ts and never prints a colour in pieces",
    batch1.every((g) => {
      const src = fs.readFileSync(path.join(root, "games", g + ".ts"), "utf8");
      return src.includes('from "../screen"') && src.includes("paint(") && !/io\.print\([^)]*paint\(/.test(src) && !rawEscape.test(src);
    }));
  // A meter reads the same without colour: label, bar, numbers.
  const meterPlain = stripSgr(`Hull: ${gauge(60, 100)} 60/100`);
  check("a gauge line without colour is plain text: label, ten block cells, then the real numbers", /^Hull: [█░]{10} 60\/100$/.test(meterPlain));
}

// -------------------------------------------------------------- new-scan and last callers (1.1)
{
  const root = path.join(__dirname, "..", "src");
  const dbSrc = fs.readFileSync(path.join(root, "db.ts"), "utf8");
  const sessionSrc = fs.readFileSync(path.join(root, "session.ts"), "utf8");
  const fn = (name: string) => {
    const start = dbSrc.indexOf(`export function ${name}`);
    return start < 0 ? "" : dbSrc.slice(start, dbSrc.indexOf("\n}\n", start));
  };
  const posts = fn("countNewPostsByBoard");
  const files = fn("countNewFilesByCatalog");
  const callers = fn("listLastCallers");
  check("new-scan queries only count boards and catalogues the member's level may read, and never their own posts or files",
    /read_level <= \?/.test(posts) && /author_id != \?/.test(posts) && /read_level <= \?/.test(files) && /uploader_id != \?/.test(files));
  check("last callers: successful logins only, never selects the ip column, hides erased accounts and the caller's own entry",
    callers.includes("success = 1") && !/\bla\.ip\b|\bip\b/.test(callers.replace(/login_attempts/g, "")) && callers.includes("deleted") && callers.includes("u.id != ?"));
  check("session.ts: the previous last_login_at is kept for the scan before updateLastLogin() overwrites it, and a first-ever login shows no scan",
    sessionSrc.indexOf("this.scanSince = user.last_login_at") > 0 &&
      sessionSrc.indexOf("this.scanSince = user.last_login_at") < sessionSrc.indexOf("updateLastLogin(user.id);") &&
      /const since = this\.scanSince;\s*if \(!since\) return;/.test(sessionSrc));
  check("the main menu has K - Last callers (level 1), and the scan, the caller list and the board counts are all wired in",
    MAIN_MENU_COMMANDS.some((c) => c.key === "K" && c.minLevel === 1 && c.implemented) &&
      sessionSrc.includes("this.showNewScan();") && sessionSrc.includes('cmd.key === "K"') && sessionSrc.includes("(${n} new)"));
}

// -------------------------------------------------------------- full-screen editor (1.1)
{
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const ed = require("./editor") as typeof import("./editor");
  const ESCC = String.fromCharCode(27);
  const root = path.join(__dirname, "..", "src");
  const mk = (initial = "", maxLines = 100, maxChars = 8000) =>
    new ed.FullScreenEditor({ initial, title: "T", handle: "H", level: "Level 1", to: "X", subject: "S", maxLines, maxChars });
  const type = (e: InstanceType<typeof ed.FullScreenEditor>, s: string) => e.feed(s);
  const cmds = (s: string) => ed.parseEditorInput(s).map((k) => (k.kind === "cmd" ? k.cmd : k.ch)).join(",");

  check("editor keys: arrows, Home, End, PgUp, PgDn, Delete, Insert and F1 are recognised in both usual forms",
    cmds(`${ESCC}[A${ESCC}[B${ESCC}[C${ESCC}[D`) === "up,down,right,left" &&
      cmds(`${ESCC}[H${ESCC}[F${ESCC}[1~${ESCC}[4~${ESCC}OH${ESCC}OF`) === "home,end,home,end,home,end" &&
      cmds(`${ESCC}[5~${ESCC}[6~${ESCC}[3~${ESCC}[2~${ESCC}OP`) === "pgup,pgdn,del,toggle,help" &&
      cmds(`${ESCC}[1;5C${ESCC}[1;5D`) === "wright,wleft");
  check("editor keys: control keys map to the commands in the help screen; ^Z saves; CRLF is one Enter",
    cmds("\x1a") === "save" && cmds("\x19") === "delline" && cmds("\x02") === "centre" && cmds("\x0b") === "toggle" &&
      cmds("\r\n") === "enter" && cmds("a\r") === "a,enter" && cmds("\x7f") === "bs");
  check("editor keys: ^W, ^T, ^N, ^R, ^V (kept by the browser) and every unknown control key do nothing",
    cmds("\x17\x14\x0e\x12\x16\x00\x01\x1c").replace(/wleft/g, "") === "");
  check("editor input: escape codes, window titles and control characters can never become typed text",
    cmds(`a${ESCC}[2Jb${ESCC}]0;evil\u0007c${ESCC}[?25hd\u0000e${ESCC}xf`) === "a,b,c,d,e,f" && cmds("\u{1F600}x y‮z") === "x,y,z");
  {
    const e = mk();
    type(e, `hel${ESCC}[2J\u0007lo ${ESCC}]0;x\u0007wor\u0000ld`);
    check("editor text: typed and pasted input keeps only the printable characters", e.text() === "hello world");
  }
  {
    const e = mk();
    type(e, "one\rtwo\rthree");
    type(e, `${ESCC}[A${ESCC}[A`); // up twice, to line 1
    type(e, "\x19"); // delete line
    const t1 = e.text();
    type(e, `${ESCC}[B${ESCC}[H\x7f`); // down, home, backspace: joins with the line above
    check("editor text: Enter splits, ^Y deletes a line, Backspace at the start of a line joins it to the one above",
      t1 === "two\nthree" && e.text() === "twothree");
  }
  {
    const words = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const e = mk();
    type(e, words);
    const lines = e.text().split("\n");
    check("editor wrap: typing a long paragraph wraps at word breaks, every line fits 78 columns and no word is lost",
      lines.length > 1 && lines.every((l) => l.length <= ed.EDITOR_LINE_LEN) && lines.join(" ") === words);
    const longWord = mk();
    type(longWord, "x".repeat(200));
    check("editor wrap: one 200-character word is cut at 78 columns without losing anything",
      longWord.text().split("\n").every((l) => l.length <= 78) && longWord.text().replace(/\n/g, "") === "x".repeat(200));
  }
  {
    const e = mk("", 3, 8000);
    type(e, "a\rb\rc\rd\re");
    check("editor limits: no more lines than the limit (3) can be made", e.text().split("\n").length <= 3);
    const f = mk("", 100, 20);
    type(f, "abcdefghijklmnopqrstuvwxyz0123456789");
    check("editor limits: the character limit (20, counting a line break after each line) is never exceeded", f.text().length + 1 <= 20);
  }
  {
    const e = mk("line one\nline two\n\n\n");
    check("editor text: starting text is kept, trailing blank lines and spaces are removed on save", e.text() === "line one\nline two");
    const q = mk(`quoted ${ESCC}[31mred${ESCC}[0m text\u0007`);
    check("editor text: escape characters in the starting text (a quoted message) are removed", q.text() === "quoted [31mred[0m text");
  }
  {
    const e = mk("a");
    const r1 = e.feed("\x1b\x1b");
    const r2 = e.feed("n");
    const r3 = e.feed("\x1b");
    const r4 = e.feed("\x1b");
    const r5 = e.feed("y");
    const s = mk("a").feed("\x1a");
    check("editor outcomes: ESC ESC asks first, N goes back to editing, Y aborts, ^Z saves",
      r1.outcome === undefined && r1.out.includes("Abort") && r2.outcome === undefined && r3.outcome === undefined && r4.outcome === undefined && r5.outcome === "abort" && s.outcome === "save");
  }
  {
    // Everything the editor writes: only cursor positioning, clear screen, clear to end of line and colour.
    const e = mk("hello");
    const outs = [e.start(), e.feed("x").out, e.feed(`${ESCC}[A\r\r\r`).out, e.feed("\x0f").out, e.feed("k").out, e.feed("\x0c").out, e.finish(), e.refuse(0, "Line 1 is not allowed")].join("");
    const allowed = new RegExp(`${ESCC}\\[(\\d+;\\d+H|2J|K|[0-9;]*m)`, "g");
    check("editor output: the only escape codes written are cursor positioning, clear screen, clear to end of line and colour",
      !outs.replace(allowed, "").includes(ESCC));
  }
  {
    const e = mk();
    for (let i = 0; i < 60; i++) type(e, `line ${i}\r`);
    type(e, `${ESCC}[5~${ESCC}[5~${ESCC}[5~${ESCC}[5~`);
    const c1 = e.cursor();
    type(e, `${ESCC}[6~${ESCC}[6~${ESCC}[6~${ESCC}[6~${ESCC}[6~`);
    const c2 = e.cursor();
    check("editor cursor: paging and long messages keep the cursor inside the text",
      c1.row >= 0 && c1.row < c1.lines && c2.row === c2.lines - 1 && c2.col >= 0);
  }
  {
    const edSrc = fs.readFileSync(path.join(root, "editor.ts"), "utf8");
    const sessionSrc = fs.readFileSync(path.join(root, "session.ts"), "utf8");
    const dbSrc = fs.readFileSync(path.join(root, "db.ts"), "utf8");
    check("editor.ts writes no raw colour code of its own (colour comes only from screen.ts)", !/\\u001[bB]|\\x1[bB]|\\033|\[3\d?m/.test(edSrc) && edSrc.includes('from "./screen"'));
    check("session.ts: the editor gets the raw chunk before stripEscapeSequences, and is used for board posts, private messages and feedback",
      sessionSrc.indexOf('this.mode === "editor"') > 0 && sessionSrc.indexOf('this.mode === "editor"') < sessionSrc.indexOf("stripEscapeSequences(raw)") &&
        sessionSrc.includes('this.startEditor("post"') && sessionSrc.includes('this.startEditor("mail"') && sessionSrc.includes('this.startEditor("feedback"'));
    check("session.ts: a message from the editor gets the same word check, rate limit and credit as the line editor (shared complete* functions)",
      sessionSrc.includes("this.completeBoardPost(body)") && sessionSrc.includes("this.completeMail(body)") && sessionSrc.includes("this.completeFeedback(body)") &&
        sessionSrc.includes("containsBadWord(l)") && sessionSrc.includes("this.completeBoardPost(this.postBodyLines.join"));
    check("db.ts: migration 6 adds users.editor (default 0 = line editor) and setEditor() exists; the account menu offers E",
      dbSrc.includes("ADD COLUMN editor INTEGER NOT NULL DEFAULT 0") && dbSrc.includes("export function setEditor") && sessionSrc.includes("setEditor(this.user!.id, on)") && sessionSrc.includes("E  Editor:"));
  }
}

// -------------------------------------------------------------- message threading (1.1)
{
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const th = require("./threads") as typeof import("./threads");
  const root = path.join(__dirname, "..", "src");
  const P = (id: number, thread_id: number) => ({ id, thread_id });
  const flat = (posts: Array<{ id: number; thread_id: number }>) => th.orderThreads(posts).map((o) => `${o.post.id}:${o.depth}`).join(" ");

  check("threads: posts that are all their own topic stay in the order they were made (existing boards look unchanged)",
    flat([P(1, 1), P(2, 2), P(3, 3)]) === "1:0 2:0 3:0");
  check("threads: a reply sits under its topic, indented one level, and the topic with the newest activity moves to the end",
    flat([P(1, 1), P(2, 2), P(3, 1), P(4, 4)]) === "2:0 1:0 3:1 4:0" &&
      flat([P(1, 1), P(2, 2), P(3, 1), P(4, 4), P(5, 2)]) === "1:0 3:1 4:0 2:0 5:1");
  check("threads: a reply to a reply stays at the single reply level, in the order made",
    flat([P(1, 1), P(2, 1), P(3, 1)]) === "1:0 2:1 3:1");
  check("threads: a topic whose first post was erased still groups its replies; the order of the input does not matter",
    flat([P(7, 3), P(9, 3), P(5, 5)]) === "5:0 7:1 9:1" && flat([P(3, 1), P(1, 1), P(2, 2)]) === "2:0 1:0 3:1");
  check("threads: an empty board gives an empty list, and every post appears exactly once",
    th.orderThreads([]).length === 0 && th.orderThreads([P(1, 1), P(2, 1), P(3, 3), P(4, 3), P(5, 1)]).length === 5);
  check("reply subject: 'Re: ' plus the original, never 'Re: Re:', cut to the limit",
    th.replySubject("Hello", 80) === "Re: Hello" && th.replySubject("Re: Hello", 80) === "Re: Hello" && th.replySubject("RE:  re: Hello", 80) === "Re: Hello" &&
      th.replySubject("x".repeat(200), 80).length === 80 && th.replySubject("", 80) === "Re: ");
  {
    const q = th.quoteText("SYSOP", "2026-11-20", "Welcome.\nPlease read the rules.\n\n> earlier words\n", 78);
    check("quoting: a header, every line starting '> ', a blank line kept as '>', already-quoted text nested, and a blank line to type under",
      q[0] === "On 2026-11-20, SYSOP wrote:" && q[1] === "> Welcome." && q[2] === "> Please read the rules." && q[3] === ">" && q[4] === "> > earlier words" &&
        q[5] === "" && q.length === 6);
    const long = th.quoteText("A", "2026-01-01", Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n"), 78);
    check("quoting: at most 20 quoted lines, then '> [...]'", long.length === 1 + th.QUOTE_MAX_LINES + 1 + 1 && long[long.length - 2] === "> [...]");
    const wide = th.quoteText("A", "2026-01-01", "word ".repeat(60) + "\n> " + "nested ".repeat(30), 78);
    check("quoting: long lines are wrapped so every quoted line fits 78 columns, nesting kept on the pieces, nothing lost",
      wide.every((l) => l.length <= 78) && wide.filter((l) => l.startsWith("> > ")).length > 1 &&
        wide.join(" ").replace(/>/g, "").split(/\s+/).filter((w) => w === "word").length === 60);
    const hostile = th.quoteText("ev\u001b[31mil", "2026\u0007", "hi \u001b[2Jthere\u0000\ttab", 78);
    check("quoting: control characters in the handle, date or text are removed", hostile.every((l) => !/[\u0000-\u001f\u007f-\u009f]/.test(l)) && hostile[1] === "> hi [2Jthere tab");
    check("quoting: an empty original gives just the header and a blank line", th.quoteText("A", "2026-01-01", "\n\n", 78).length === 2);
  }
  {
    const dbSrc = fs.readFileSync(path.join(root, "db.ts"), "utf8");
    const sessionSrc = fs.readFileSync(path.join(root, "session.ts"), "utf8");
    check("session.ts: R asks 'Quote the original message?' (default no); a quoted line with a refused word is replaced; both editors get the quote",
      sessionSrc.includes("Quote the original message? (Y/N) [N]") && sessionSrc.includes('containsBadWord(l) ? "> [removed]" : l') &&
        sessionSrc.includes('quoted.join("\\n")') && sessionSrc.includes("this.postBodyLines = quoted"));
    check("db.ts: migration 7 adds posts.parent_id and posts.thread_id and gives every existing post its own thread",
      dbSrc.includes("ALTER TABLE posts ADD COLUMN parent_id INTEGER") && dbSrc.includes("ALTER TABLE posts ADD COLUMN thread_id INTEGER") &&
        dbSrc.includes("UPDATE posts SET thread_id = id WHERE thread_id IS NULL"));
    check("db.ts: createPost() puts a reply in its parent's thread only when the parent is on the same board, in one transaction",
      dbSrc.includes("parent.board_id === boardId") && dbSrc.includes("db.transaction") && dbSrc.includes("valid ? valid.thread_id : null"));
    check("session.ts: the board list is ordered by thread and indents replies; reading offers R / N / Q",
      sessionSrc.includes("orderThreads(listPostsForBoard") && sessionSrc.includes("this.postDepth.get(p.id)") && sessionSrc.includes('this.mode = "board_read"') &&
        sessionSrc.includes("private submitBoardRead"));
    check("session.ts: a reply has a locked Re: subject, the same level, rate and word rules as a post, and a new topic never inherits a parent",
      sessionSrc.includes("replySubject(sanitizeSingleLine(post.subject)") && sessionSrc.includes("post.post_level".replace("post.", "board.")) &&
        sessionSrc.includes("this.pendingParentId = null; // a new topic, not a reply") && sessionSrc.includes("this.pendingSubject, body, this.pendingParentId"));
  }
}

// -------------------------------------------------------------- Emberhold: data tables, rules, pacing
{
  const ed = require("./ember/data") as typeof import("./ember/data");
  const er = require("./ember/rules") as typeof import("./ember/rules");
  const es = require("./ember/sim") as typeof import("./ember/sim");
  const DAY = 24 * 3600 * 1000;
  const mk = (calling: "blade" | "shadow" | "sage" = "blade") => er.newHero(calling, "2026-01-01");

  check("emberhold: the tables line up (12 monster tiers of 4, 12 masters, 13 weapons and armours, 12 thresholds, rising)",
    ed.MONSTERS.length === 12 && ed.MONSTERS.every((m) => m.length === 4) && ed.MASTERS.length === 12 && ed.WEAPONS.length === 13 &&
      ed.ARMOURS.length === 13 && er.WEAPON_ATK.length === 13 && er.ARMOUR_DEF.length === 13 && ed.XP_TO_CHALLENGE.length === 12 &&
      ed.XP_TO_CHALLENGE.every((x, i) => i === 0 || x > ed.XP_TO_CHALLENGE[i - 1]) &&
      er.WEAPON_PRICE.every((p, i) => i === 0 || p > er.WEAPON_PRICE[i - 1]) && er.ARMOUR_PRICE.every((p, i) => i === 0 || p > er.ARMOUR_PRICE[i - 1]));
  {
    const text = [...ed.MONSTERS.flat(), ...ed.MASTERS, ...ed.WEAPONS, ...ed.ARMOURS, ...Object.values(ed.CALLINGS).flatMap((c) => [c.name, c.move, c.text])];
    check("emberhold: every built-in name is plain printable ASCII with no escape or control characters", text.every((t) => /^[\x20-\x7e]+$/.test(t)));
  }
  check("emberhold: a seeded generator repeats exactly and stays in [0,1)", (() => {
    const a = er.seededRng(7), b = er.seededRng(7);
    for (let i = 0; i < 200; i++) { const x = a(); if (x !== b() || x < 0 || x >= 1) return false; }
    return er.seededRng(7)() !== er.seededRng(8)();
  })());
  check("emberhold: a new hero is level 1, full hit points, 50 gold, with the daily allowances", (() => {
    const h = mk();
    return h.level === 1 && h.hp === er.heroMaxHp(1) && h.gold === 50 && h.bank === 0 && h.fightsLeft === 30 && h.pvpLeft === 3 && h.deadUntil === null;
  })());
  check("emberhold: a fight with the same seed plays out identically, and always ends", (() => {
    const run = () => {
      const h = mk(), r = er.seededRng(99), f = er.startFight(h, er.pickMonster(1, r));
      const log: string[] = [];
      for (let i = 0; i < 200 && !f.over; i++) log.push(...er.playRound(h, f, "attack", r).lines);
      return { over: f.over, log: log.join("|") };
    };
    const a = run(), b = run();
    return a.over !== null && a.log === b.log;
  })());
  check("emberhold: nothing is dealt after a fight is over, and a hero's hit points never go below zero", (() => {
    const h = mk(), r = er.seededRng(5), f = er.startFight(h, er.masterFor(8));
    while (!f.over) er.playRound(h, f, "attack", r);
    return f.heroHp >= 0 && f.foeHp >= 0 && er.playRound(h, f, "attack", r).lines.length === 0;
  })());
  check("emberhold: the callings do what they say (Blade doubles the next hit, Shadow dodges one blow, Sage heals a third, once)", (() => {
    const r = () => er.seededRng(3);
    const blade = mk("blade"), fb = er.startFight(blade, er.pickMonster(1, r()));
    er.playRound(blade, fb, "special", r());
    const shadow = mk("shadow"), fs2 = er.startFight(shadow, er.pickMonster(1, r()));
    const before = fs2.heroHp;
    er.playRound(shadow, fs2, "special", r());
    const dodged = fs2.heroHp === before && !fs2.dodging;
    const sage = mk("sage"); sage.hp = 20;
    const fg = er.startFight(sage, er.pickMonster(1, r()));
    const lines = er.playRound(sage, fg, "special", r()).lines.join(" ");
    const second = er.playRound(sage, fg, "special", r()).lines.join(" ");
    return fb.specialUsed && fb.foeHp < fb.foe.hp && dodged &&
      /wounds close/.test(lines) && !/wounds close/.test(second);
  })());
  check("emberhold: death costs the carried gold and a tenth of the experience, keeps the bank, and lasts three hours", (() => {
    const h = mk(); h.gold = 500; h.bank = 700; h.xp = 1000;
    const now = 5 * DAY;
    er.applyDeath(h, now);
    return h.gold === 0 && h.bank === 700 && h.xp === 900 && h.hp === 0 && er.isDead(h, now + 3 * 3600 * 1000 - 1) && !er.isDead(h, now + 3 * 3600 * 1000);
  })());
  check("emberhold: reviving happens only when the three hours are up and gives half the hit points", (() => {
    const h = mk(); h.level = 5;
    er.applyDeath(h, 0);
    const early = er.reviveIfDue(h, 3 * 3600 * 1000 - 1);
    const late = er.reviveIfDue(h, 3 * 3600 * 1000);
    return !early && late && h.deadUntil === null && h.hp === Math.round(er.heroMaxHp(5) / 2);
  })());
  check("emberhold: the daily reset renews fights and player fights once a day, heals the living, and does not heal the dead", (() => {
    const h = mk(); h.fightsLeft = 0; h.pvpLeft = 0; h.hp = 3;
    const first = er.dailyReset(h, "2026-01-02");
    const again = er.dailyReset(h, "2026-01-02");
    const d = mk(); d.hp = 0; d.deadUntil = 10 * DAY; d.fightsLeft = 0;
    er.dailyReset(d, "2026-01-02");
    return first && !again && h.fightsLeft === 30 && h.pvpLeft === 3 && h.hp === er.heroMaxHp(1) && d.fightsLeft === 30 && d.hp === 0;
  })());
  check("emberhold: the master can be challenged only with enough experience; a level up heals and never passes level 12", (() => {
    const h = mk();
    const no = er.canChallenge(h);
    h.xp = ed.XP_TO_CHALLENGE[0];
    const yes = er.canChallenge(h);
    h.hp = 1; er.levelUp(h);
    const g = mk(); g.level = 12; er.levelUp(g);
    return !no && yes && h.level === 2 && h.hp === er.heroMaxHp(2) && g.level === 12;
  })());
  check("emberhold: slaying the Wyrm resets the hero but keeps the bank, adds a slay and a lasting bonus (capped at ten)", (() => {
    const h = mk(); h.level = 12; h.weapon = 12; h.armour = 12; h.gold = 900; h.bank = 4000; h.xp = 70000;
    const atk0 = er.heroAttack({ ...h, level: 1, weapon: 0, armour: 0 });
    er.slayReset(h);
    const ok = h.level === 1 && h.xp === 0 && h.weapon === 0 && h.armour === 0 && h.gold === 0 && h.bank === 4000 && h.slays === 1 &&
      er.heroAttack(h) === atk0 + 2 && er.heroMaxHp(1, 1) === er.heroMaxHp(1) + 10;
    const c = mk(); c.slays = 10; er.slayReset(c);
    return ok && c.slays === 11 && er.heroMaxHp(1, 11) === er.heroMaxHp(1, 10) && er.heroAttack(c) === er.heroAttack({ ...c, slays: 10 });
  })());
  check("emberhold: the healer's price rises with level and never goes negative", er.healCost(1, 10) < er.healCost(12, 10) && er.healCost(5, 0) === 0 && er.healCost(5, -4) === 0);
  {
    const now = 100 * DAY, ctx = (o: Partial<{ defenderOnline: boolean; attacksOnDefenderToday: number }> = {}) => ({ defenderOnline: false, attacksOnDefenderToday: 0, now, ...o });
    const a = mk(); a.level = 5;
    const d = mk(); d.level = 5;
    check("emberhold: a player fight is allowed on an equal, sleeping, living hero", er.pvpRefusal(a, d, ctx()) === null);
    check("emberhold: a player fight is refused for an awake defender, a new defender, a distant level, a downed defender, or a tired attacker", (() => {
      const low = mk(); low.level = 2;
      const far = mk(); far.level = 8;
      const down = mk(); down.level = 5; down.deadUntil = now + 1000;
      const noPvp = mk(); noPvp.level = 5; noPvp.pvpLeft = 0;
      const hurt = mk(); hurt.level = 5; hurt.hp = 1;
      const dead = mk(); dead.level = 5; dead.deadUntil = now + 1000;
      return er.pvpRefusal(a, d, ctx({ defenderOnline: true })) !== null && er.pvpRefusal(mk(), low, ctx()) !== null && er.pvpRefusal(a, far, ctx()) !== null &&
        er.pvpRefusal(a, down, ctx()) !== null && er.pvpRefusal(noPvp, d, ctx()) !== null && er.pvpRefusal(hurt, d, ctx()) !== null && er.pvpRefusal(dead, d, ctx()) !== null &&
        er.pvpRefusal(a, d, ctx({ attacksOnDefenderToday: 3 })) !== null && er.pvpRefusal(a, d, ctx({ attacksOnDefenderToday: 2 })) === null;
    })());
    check("emberhold: a player fight uses one of the attacker's three, and the winner is paid as designed (xp, a quarter of the loser's carried gold)", (() => {
      const att = mk(); att.level = 5; att.weapon = 8; att.armour = 8; att.hp = er.heroMaxHp(5);
      const def = mk(); def.level = 5; def.gold = 400; def.hp = er.heroMaxHp(5);
      const r = er.resolvePvp(att, def, er.seededRng(1), now);
      return att.pvpLeft === 2 && r.winner === "attacker" && r.gold === 100 && att.gold === 150 + 0 && def.gold === 300 && r.xp > 0 && att.hp >= 1 && def.hp >= 1;
    })());
    check("emberhold: an attacker who loses dies, loses the carried gold (half to the defender) and the defender keeps their own", (() => {
      const att = mk(); att.level = 5; att.gold = 200; att.hp = er.heroMaxHp(5);
      const def = mk(); def.level = 5; def.weapon = 8; def.armour = 8; def.gold = 50; def.hp = er.heroMaxHp(5);
      const r = er.resolvePvp(att, def, er.seededRng(1), now);
      return r.winner === "defender" && er.isDead(att, now) && att.gold === 0 && def.gold === 150 && r.gold === 100;
    })());
    check("emberhold: a player fight never ends in zero or negative hit points for a survivor, and never creates gold", (() => {
      for (let s = 1; s <= 200; s++) {
        const att = mk("shadow"), def = mk("sage"); att.level = def.level = 4 + (s % 3);
        att.gold = s * 7; def.gold = s * 13; att.hp = er.heroMaxHp(att.level); def.hp = er.heroMaxHp(def.level);
        const total = att.gold + def.gold;
        er.resolvePvp(att, def, er.seededRng(s), now);
        if (att.gold + def.gold > total || def.hp < 1 || (!er.isDead(att, now) && att.hp < 1) || att.gold < 0 || def.gold < 0) return false;
      }
      return true;
    })());
  }
  {
    const days: Record<string, number[]> = {};
    for (const c of ["blade", "shadow", "sage"] as const) {
      const res: number[] = [];
      for (let s = 1; s <= 25; s++) res.push(es.simulateRun(c, er.seededRng(s)).days);
      days[c] = res.sort((x, y) => x - y);
    }
    check("emberhold: pacing - a steady player of any calling slays the Wyrm in about three weeks (median 15 to 26 days, nobody under 10 or stuck over 60)",
      Object.values(days).every((d) => d[12] >= 15 && d[12] <= 26 && d[0] >= 10 && d[24] <= 60), JSON.stringify(Object.fromEntries(Object.entries(days).map(([k, d]) => [k, [d[0], d[12], d[24]]]))));
  }
}

// -------------------------------------------------------------- Emberhold: events, store, erasure
{
  const Database = require("better-sqlite3") as typeof import("better-sqlite3");
  const ee = require("./ember/events") as typeof import("./ember/events");
  const er = require("./ember/rules") as typeof import("./ember/rules");
  const est = require("./ember/store") as typeof import("./ember/store");
  const dr = require("./dataRetention") as typeof import("./dataRetention");
  const DAY = 24 * 3600 * 1000;
  const T0 = Date.UTC(2026, 0, 10, 12, 0, 0);

  check("emberhold events: every built-in event is well formed (safe id, plain ASCII text, only gold/hp/xp, sane level range)",
    ee.BUILT_IN_EVENTS.every((e) => /^[A-Za-z0-9._-]{1,40}$/.test(e.id) && /^[\x20-\x7e]{1,160}$/.test(e.text) && e.minLevel >= 1 && e.maxLevel <= 12 && e.minLevel <= e.maxLevel &&
      e.effects.length >= 1 && e.effects.every((f) => ["gold", "hp", "xp"].includes(f.kind))) &&
      new Set(ee.BUILT_IN_EVENTS.map((e) => e.id)).size === ee.BUILT_IN_EVENTS.length);
  check("emberhold events: an effect is clamped to its cap at every level, experience is never taken away, junk numbers count as zero", (() => {
    for (let l = 1; l <= 12; l++) {
      for (const k of ["gold", "hp", "xp"] as const) {
        const big = ee.effectAmount({ kind: k, base: 1e9, perLevel: 1e9 }, l), small = ee.effectAmount({ kind: k, base: -1e9, perLevel: -1e9 }, l);
        if (big !== ee.effectCap(k, l) || small < -ee.effectCap(k, l) || (k === "xp" && small !== 0)) return false;
      }
    }
    return ee.effectAmount({ kind: "gold", base: NaN, perLevel: 1 }, 3) === 0 && ee.effectAmount({ kind: "gold", base: 1.9, perLevel: 0 }, 3) === 1;
  })());
  check("emberhold events: an event never kills (hit points stop at 1), never makes gold negative, and respects the calling and the once-a-day rule", (() => {
    const h = er.newHero("blade", "d"); h.hp = 2; h.gold = 1;
    ee.applyEvent(h, { id: "x", text: "t", minLevel: 1, maxLevel: 12, oncePerDay: false, effects: [{ kind: "hp", base: -999, perLevel: 0 }, { kind: "gold", base: -999, perLevel: 0 }] });
    const sageOnly = { id: "s", text: "t", minLevel: 1, maxLevel: 12, oncePerDay: true, calling: "sage" as const, effects: [{ kind: "xp" as const, base: 1, perLevel: 0 }] };
    return h.hp === 1 && h.gold === 0 && ee.pickEvent([sageOnly], h, new Set(), er.seededRng(1)) === null &&
      ee.pickEvent([sageOnly], { level: 1, calling: "sage" }, new Set(), er.seededRng(1)) === sageOnly && ee.pickEvent([sageOnly], { level: 1, calling: "sage" }, new Set(["s"]), er.seededRng(1)) === null;
  })());

  const db = new Database(":memory:");
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, handle TEXT NOT NULL, security_level INTEGER NOT NULL DEFAULT 1, password_hash TEXT, real_name TEXT, email TEXT, registered_ip TEXT, credits INTEGER DEFAULT 0, last_login_at TEXT);" +
    "CREATE TABLE login_attempts (handle_attempted TEXT); CREATE TABLE private_messages (from_user_id INTEGER, to_user_id INTEGER, created_at TEXT); CREATE TABLE posts (author_id INTEGER);" +
    "INSERT INTO users (id, handle) VALUES (1, 'Alice'), (2, 'Bob');");
  const s = est.createStore(db);
  check("emberhold store: no hero until one is made; one hero per member; a bad calling is refused",
    s.getHero(1, T0) === null && !s.createHero(1, "wizard" as never, T0).ok && s.createHero(1, "blade", T0).ok && !s.createHero(1, "sage", T0).ok && s.getHero(1, T0)?.calling === "blade");
  check("emberhold store: banking moves gold both ways, refuses too much, zero, fractions and negatives", (() => {
    const before = s.getHero(1, T0) as import("./ember/rules").Hero;
    const a = s.bank(1, "deposit", 20, T0), b = s.bank(1, "deposit", 1000, T0), c = s.bank(1, "withdraw", 5, T0);
    const bad = [0, -3, 1.5, NaN].map((n) => s.bank(1, "deposit", n, T0).ok);
    const h = s.getHero(1, T0) as import("./ember/rules").Hero;
    return a.ok && !b.ok && c.ok && !bad.some(Boolean) && h.gold === before.gold - 15 && h.bank === 15 && !s.bank(1, "withdraw", 16, T0).ok;
  })());
  check("emberhold store: buying takes carried gold only, gives the trade-in, refuses what is not affordable or not better", (() => {
    const poor = s.buy(1, "weapon", 5, T0);
    const knife = s.buy(1, "weapon", 1, T0); // 55 gold, hero has 35
    s.bank(1, "withdraw", 15, T0);
    const h0 = s.getHero(1, T0) as import("./ember/rules").Hero; // 50 gold
    const ok = s.buy(1, "weapon", 1, T0);
    const again = s.buy(1, "weapon", 1, T0);
    const junk = [0, 13, 1.5].map((t) => s.buy(1, "armour", t, T0).ok);
    const h1 = s.getHero(1, T0) as import("./ember/rules").Hero;
    return !poor.ok && !knife.ok && h0.gold === 50 && !ok.ok && h1.weapon === 0 && !again.ok && !junk.some(Boolean) && (() => {
      db.prepare("UPDATE ember_heroes SET gold = 500 WHERE user_id = 1").run();
      const a = s.buy(1, "weapon", 1, T0), b = s.buy(1, "weapon", 2, T0);
      const h2 = s.getHero(1, T0) as import("./ember/rules").Hero;
      return a.ok && a.paid === er.WEAPON_PRICE[1] && b.ok && b.paid === er.WEAPON_PRICE[2] - Math.floor(er.WEAPON_PRICE[1] / 2) && h2.weapon === 2 && h2.gold === 500 - a.paid - b.paid && !s.buy(1, "weapon", 1, T0).ok;
    })();
  })());
  check("emberhold store: healing charges the right price, heals only what is missing, is limited by gold, and is refused for the dead", (() => {
    s.createHero(2, "sage", T0);
    const hurt = () => { db.prepare("UPDATE ember_heroes SET hp = 10 WHERE user_id = 2").run(); };
    hurt();
    const r = s.heal(2, 1000, T0) as { ok: true; healed: number; paid: number };
    const h = s.getHero(2, T0) as import("./ember/rules").Hero;
    const well = s.heal(2, 5, T0);
    db.prepare("UPDATE ember_heroes SET hp = 10, gold = 0 WHERE user_id = 2").run();
    const broke = s.heal(2, 5, T0);
    db.prepare("UPDATE ember_heroes SET hp = 0, gold = 100, dead_until = ? WHERE user_id = 2").run(T0 + 3600000);
    const dead = s.heal(2, 5, T0);
    return r.ok && r.healed === er.heroMaxHp(1) - 10 - 0 && h.hp === er.heroMaxHp(1) && r.paid === er.healCost(1, r.healed) && !well.ok && !broke.ok && !dead.ok;
  })());
  check("emberhold store: a woodland trip costs one fight, the fight is saved, and a second trip is refused while it is open", (() => {
    db.prepare("UPDATE ember_heroes SET hp = 52, gold = 10, dead_until = NULL, fights_left = 30 WHERE user_id = 2").run();
    db.prepare("UPDATE ember_heroes SET fight = NULL WHERE user_id = 2").run();
    const t = s.thornwood(2, () => 0.5, T0);
    const left = (s.getHero(2, T0) as import("./ember/rules").Hero).fightsLeft;
    const f = s.currentFight(2);
    const blocked = s.thornwood(2, () => 0.5, T0);
    const again = s.currentFight(2);
    return t.ok && t.kind === "fight" && left === 29 && f !== null && !blocked.ok && again !== null && again.foeHp === f.foeHp;
  })());
  check("emberhold store: fighting to the end ends the saved fight; a win pays, a loss kills (gold gone, news line, three hours)", (() => {
    let sawWin = false, sawDeath = false;
    for (let seed = 1; seed <= 40 && !(sawWin && sawDeath); seed++) {
      const rng = er.seededRng(seed);
      db.prepare("UPDATE ember_heroes SET hp = ?, gold = 77, xp = 0, dead_until = NULL, fights_left = 30, fight = NULL WHERE user_id = 2").run(seed % 2 ? 52 : 6);
      const t = s.thornwood(2, () => 0.9, T0);
      if (!t.ok) return false;
      let last: ReturnType<typeof s.fightRound> | null = null;
      for (let i = 0; i < 100; i++) { last = s.fightRound(2, "attack", rng, T0); if (!last.ok || last.over) break; }
      if (!last || !last.ok || !last.over || s.currentFight(2) !== null) return false;
      const h = s.getHero(2, T0) as import("./ember/rules").Hero;
      if (last.over === "won" && last.xp > 0) { sawWin = true; if (h.xp !== last.xp || h.gold !== 77 + last.gold) return false; }
      if (last.over === "lost") {
        sawDeath = true;
        if (h.gold !== 0 || h.deadUntil !== T0 + 3 * 3600000 || h.hp !== 0 || !s.recentNews(5, T0).some((n) => n.text === "Bob was slain by a " + last!.fight.foe.name + " in the Thornwood.")) return false;
      }
    }
    return sawWin && sawDeath;
  })());
  check("emberhold: healing even one point always costs at least a coin", er.healCost(1, 1) >= 1 && er.healCost(12, 1) >= 1);
  check("emberhold store: the dead cannot hunt; they are revived after three hours with half their hit points, and a new UTC day renews the fights", (() => {
    db.prepare("UPDATE ember_heroes SET hp = 0, dead_until = ?, fight = NULL, fights_left = 0 WHERE user_id = 2").run(T0 + 3 * 3600000);
    const dead = s.thornwood(2, () => 0.9, T0 + 1000);
    const back = s.getHero(2, T0 + 3 * 3600000) as import("./ember/rules").Hero;
    const nextDay = s.getHero(2, T0 + DAY) as import("./ember/rules").Hero;
    return !dead.ok && back.deadUntil === null && back.hp === Math.round(er.heroMaxHp(1) / 2) && back.fightsLeft === 0 && nextDay.fightsLeft === 30 && nextDay.hp === er.heroMaxHp(1);
  })());
  check("emberhold store: a new day gives fights again; a corrupt saved fight is ignored, not trusted", (() => {
    db.prepare("UPDATE ember_heroes SET fights_left = 0, fight = NULL, dead_until = NULL WHERE user_id = 2").run();
    const none = s.thornwood(2, () => 0.9, T0 + 2 * DAY);
    for (const bad of ["nonsense", '{"foe":{"name":"x"}}', '{"foe":{"name":"x","tier":1,"hp":1,"atk":1,"def":1,"xp":1,"gold":1},"foeHp":-5,"heroHp":1,"round":0}']) {
      db.prepare("UPDATE ember_heroes SET fight = ? WHERE user_id = 2").run(bad);
      if (s.currentFight(2) !== null) return false;
    }
    return none.ok;
  })());
  check("emberhold store: news keeps only plain text, is capped, newest first, and is dropped after 14 days", (() => {
    s.addNews("A hero \u001b[31mfell\u0007", T0);
    s.addNews("x".repeat(500), T0 + 1);
    s.addNews("old", T0 - 20 * DAY);
    const n = s.recentNews(10, T0 + 2);
    return n.every((r) => /^[\x20-\x7e]+$/.test(r.text) && r.text.length <= 120) && n.some((r) => r.text === "A hero [31mfell") && !n.some((r) => r.text === "old") && n[0].text.startsWith("xxx");
  })());
  check("emberhold masters: a challenge needs the experience, is refused for the dead and at level 12 without the Wyrm's experience, costs no woodland fight, and cannot be fled", (() => {
    const set = (sql: string) => db.prepare(`UPDATE ember_heroes SET ${sql} WHERE user_id = 1`).run();
    set("level = 1, xp = 179, hp = 40, fight = NULL, dead_until = NULL, fights_left = 30, gold = 77");
    const early = s.challenge(1, T0);
    set("xp = 180, dead_until = " + (T0 + 1000));
    const dead = s.challenge(1, T0);
    set("dead_until = NULL, level = 12, xp = 100");
    const top = s.challenge(1, T0);
    set("level = 1, xp = 180");
    const ok = s.challenge(1, T0);
    const fight = s.currentFight(1);
    const left = (s.getHero(1, T0) as import("./ember/rules").Hero).fightsLeft;
    const run = s.fightRound(1, "run", er.seededRng(1), T0);
    const still = s.currentFight(1) !== null;
    set("fight = NULL");
    return !early.ok && !dead.ok && !top.ok && ok.ok && ok.foe.name === "Warden Hale" && fight !== null && fight.master === true && left === 30 && !run.ok && still;
  })());
  check("emberhold masters: beating the master raises the level, heals fully, keeps experience and gold, and adds a news line", (() => {
    db.prepare("UPDATE ember_heroes SET level = 1, xp = 180, hp = 40, weapon = 12, armour = 12, gold = 77, fight = NULL, dead_until = NULL WHERE user_id = 1").run();
    if (!s.challenge(1, T0).ok) return false;
    const rng = er.seededRng(4);
    let last: ReturnType<typeof s.fightRound> | null = null;
    for (let i = 0; i < 100; i++) { last = s.fightRound(1, "attack", rng, T0); if (!last.ok || last.over) break; }
    const h = s.getHero(1, T0) as import("./ember/rules").Hero;
    return !!last && last.ok && last.over === "won" && last.leveledTo === 2 && last.xp === 0 && last.gold === 0 && h.level === 2 && h.xp === 180 && h.gold === 77 &&
      h.hp === er.heroMaxHp(2) && s.recentNews(10, T0 + 5).some((n) => n.text === "Alice defeated Warden Hale and reached level 2.");
  })());
  check("emberhold masters: losing to the master leaves the hero at 1 hit point - alive, with gold and experience intact, and free to try again", (() => {
    db.prepare("UPDATE ember_heroes SET level = 1, xp = 180, hp = 1, weapon = 0, armour = 0, gold = 77, fight = NULL, dead_until = NULL WHERE user_id = 1").run();
    if (!s.challenge(1, T0).ok) return false;
    const rng = er.seededRng(9);
    let last: ReturnType<typeof s.fightRound> | null = null;
    for (let i = 0; i < 100; i++) { last = s.fightRound(1, "attack", rng, T0); if (!last.ok || last.over) break; }
    const h = s.getHero(1, T0) as import("./ember/rules").Hero;
    return !!last && last.ok && last.over === "lost" && h.hp === 1 && h.deadUntil === null && h.gold === 77 && h.xp === 180 && h.level === 1 && s.currentFight(1) === null;
  })());
  {
    const mm = require("./ember/modules") as typeof import("./ember/modules");
    const os = require("os") as typeof import("os");
    const exampleText = fs.readFileSync(path.join(__dirname, "..", "examples", "ember-module-example.json"), "utf8");
    const example = JSON.parse(exampleText);
    const mutate = (f: (m: any) => void): string => { const m = JSON.parse(exampleText); f(m); return JSON.stringify(m); };
    const parsed = mm.parseModule(exampleText);
    check("emberhold modules: the example module file loads (2 events, 1 building, ids prefixed with the module name)",
      parsed.ok && parsed.value.events.length === 2 && parsed.value.buildings.length === 1 && parsed.value.events[0].id === "wayside.pedlar" && parsed.value.buildings[0].key === "C");
    const bad: Array<[string, string]> = [
      ["not JSON", "{oops"], ["a list", "[]"], ["an unknown top field", mutate((m) => { m.script = "x"; })], ["__proto__ as a field", '{"__proto__":{},"format":1}'],
      ["format 2", mutate((m) => { m.format = 2; })], ["module id with capitals", mutate((m) => { m.module = "Way"; })], ["module id with a dot", mutate((m) => { m.module = "a.b"; })],
      ["event id with capitals", mutate((m) => { m.events[0].id = "Pedlar"; })], ["duplicate ids", mutate((m) => { m.events[1].id = "pedlar"; })],
      ["an escape character in text", mutate((m) => { m.events[0].text = "hi \u001b[2J"; })], ["accented text", mutate((m) => { m.events[0].text = "café"; })],
      ["text over 160", mutate((m) => { m.events[0].text = "x".repeat(161); })], ["text with a trailing space", mutate((m) => { m.events[0].text = "hello "; })],
      ["an effect kind that is not allowed", mutate((m) => { m.events[0].effects[0].kind = "item"; })], ["a huge base", mutate((m) => { m.events[0].effects[0].base = 9999; })],
      ["a fractional perLevel", mutate((m) => { m.events[0].effects[0].perLevel = 1.5; })], ["a string base", mutate((m) => { m.events[0].effects[0].base = "5"; })],
      ["an extra effect field", mutate((m) => { m.events[0].effects[0].cmd = "x"; })], ["no effects on an event", mutate((m) => { m.events[0].effects = []; })],
      ["four effects", mutate((m) => { m.events[0].effects = [1, 2, 3, 4].map(() => ({ kind: "gold", base: 1 })); })], ["oncePerDay as text", mutate((m) => { m.events[0].oncePerDay = "yes"; })],
      ["an unknown calling", mutate((m) => { m.events[0].calling = "wizard"; })], ["min above max level", mutate((m) => { m.events[0].minLevel = 9; m.events[0].maxLevel = 3; })],
      ["level 13", mutate((m) => { m.events[0].maxLevel = 13; })], ["a lowercase building key", mutate((m) => { m.buildings[0].key = "c"; })],
      ["a building key the game uses", mutate((m) => { m.buildings[0].key = "T"; })], ["five choices", mutate((m) => { m.buildings[0].choices = [1, 2, 3, 4, 5].map((i) => ({ label: "L" + i, text: "t", effects: [] })); })],
      ["no choices", mutate((m) => { m.buildings[0].choices = []; })], ["nothing in the module", mutate((m) => { delete m.events; delete m.buildings; })],
      ["a file over the size limit", JSON.stringify({ ...example, title: "x".repeat(30000) })],
    ];
    const accepted = bad.filter(([, text]) => mm.parseModule(text).ok).map(([name]) => name);
    check("emberhold modules: every kind of bad file is refused whole, with a reason", accepted.length === 0 && bad.every(([, t]) => { const r = mm.parseModule(t); return !r.ok && r.reason.length > 0 && r.reason.length < 200 && /^[\x20-\x7e]+$/.test(r.reason); }), accepted.join(" | "));
    check("emberhold modules: a module cannot be given a letter another module has, or a module id already used; the first file by name wins", (() => {
      const other = mutate((m) => { m.module = "other"; });
      const sameLetter = mutate((m) => { m.module = "third"; });
      const r = mm.assembleModules([{ file: "b.json", text: other }, { file: "a.json", text: exampleText }, { file: "c.json", text: exampleText }, { file: "d.json", text: sameLetter }]);
      return r.accepted.length === 1 && r.accepted[0].file === "a.json" && r.rejected.length === 3 && r.events.length === 2 && r.buildings.length === 1;
    })());
    check("emberhold modules: reading a folder - a missing folder is simply empty, only *.json files count, a good and a bad file are separated", (() => {
      const empty = mm.loadModuleDir(path.join(os.tmpdir(), "no-such-ember-dir-" + Date.now()));
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ember-mod-"));
      fs.writeFileSync(path.join(dir, "good.json"), exampleText);
      fs.writeFileSync(path.join(dir, "bad.json"), "{nope");
      fs.writeFileSync(path.join(dir, "notes.txt"), "ignored");
      const r = mm.loadModuleDir(dir);
      fs.rmSync(dir, { recursive: true, force: true });
      return empty.accepted.length === 0 && empty.rejected.length === 0 && r.accepted.length === 1 && r.rejected.length === 1 && r.rejected[0].file === "bad.json";
    })());
    check("emberhold modules: a building works once a day, only for its levels, and an event module is used by the Thornwood", (() => {
      const mods = mm.assembleModules([{ file: "a.json", text: exampleText }]);
      const chapel = mods.buildings[0];
      const set = (sql: string) => db.prepare(`UPDATE ember_heroes SET ${sql} WHERE user_id = 1`).run();
      set(`level = 3, hp = 10, gold = 100, xp = 0, fight = NULL, dead_until = NULL, events_used = '[]', fights_left = 30, day = '${est.utcDay(T0)}'`);
      const first = s.visitBuilding(1, chapel, 0, T0);
      const again = s.visitBuilding(1, chapel, 1, T0);
      const nextDay = s.visitBuilding(1, chapel, 1, T0 + DAY);
      const noChoice = s.visitBuilding(1, chapel, 9, T0 + 2 * DAY);
      set("level = 3, dead_until = " + (T0 + 3 * DAY + 5000));
      const dead = s.visitBuilding(1, chapel, 0, T0 + 3 * DAY);
      const small = { ...chapel, id: "x.small", minLevel: 5 };
      set("dead_until = NULL, events_used = '[]'");
      const tooLow = s.visitBuilding(1, small, 0, T0 + 4 * DAY);
      const h = s.getHero(1, T0) as import("./ember/rules").Hero;
      set(`level = 3, hp = 20, gold = 100, xp = 0, fight = NULL, dead_until = NULL, events_used = '[]', fights_left = 30, day = '${est.utcDay(T0 + 9 * DAY)}'`);
      const ev = s.thornwood(1, () => 0, T0 + 9 * DAY, mods.events);
      const h2 = s.getHero(1, T0 + 9 * DAY) as import("./ember/rules").Hero;
      return first.ok && first.lines.some((l) => l === "You recover 17 hit points.") && !again.ok && nextDay.ok && nextDay.lines.some((l) => l === "You lose 14 gold.") && !noChoice.ok && !dead.ok && !tooLow.ok &&
        h.level === 3 && ev.ok && ev.kind === "event" && ev.lines[0].startsWith("A pedlar") && h2.gold === 100 - 12 && h2.xp === 13;
    })());
  }
  check("emberhold wyrm: slaying Skarn resets the hero to level 1 (gear and carried gold gone, bank kept), adds a slay, records the days, and tells the news", (() => {
    db.prepare("UPDATE ember_heroes SET level = 12, xp = 64760, hp = 5000, weapon = 12, armour = 12, slays = 10, bank = 4000, gold = 300, fight = NULL, dead_until = NULL, day = ?, run_started = ? WHERE user_id = 1")
      .run(est.utcDay(T0), T0 - Math.round(4.5 * DAY));
    if (!s.challenge(1, T0).ok) return false;
    const rng = er.seededRng(11);
    let last: ReturnType<typeof s.fightRound> | null = null;
    for (let i = 0; i < 200; i++) { last = s.fightRound(1, "attack", rng, T0); if (!last.ok || last.over) break; }
    const h = s.getHero(1, T0) as import("./ember/rules").Hero;
    const list = s.slayers(5);
    return !!last && last.ok && last.over === "won" && last.slain !== null && last.slain.days === 5 && last.slain.slays === 11 && h.level === 1 && h.xp === 0 && h.weapon === 0 &&
      h.armour === 0 && h.gold === 0 && h.bank === 4000 && h.slays === 11 && h.hp === er.heroMaxHp(1, 11) && list.length === 1 && list[0].handle === "Alice" && list[0].slayNo === 11 && list[0].days === 5 &&
      s.recentNews(10, T0 + 5).some((n) => n.text === "Alice has slain Skarn the Cinder Wyrm, after 5 days!");
  })());
  check("emberhold wyrm: losing to the Wyrm leaves the hero at 1 hit point, still level 12, with nothing lost and no record made", (() => {
    db.prepare("UPDATE ember_heroes SET level = 12, xp = 64760, hp = 1, weapon = 0, armour = 0, slays = 0, bank = 10, gold = 300, fight = NULL, dead_until = NULL WHERE user_id = 1").run();
    if (!s.challenge(1, T0).ok) return false;
    const rng = er.seededRng(12);
    let last: ReturnType<typeof s.fightRound> | null = null;
    for (let i = 0; i < 200; i++) { last = s.fightRound(1, "attack", rng, T0); if (!last.ok || last.over) break; }
    const h = s.getHero(1, T0) as import("./ember/rules").Hero;
    return !!last && last.ok && last.over === "lost" && last.slain === null && h.level === 12 && h.hp === 1 && h.gold === 300 && h.deadUntil === null && s.slayers(5).length === 1;
  })());
  check("emberhold store: a table made by an older version (no run_started column) is upgraded and still works", (() => {
    const old = new Database(":memory:");
    old.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, handle TEXT);INSERT INTO users VALUES (1, 'Zed');" +
      "CREATE TABLE ember_heroes (user_id INTEGER PRIMARY KEY, calling TEXT NOT NULL, level INTEGER NOT NULL, xp INTEGER NOT NULL, hp INTEGER NOT NULL, weapon INTEGER NOT NULL, armour INTEGER NOT NULL, gold INTEGER NOT NULL, bank INTEGER NOT NULL, slays INTEGER NOT NULL DEFAULT 0, fights_left INTEGER NOT NULL, pvp_left INTEGER NOT NULL, day TEXT NOT NULL, dead_until INTEGER, fight TEXT, events_used TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL, last_played_at INTEGER);" +
      `INSERT INTO ember_heroes (user_id, calling, level, xp, hp, weapon, armour, gold, bank, fights_left, pvp_left, day, created_at) VALUES (1, 'sage', 3, 10, 50, 1, 1, 5, 0, 30, 3, '${est.utcDay(T0)}', ${T0});`);
    const s2 = est.createStore(old);
    est.createStore(old); // twice is harmless
    const cols = (old.prepare("PRAGMA table_info(ember_heroes)").all() as Array<{ name: string }>).map((c) => c.name);
    return cols.includes("run_started") && s2.getHero(1, T0)?.level === 3;
  })());
  {
    type H = import("./ember/rules").Hero;
    db.exec("INSERT INTO users (id, handle) VALUES (3, 'Cara'), (4, 'Dan'), (5, 'Eve'), (6, 'Fay')");
    for (const id of [3, 4, 5, 6]) s.createHero(id, "blade", T0);
    type Cols = Record<string, string | number | null>;
    const set = (id: number, ...parts: Cols[]) => {
      const cols: Cols = Object.assign({}, ...parts);
      const names = Object.keys(cols);
      db.prepare(`UPDATE ember_heroes SET ${names.map((n) => n + " = ?").join(", ")} WHERE user_id = ${id}`).run(...names.map((n) => cols[n]));
    };
    const strong: Cols = { xp: 0, day: est.utcDay(T0), level: 5, hp: 100, weapon: 12, armour: 12, fight: null, dead_until: null, pvp_left: 3, fights_left: 30, gold: 50 };
    const weak: Cols = { xp: 0, day: est.utcDay(T0), level: 5, hp: 100, weapon: 0, armour: 0, fight: null, dead_until: null, pvp_left: 3, gold: 400 };
    const reset = () => { db.exec("DELETE FROM ember_attacks; DELETE FROM ember_notices;"); };
    check("emberhold ambush: refused for yourself, an awake hero, a new hero, a distant level, a dead hero, no ambushes left, or three already today", (() => {
      reset();
      set(3, strong); set(4, weak);
      const rng = er.seededRng(1);
      const self = s.attack(3, 3, false, rng, T0), awake = s.attack(3, 4, true, rng, T0), nobody = s.attack(3, 99, false, rng, T0);
      set(4, weak, { level: 2 }); const newbie = s.attack(3, 4, false, rng, T0);
      set(4, weak, { level: 9 }); const far = s.attack(3, 4, false, rng, T0);
      set(4, weak, { hp: 0, dead_until: T0 + 5000 }); const dead = s.attack(3, 4, false, rng, T0);
      set(4, weak); set(3, strong, { pvp_left: 0 }); const tired = s.attack(3, 4, false, rng, T0);
      set(3, strong);
      for (let i = 0; i < 3; i++) db.prepare("INSERT INTO ember_attacks (attacker_id, defender_id, day) VALUES (5, 4, ?)").run(est.utcDay(T0));
      const enough = s.attack(3, 4, false, rng, T0);
      const nextDay = s.attack(3, 4, false, rng, T0 + DAY);
      return [self, awake, nobody, newbie, far, dead, tired, enough].every((r) => !r.ok) && nextDay.ok;
    })());
    check("emberhold ambush: a win pays xp and a quarter of the carried gold, uses one ambush, ends the sleeper's open fight, and tells the victim once", (() => {
      reset();
      set(3, strong); set(4, weak, { fight: '{"foe":{"name":"x","tier":1,"hp":5,"atk":1,"def":1,"xp":1,"gold":1},"foeHp":5,"heroHp":5,"round":1}' });
      const r = s.attack(3, 4, false, er.seededRng(2), T0);
      const a = s.getHero(3, T0) as H, d = s.getHero(4, T0) as H;
      const notes = s.takeNotices(4);
      return r.ok && r.winner === "attacker" && r.gold === 100 && r.xp > 0 && a.gold === 150 && d.gold === 300 && a.pvpLeft === 2 && a.xp === r.xp && s.currentFight(4) === null &&
        notes.length === 1 && notes[0] === "Cara ambushed you while you slept and stole 100 gold." && s.takeNotices(4).length === 0 &&
        s.recentNews(10, T0 + 5).some((n) => n.text === "Cara ambushed Dan in their sleep and took 100 gold.") &&
        (db.prepare("SELECT COUNT(*) AS n FROM ember_attacks WHERE attacker_id = 3 AND defender_id = 4").get() as { n: number }).n === 1;
    })());
    check("emberhold ambush: a losing attacker dies, loses the carried gold (half to the victim), and the victim is told they won", (() => {
      reset();
      set(3, weak, { gold: 200 }); set(4, strong);
      const r = s.attack(3, 4, false, er.seededRng(2), T0);
      const a = s.getHero(3, T0) as H, d = s.getHero(4, T0) as H;
      const notes = s.takeNotices(4);
      return r.ok && r.winner === "defender" && r.attackerDied && a.gold === 0 && a.deadUntil === T0 + 3 * 3600000 && d.gold === 50 + 100 &&
        notes.length === 1 && notes[0].startsWith("Cara tried to ambush you") && s.recentNews(10, T0 + 5).some((n) => n.text === "Cara was slain trying to ambush Dan.");
    })());
    check("emberhold ambush: the roll of heroes lists everyone strongest first and leaves out erased members; notices are capped at twenty", (() => {
      const list = s.heroList(50);
      const sorted = list.every((x, i) => i === 0 || list[i - 1].level > x.level || (list[i - 1].level === x.level && list[i - 1].xp >= x.xp));
      reset();
      set(6, strong); set(3, strong);
      for (let i = 0; i < 25; i++) db.prepare("INSERT INTO ember_notices (user_id, at, text) VALUES (6, ?, ?)").run(T0, "n" + i);
      s.attack(3, 6, false, er.seededRng(3), T0);
      const n = (db.prepare("SELECT COUNT(*) AS c FROM ember_notices WHERE user_id = 6").get() as { c: number }).c;
      return list.length >= 5 && sorted && n <= 21;
    })());
    check("emberhold ambush: erasing an account deletes its notices and ambush records", (() => {
      s.attack(3, 4, false, er.seededRng(5), T0 + DAY);
      const r = dr.eraseAccount(db, "Dan", { deletePosts: false, dryRun: false });
      const left = (db.prepare("SELECT COUNT(*) AS c FROM ember_attacks WHERE attacker_id = 4 OR defender_id = 4").get() as { c: number }).c +
        (db.prepare("SELECT COUNT(*) AS c FROM ember_notices WHERE user_id = 4").get() as { c: number }).c +
        (db.prepare("SELECT COUNT(*) AS c FROM ember_heroes WHERE user_id = 4").get() as { c: number }).c;
      return r.ok && left === 0 && !s.heroList(50).some((x) => x.handle === "Dan");
    })());
  }
  check("emberhold: erasing an account deletes the hero and replaces the handle in news; a dry run changes nothing", (() => {
    const before = (db.prepare("SELECT COUNT(*) AS n FROM ember_heroes WHERE user_id = 2").get() as { n: number }).n;
    const dry = dr.eraseAccount(db, "Bob", { deletePosts: false, dryRun: true });
    const still = (db.prepare("SELECT COUNT(*) AS n FROM ember_heroes WHERE user_id = 2").get() as { n: number }).n;
    s.addNews("Bob reached level 3.", T0);
    const real = dr.eraseAccount(db, "Bob", { deletePosts: false, dryRun: false });
    const gone = (db.prepare("SELECT COUNT(*) AS n FROM ember_heroes WHERE user_id = 2").get() as { n: number }).n;
    const texts = (db.prepare("SELECT text FROM ember_news").all() as { text: string }[]).map((r) => r.text);
    return before === 1 && dry.ok && still === 1 && real.ok && gone === 0 && !texts.some((t) => t.includes("Bob")) && texts.includes("deleted_2 reached level 3.");
  })());
  {
    const src = fs.readFileSync(path.join(__dirname, "games", "emberhold.ts"), "utf8");
    check("emberhold screens: no raw escape characters in the source; colour only through screen.ts; registered in the games list",
      !/\\x1b|\\u001b|\\033/i.test(src) && src.includes('from "../screen"') && fs.readFileSync(path.join(__dirname, "games", "index.ts"), "utf8").includes("emberhold.run"));
  }
}

// -------------------------------------------------------------- high scores (W) and the two-column main menu
{
  const sc = require("./scores") as typeof import("./scores");
  const Database = require("better-sqlite3") as typeof import("better-sqlite3");
  const dr = require("./dataRetention") as typeof import("./dataRetention");
  const gamesDir = path.join(__dirname, "games");
  const gameSources = fs.readdirSync(gamesDir).filter((f) => f.endsWith(".ts")).map((f) => fs.readFileSync(path.join(gamesDir, f), "utf8"));

  check("scores: board keys are unique and sane, and every board is reported by a game (so none is a dead entry)",
    new Set(sc.BOARDS.map((b) => b.key)).size === sc.BOARDS.length &&
      sc.BOARDS.every((b) => /^[a-z]{3,12}$/.test(b.key) && b.decimals >= 0 && b.decimals <= 3 && b.max > 0 && b.game.length <= 18 && b.measure.length <= 24) &&
      sc.BOARDS.every((b) => gameSources.some((src) => src.includes(`reportScore("${b.key}"`))));
  check("scores: numbers are shown with separators, fixed decimals and the unit",
    sc.formatScore(sc.boardFor("slot")!, 12345) === "12,345" && sc.formatScore(sc.boardFor("speedway")!, 1234.5) === "1,234.5 MPH" &&
      sc.formatScore(sc.boardFor("lunar")!, 0.372) === "0.37 MPH" && sc.formatScore(sc.boardFor("darts")!, 9) === "9");

  const db = new Database(":memory:");
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, handle TEXT NOT NULL, security_level INTEGER NOT NULL DEFAULT 1, password_hash TEXT, real_name TEXT, email TEXT, registered_ip TEXT, credits INTEGER DEFAULT 0, last_login_at TEXT);" +
    "CREATE TABLE login_attempts (handle_attempted TEXT); CREATE TABLE private_messages (from_user_id INTEGER, to_user_id INTEGER, created_at TEXT); CREATE TABLE posts (author_id INTEGER);" +
    "INSERT INTO users (id, handle) VALUES (1, 'Alice'), (2, 'Bob'), (3, 'Cara');");
  const st = sc.createScores(db);

  check("scores: a first result is recorded as rank 1; a worse one never replaces the best; a better one does", (() => {
    const a = st.record(1, "slot", 300);
    const b = st.record(1, "slot", 150);
    const c = st.record(1, "slot", 420);
    return a.ok && a.improved && a.first && a.rank === 1 && b.ok && !b.improved && b.score === 300 && c.ok && c.improved && !c.first && c.score === 420 &&
      st.top("slot", 10).length === 1 && st.top("slot", 10)[0].score === 420;
  })());
  check("scores: for a lower-is-better board the smaller number wins, and ranks count correctly", (() => {
    st.record(1, "darts", 12);
    const better = st.record(1, "darts", 9);
    const worse = st.record(1, "darts", 15);
    const bob = st.record(2, "darts", 10);
    const cara = st.record(3, "darts", 7);
    const top = st.top("darts", 10).map((r) => `${r.handle}:${r.score}`).join(",");
    return better.ok && better.improved && worse.ok && !worse.improved && worse.score === 9 && bob.ok && bob.rank === 2 && cara.ok && cara.rank === 1 && top === "Cara:7,Alice:9,Bob:10";
  })());
  check("scores: bad input is refused (unknown board, NaN, infinity, negative, over the board's limit, bad member id)",
    !st.record(1, "nosuch", 5).ok && !st.record(1, "slot", NaN).ok && !st.record(1, "slot", Infinity).ok && !st.record(1, "slot", -1).ok &&
      !st.record(1, "slot", 10000).ok && !st.record(1, "lunar", 11).ok && !st.record(0, "slot", 5).ok && !st.record(1.5, "slot", 5).ok &&
      !st.record(1, "slot", "7" as unknown as number).ok);
  check("scores: values are rounded to the board's decimals before comparing (1.234 and 1.23 are the same softest landing)", (() => {
    const a = st.record(2, "lunar", 1.234);
    const b = st.record(2, "lunar", 1.231);
    return a.ok && a.score === 1.23 && b.ok && !b.improved;
  })());
  check("scores: ties go to whoever got there first; the list is capped and a member appears once per board", (() => {
    db.prepare("UPDATE high_scores SET achieved_at = '2026-01-01 00:00:00' WHERE board = 'darts' AND user_id = 3").run();
    st.record(1, "hammurabi", 10.5);
    st.record(2, "hammurabi", 10.5);
    db.prepare("UPDATE high_scores SET achieved_at = '2026-01-02 00:00:00' WHERE board = 'hammurabi' AND user_id = 1").run();
    db.prepare("UPDATE high_scores SET achieved_at = '2026-01-01 00:00:00' WHERE board = 'hammurabi' AND user_id = 2").run();
    const top = st.top("hammurabi", 10).map((r) => r.handle).join(",");
    return top === "Bob,Alice" && st.top("hammurabi", 1).length === 1 && st.top("hammurabi", 0).length === 1 && st.top("nosuch", 5).length === 0;
  })());
  check("scores: a renamed member keeps their score under the new handle", (() => {
    db.prepare("UPDATE users SET handle = 'Alicia' WHERE id = 1").run();
    const found = st.top("slot", 10).some((r) => r.handle === "Alicia" && r.score === 420);
    db.prepare("UPDATE users SET handle = 'Alice' WHERE id = 1").run();
    return found;
  })());
  check("scores: erasing an account deletes its scores (a dry run changes nothing) and an erased member never shows", (() => {
    const n = () => (db.prepare("SELECT COUNT(*) AS c FROM high_scores WHERE user_id = 3").get() as { c: number }).c;
    const before = n();
    const dry = dr.eraseAccount(db, "Cara", { deletePosts: false, dryRun: true });
    const mid = n();
    const real = dr.eraseAccount(db, "Cara", { deletePosts: false, dryRun: false });
    return before > 0 && dry.ok && mid === before && real.ok && n() === 0 && !st.top("darts", 10).some((r) => r.handle === "Cara" || r.handle.startsWith("deleted_"));
  })());
  check("scores: eraseUser removes only that member's rows", (() => {
    st.record(1, "craps", 50);
    st.record(2, "craps", 60);
    const gone = st.eraseUser(1);
    return gone >= 1 && st.top("craps", 10).length === 1 && st.top("craps", 10)[0].handle === "Bob";
  })());

  // The pieces that carry a result from a game to the table.
  {
    const engine = fs.readFileSync(path.join(gamesDir, "engine.ts"), "utf8");
    const session = fs.readFileSync(path.join(__dirname, "session.ts"), "utf8");
    check("scores: games reach the table only through GameIO.reportScore (which never throws); the session records for the logged-in member only",
      /reportScore\(key: string, value: number\): void/.test(engine) && /try \{[\s\S]*scoreSink\?\.\(key, value\)[\s\S]*\} catch/.test(engine) &&
        session.includes("recordGameScore(key, value)") && /if \(!this\.user\) return null;\s*\n\s*const board = boardFor\(key\)/.test(session) &&
        !gameSources.some((src) => /high_scores|createScores/.test(src.replace(/\/\/.*$/gm, ""))));
    const w = MAIN_MENU_COMMANDS.find((c) => c.key === "W");
    check("scores: the main menu has W - High scores (level 1, implemented) and keys stay unique",
      !!w && w.minLevel === 1 && w.implemented && w.label === "High scores" && new Set(MAIN_MENU_COMMANDS.map((c) => c.key)).size === MAIN_MENU_COMMANDS.length);
    check("scores: the score lines fit 80 columns for the longest board and a 16-character handle", (() => {
      let worst = 0;
      for (const b of sc.BOARDS) {
        const line = `  ${" 1) "}${b.game.padEnd(18)} ${b.measure.padEnd(24)} ${sc.formatScore(b, b.max).padStart(9)}  ${"A".repeat(16)}`;
        worst = Math.max(worst, line.length);
      }
      return worst <= 80;
    })());
  }

  // Main menu in two columns: listed down the columns, every row inside 80 columns even when every command is locked.
  {
    const n = MAIN_MENU_COMMANDS.length;
    const rows = Math.ceil(n / 2);
    const widthOf = (i: number) => (i < n ? 5 + MAIN_MENU_COMMANDS[i].label.length + "  [locked]".length : 0);
    let ok = true;
    for (let r = 0; r < rows; r++) ok = ok && widthOf(r) <= 40 && 40 + widthOf(r + rows) <= 80;
    const session = fs.readFileSync(path.join(__dirname, "session.ts"), "utf8");
    check("main menu: two columns listed down the columns, 40 wide each, every row fits 80 columns even with every command locked",
      ok && session.includes("const CELL = 40;") && session.includes("MAIN_MENU_COMMANDS[r + rows]"));
  }
}

console.log(`\n${checks} checks, ${failures} failed.`);
if (failures > 0) process.exitCode = 1;
else console.log("All hardening pure-logic checks passed.");
