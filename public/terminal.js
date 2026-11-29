// The browser side of the terminal. It lives in its own file (not inline in index.html)
// so the server's Content-Security-Policy can forbid inline scripts altogether: see
// src/securityHeaders.ts. xterm.js and its fit add-on are loaded from this server
// (vendor/), not a public CDN: see src/vendorAssets.ts.
//
// The screen font is Pet Me 128 2Y by Kreative Software (fonts/PetMe1282Y.ttf, licence in
// fonts/FreeLicense.txt), served unmodified from this server. xterm measures its character
// cell ONCE, when the terminal opens, so the terminal is only created after the font has
// loaded; if the font cannot load within 3 seconds the plain system font is used instead.
//
// Frames and block letters: xterm's canvas renderer (vendor/xterm-addon-canvas.js) draws the box-drawing and block
// characters itself, pixel-exact, so they have no gaps at fractional display scaling (125%, 150%) the way the
// font's own glyphs do. If that add-on cannot load, the default renderer is used and everything still works.
//
// Phones: the screens are laid out for 80 columns. On a page too narrow to show 80 columns at the normal size
// (16 pixels), the font is made smaller so all 80 still fit (see fitFontSize). Any page wide enough for 80
// columns at size 16 - every desktop window, laptop and tablet - keeps size 16 exactly as before.
//
// Address options (for testing; nothing here is stored):
//   ?font=plain   use the plain system font instead of Pet Me
//   ?size=24      font size in pixels, 8-48 (default 16; multiples of 8 keep the pixels crisp); turns the
//                 automatic narrow-page shrinking off

const basePath = window.location.pathname.replace(/\/(index\.html)?$/, "");
const wsProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
const wsUrl = `${wsProtocol}//${window.location.host}${basePath}/ws`;

const statusEl = document.getElementById("status");

if (typeof Terminal === "undefined") {
  statusEl.textContent = "ERROR: the terminal library (xterm.js) failed to load from the server - check the network tab / console.";
  statusEl.style.color = "#f00";
  throw new Error("xterm.js (Terminal) not defined - vendor/xterm.js did not load.");
}

// Gracefully check for FitAddon availability
const fitAddonAvailable = typeof FitAddon !== "undefined";
if (!fitAddonAvailable) {
  console.warn("xterm-addon-fit failed to load - terminal will not auto-resize to fill the page.");
}

const params = new URLSearchParams(window.location.search);
const usePlainFont = params.get("font") === "plain";
const sizeParam = parseInt(params.get("size") || "", 10);
const retroSize = Number.isFinite(sizeParam) && sizeParam >= 8 && sizeParam <= 48 ? sizeParam : 16;

const RETRO_FONT = '"PetMe1282Y", "Courier New", monospace';
const PLAIN_FONT = "Consolas, 'Courier New', monospace";
const PLAIN_SIZE = 15;

// The colours of the Commodore 128's 80-column chip (VDC, digital RGBI), painted onto the 16 ordinary
// ANSI colour slots the server uses (see src/screen.ts). The VDC names are in the comments; the VDC's
// "dark yellow" is the brown of the RGBI standard. The default text colour is the VDC's light cyan.
const VDC_THEME = {
  background: "#000000",
  foreground: "#55FFFF", // VDC light cyan
  cursor: "#55FFFF",
  cursorAccent: "#000000",
  black: "#000000", // VDC black
  red: "#AA0000", // dark red
  green: "#00AA00", // dark green
  yellow: "#AA5500", // dark yellow (brown)
  blue: "#0000AA", // dark blue
  magenta: "#AA00AA", // dark purple
  cyan: "#00AAAA", // dark cyan
  white: "#AAAAAA", // light gray
  brightBlack: "#555555", // dark gray
  brightRed: "#FF5555", // light red
  brightGreen: "#55FF55", // light green
  brightYellow: "#FFFF55", // light yellow
  brightBlue: "#5555FF", // light blue
  brightMagenta: "#FF55FF", // light purple
  brightCyan: "#55FFFF", // light cyan
  brightWhite: "#FFFFFF" // white
};

// The font size that lets 80 columns fit in availWidth pixels, never above maxSize and never below 7.
// cellRatio is the width of one character cell divided by the font size (Pet Me: 0.5, an 8x16 cell).
// When availWidth is at least 80 * cellRatio * maxSize (640 pixels for Pet Me at 16) the answer is maxSize.
function fitFontSize(availWidth, maxSize, cellRatio) {
  const COLUMNS = 80;
  const MIN_SIZE = 7;
  const fits = Math.floor(availWidth / (COLUMNS * cellRatio));
  return Math.max(MIN_SIZE, Math.min(maxSize, fits));
}

// Pixels available for the terminal's text: the wrapper minus its 4px padding each side and the scrollbar.
function availableWidth() {
  const wrap = document.getElementById("terminal-wrap");
  return (wrap ? wrap.clientWidth : window.innerWidth) - 8 - 17;
}

const explicitSize = Number.isFinite(sizeParam) && sizeParam >= 8 && sizeParam <= 48;

function start(fontFamily, fontSize) {
  // fontSize is the largest size wanted (16 for Pet Me); a narrow page may use less. A font that is not Pet Me
  // is treated as roughly 0.6 of its size wide, to be safe.
  const maxSize = fontSize;
  const cellRatio = fontFamily === RETRO_FONT ? 0.5 : 0.6;
  const sizeNow = () => (explicitSize ? maxSize : fitFontSize(availableWidth(), maxSize, cellRatio));

  const term = new Terminal({
    cursorBlink: true,
    cursorStyle: "block",
    customGlyphs: true,
    fontFamily: fontFamily,
    fontSize: sizeNow(),
    theme: VDC_THEME
  });
  term.open(document.getElementById("terminal"));

  // The canvas renderer must be loaded after open() and before the first fit.
  if (typeof CanvasAddon !== "undefined") {
    try {
      const CanvasConstructor = CanvasAddon.CanvasAddon || CanvasAddon;
      term.loadAddon(new CanvasConstructor());
    } catch (err) {
      console.warn("canvas renderer not available, using the default renderer:", err);
    }
  } else {
    console.warn("xterm-addon-canvas failed to load - using the default renderer.");
  }

  let fitAddon;
  if (fitAddonAvailable) {
    // Robust instantiator fallback matching standard browser UMD bundles
    const FitConstructor = FitAddon.FitAddon || FitAddon;
    fitAddon = new FitConstructor();
    term.loadAddon(fitAddon);
    fitAddon.fit();

    // Re-fit whenever the browser window changes size (a phone turned sideways gets a bigger font again)
    window.addEventListener("resize", () => {
      const s = sizeNow();
      if (s !== term.options.fontSize) term.options.fontSize = s;
      fitAddon.fit();
    });
  }

  term.writeln("Connecting to " + wsUrl + " ...");

  const socket = new WebSocket(wsUrl);

  socket.addEventListener("open", () => {
    statusEl.textContent = "connected: " + wsUrl;
    statusEl.style.color = "#0f0";
  });

  socket.addEventListener("message", (event) => {
    // Server fully controls what's displayed, including echo - this is
    // what makes password masking (server sends "*" instead of the typed
    // character) work with zero client-side changes.
    term.write(event.data);
  });

  socket.addEventListener("close", () => {
    statusEl.textContent = "disconnected";
    statusEl.style.color = "#f00";
    term.writeln("\r\n\r\n[connection closed]");
  });

  socket.addEventListener("error", (err) => {
    statusEl.textContent = "error - see console";
    statusEl.style.color = "#f00";
    console.error("WebSocket error:", err);
  });

  term.onData((data) => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(data);
    }
  });
}

if (usePlainFont || !document.fonts || typeof document.fonts.load !== "function") {
  start(PLAIN_FONT, PLAIN_SIZE);
} else {
  const fontReady = document.fonts.load(retroSize + 'px "PetMe1282Y"');
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error("font load timed out")), 3000));
  Promise.race([fontReady, timeout])
    .then((faces) => {
      if (faces && faces.length > 0) start(RETRO_FONT, retroSize);
      else start(PLAIN_FONT, PLAIN_SIZE);
    })
    .catch((err) => {
      console.warn("Pet Me font not available, using the plain font:", err);
      start(PLAIN_FONT, PLAIN_SIZE);
    });
}
