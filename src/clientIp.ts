// Working out WHO a connection is from (hardening, found during the deployment review).
//
// The app sits BEHIND a reverse proxy (Apache). Every connection Node sees then comes from the
// PROXY's address, and the visitor's real address arrives only in the X-Forwarded-For header the
// proxy adds. Brute-force lockout, the registration limit and the per-IP connection cap all key on
// that address, so getting it wrong is serious both ways:
//   * if the app IGNORES the header, every visitor looks like the proxy and ten bad logins
//     from anyone lock out EVERYONE;
//   * if the app TRUSTS the header from anyone, a visitor who can reach the app directly can
//     write any address they like and defeat every per-IP limit.
//
// With TRUST_PROXY=1 this therefore FAILS CLOSED instead of guessing:
//   1. the connection itself must come from a TRUSTED PROXY - this machine, or an exact address
//      listed in TRUSTED_PROXIES (for a proxy on ANOTHER machine, e.g. Apache on a different PC
//      on the same network) - otherwise the header is not believed. This stops forgery by
//      anything else that can reach the port. Exact addresses only: a range such as a whole
//      LAN would let any device on it forge visitor addresses;
//   2. the header must exist (if Apache is not adding it, say so loudly instead of quietly
//      treating everyone as one person);
//   3. its LAST entry - the one the trusted proxy appended; earlier entries can be written
//      by the visitor - must be a valid IP address.
// Without TRUST_PROXY the socket's own address is used, as before.

import net from "net";

/** Node reports an IPv4 client on a dual-stack socket as "::ffff:1.2.3.4"; strip the prefix so
 *  one machine always looks like one address in the database. */
export function normalizeIp(ip: string): string {
  return ip.startsWith("::ffff:") ? ip.slice("::ffff:".length) : ip;
}

/** Is this socket address the local machine (127.0.0.0/8 or ::1)? */
export function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  const a = normalizeIp(address);
  return a === "::1" || (net.isIPv4(a) && a.startsWith("127."));
}

/**
 * One canonical spelling per address, so that every way of writing the same address compares equal:
 * "::1" and "0:0:0:0:0:0:0:1"; "::FFFF:10.0.0.5", "::ffff:10.0.0.5" and the hex form "::ffff:a00:5"
 * (which is what URL parsing turns the dotted form into) all become plain "10.0.0.5".
 */
export function canonicalIp(ip: string): string {
  let a = ip.trim().toLowerCase();
  if (a.startsWith("::ffff:") && net.isIPv4(a.slice("::ffff:".length))) return a.slice("::ffff:".length);
  if (net.isIPv6(a)) {
    try {
      a = new URL(`http://[${a}]/`).hostname.slice(1, -1);
    } catch {
      return a;
    }
    const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(a);
    if (mapped) {
      const hi = parseInt(mapped[1], 16);
      const lo = parseInt(mapped[2], 16);
      return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
    }
  }
  return a;
}

export type TrustedProxies = { ok: true; list: string[] } | { ok: false; reason: string };

/**
 * Reads TRUSTED_PROXIES: comma-separated EXACT IP addresses of proxies on other machines. Names,
 * ranges ("192.168.1.0/24") and the unspecified addresses (0.0.0.0, ::) are refused, and so is an
 * empty entry: a typo here must stop the server starting, never silently trust the wrong thing.
 * Unset or empty means no extra proxies (only this machine is trusted).
 */
export function parseTrustedProxies(value: string | undefined): TrustedProxies {
  if (value === undefined || value.trim() === "") return { ok: true, list: [] };
  const list: string[] = [];
  for (const part of value.split(",")) {
    const entry = part.trim();
    const bad = (why: string): TrustedProxies => ({ ok: false, reason: `TRUSTED_PROXIES: "${entry}" ${why} (exact IP addresses only, separated by commas)` });
    if (entry === "") return bad("is empty");
    if (entry.includes("/")) return bad("looks like a range; a range would let any device in it forge visitor addresses");
    const canonical = canonicalIp(entry);
    if (net.isIP(canonical) === 0) return bad("is not an IP address");
    if (canonical === "0.0.0.0" || canonical === "::") return bad("is not a real address");
    if (!list.includes(canonical)) list.push(canonical);
  }
  return { ok: true, list };
}

/** Is this socket address the local machine, or one of the listed proxy addresses? */
export function isTrustedProxy(remoteAddress: string | undefined, trustedProxies: readonly string[]): boolean {
  if (!remoteAddress) return false;
  // Both sides are canonicalised here, so a list that was NOT built by parseTrustedProxies still
  // compares correctly: a security check must not depend on every caller remembering to do it.
  const remote = canonicalIp(remoteAddress);
  return isLoopback(remoteAddress) || trustedProxies.some((t) => canonicalIp(t) === remote);
}

export type ClientIp = { ok: true; ip: string } | { ok: false; reason: string };

export function resolveClientIp(
  forwardedFor: string | string[] | undefined,
  remoteAddress: string | undefined,
  trustProxy: boolean,
  trustedProxies: readonly string[] = []
): ClientIp {
  const socketIp = normalizeIp(remoteAddress ?? "unknown");
  if (!trustProxy) return { ok: true, ip: socketIp };

  if (!isTrustedProxy(remoteAddress, trustedProxies)) {
    return {
      ok: false,
      reason:
        `TRUST_PROXY=1 but a connection arrived from ${socketIp}, which is neither this machine nor listed in ` +
        `TRUSTED_PROXIES. Only the web server may connect (if it is on another machine, add its address to ` +
        `TRUSTED_PROXIES; otherwise something else can reach the Node port - restrict it with the firewall)`,
    };
  }
  const value = Array.isArray(forwardedFor) ? forwardedFor.join(",") : forwardedFor;
  const last = value?.split(",").pop()?.trim();
  if (!last) {
    return {
      ok: false,
      reason: "TRUST_PROXY=1 but the request had no X-Forwarded-For header: the web server is not adding it (check its proxy configuration)",
    };
  }
  // The visitor's address gets the same canonical spelling as every other address, so one visitor
  // written two ways (e.g. "::FFFF:1.2.3.4" and "1.2.3.4") is still ONE visitor to the per-IP limits.
  const ip = canonicalIp(last);
  if (net.isIP(ip) === 0) {
    return { ok: false, reason: "TRUST_PROXY=1 but the last X-Forwarded-For entry is not an IP address (check the proxy configuration)" };
  }
  return { ok: true, ip };
}
