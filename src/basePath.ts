// Where the app is mounted on the web server (the BASE_PATH setting).
//
//   unset         -> "/abbs"   (the original default)
//   "" or "/"     -> ""        (the app owns the whole site: https://host/ is the BBS)
//   "/abbs" "/abbs/" "/bbs/x"  -> the same without a trailing slash
//
// The result is always either "" or a path that starts with "/" and does not end with one,
// so routes can be written `${BASE_PATH}/health` and give "/health" at the root and
// "/abbs/health" under /abbs. Anything else (no leading slash, spaces, "..", "//", query
// characters) is REFUSED, so a typo in the settings stops the server instead of mounting it
// somewhere odd.

export type BasePathResult = { ok: true; value: string } | { ok: false; reason: string };

const SEGMENT = /^[A-Za-z0-9._~-]+$/;

export function parseBasePath(raw: string | undefined): BasePathResult {
  if (raw === undefined) return { ok: true, value: "/abbs" };
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "/") return { ok: true, value: "" };
  if (!trimmed.startsWith("/")) {
    return { ok: false, reason: `BASE_PATH "${raw}" must start with "/" (for example "/abbs"), or be empty to serve at the site root.` };
  }
  const segments = trimmed.slice(1).replace(/\/$/, "").split("/");
  for (const s of segments) {
    if (!SEGMENT.test(s) || s === "." || s === "..") {
      return { ok: false, reason: `BASE_PATH "${raw}" has an unusable part ("${s}"): use only letters, digits and . _ ~ - between single slashes.` };
    }
  }
  return { ok: true, value: "/" + segments.join("/") };
}
