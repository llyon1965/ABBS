// The one-line-per-change log of the area tools (data/area-admin.log), shared by the command-line tool
// (areasRun.ts) and the admin web page (adminServer.ts) so both write the same format. Logging must never
// stop a change that has already been made, so a failure to write is reported, not thrown.

import fs from "fs";
import path from "path";

/** Control characters out, so nothing typed into a command can forge or break a log line. */
const oneLine = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim();

/** A log line: when, who, what was asked, what happened. */
export function areaLogLine(when: Date, who: string, command: string, message: string): string {
  return `${when.toISOString()}  ${oneLine(who)}  ${oneLine(command)}  ->  ${oneLine(message)}\n`;
}

/** Appends a line to data/area-admin.log. Returns an error message if it could not be written. */
export function appendAreaLog(line: string, file = path.join(__dirname, "..", "data", "area-admin.log")): string | null {
  try {
    fs.appendFileSync(file, line);
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}

/** The arguments as they would be typed, quoting any that contain a space. */
export function quoteArgs(args: readonly string[]): string {
  return args.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ");
}
