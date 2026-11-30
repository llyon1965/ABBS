// Message threading for the boards (1.1). PURE: no I/O, so `npm run hd-check` can test it.
//
// Every post belongs to a thread: thread_id is the id of the thread's first post (a new topic is its own
// thread). A reply carries its parent's thread_id. The board list shows each topic followed by its replies,
// the replies indented one level (deeper replies stay at that level: nesting wastes the 80 columns), and
// topics ordered by their most recent activity, so a topic with a new reply moves to the bottom of the list,
// where the newest messages already are.

import { isUnsafeChar } from "./textSafety";

export interface Threaded {
  id: number;
  thread_id: number;
}

/** The posts in display order, each with its indent depth (0 = topic, 1 = reply). Topics are ordered by the
 *  id of their newest post (oldest activity first); inside a topic, posts run in the order they were made.
 *  Grouping uses thread_id only, so a reply whose parent was erased still sits under its topic. */
export function orderThreads<T extends Threaded>(posts: T[]): Array<{ post: T; depth: number }> {
  const groups = new Map<number, T[]>();
  for (const p of posts) {
    const key = p.thread_id ?? p.id;
    const g = groups.get(key);
    if (g) g.push(p);
    else groups.set(key, [p]);
  }
  const ordered = Array.from(groups.values()).map((g) => g.slice().sort((a, b) => a.id - b.id));
  ordered.sort((a, b) => a[a.length - 1].id - b[b.length - 1].id);
  const out: Array<{ post: T; depth: number }> = [];
  for (const g of ordered) {
    for (const p of g) out.push({ post: p, depth: p.id === (p.thread_id ?? p.id) ? 0 : 1 });
  }
  return out;
}

/** The most quoted lines a reply starts with; a longer original is cut and marked "> [...]". */
export const QUOTE_MAX_LINES = 20;

function wrapTo(s: string, width: number): string[] {
  const out: string[] = [];
  let rest = s;
  while (rest.length > width) {
    const idx = rest.lastIndexOf(" ", width);
    if (idx <= 0) {
      out.push(rest.slice(0, width));
      rest = rest.slice(width);
    } else {
      out.push(rest.slice(0, idx));
      rest = rest.slice(idx + 1);
    }
  }
  out.push(rest);
  return out;
}

/** The starting text of a reply that quotes its original: a header line, the original's lines each
 *  starting "> " (wrapped to fit `lineLen` columns; text that was already quoted nests, "> > "),
 *  and a blank line to type under. At most QUOTE_MAX_LINES quoted lines. Control characters are removed. */
export function quoteText(handle: string, date: string, body: string, lineLen: number): string[] {
  const clean = (s: string) => Array.from(s.replace(/\t/g, " ")).filter((ch) => !isUnsafeChar(ch)).join("");
  const src = body.replace(/\r\n?/g, "\n").split("\n").map(clean);
  while (src.length > 0 && src[src.length - 1].trim() === "") src.pop();

  const quoted: string[] = [];
  for (const line of src) {
    const m = /^(?:>\s?)+/.exec(line);
    const depth = m ? (m[0].match(/>/g) ?? []).length : 0; // how many times it was already quoted
    const prefix = "> ".repeat(depth + 1);
    const text = (m ? line.slice(m[0].length) : line).replace(/\s+$/, "");
    if (text === "") {
      quoted.push(prefix.trimEnd());
      continue;
    }
    for (const piece of wrapTo(text, Math.max(10, lineLen - prefix.length))) quoted.push(prefix + piece);
  }
  const shown = quoted.length > QUOTE_MAX_LINES ? [...quoted.slice(0, QUOTE_MAX_LINES), "> [...]"] : quoted;
  return [`On ${clean(date)}, ${clean(handle)} wrote:`, ...shown, ""];
}

/** The locked subject of a reply: "Re: " plus the original subject with any "Re:" prefixes removed, cut to
 *  `max` characters. */
export function replySubject(subject: string, max: number): string {
  const base = subject.replace(/^\s*(re:\s*)+/i, "").trim();
  return ("Re: " + base).slice(0, Math.max(4, max));
}
