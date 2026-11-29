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

console.log(`\n${checks} checks, ${failures} failed.`);
if (failures > 0) process.exitCode = 1;
else console.log("All hardening pure-logic checks passed.");
