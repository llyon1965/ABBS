// Shared configuration read from environment variables. Split out so
// server.ts and session.ts can both use BASE_PATH without either
// importing the other (session.ts needs it to build download/upload
// links for "D - Downloads"; server.ts needs it for routing).

import { parseBasePath } from "./basePath";

// Where this app is mounted. Must match the web server's proxy rule.
//   not set      -> "/abbs"   (https://www.bbssupersite.com/abbs/)
//   BASE_PATH=   -> ""        (the BBS is the whole site: https://www.bbssupersite.com/)
// An unusable value stops the server at start-up (see basePath.ts).
const parsedBasePath = parseBasePath(process.env.BASE_PATH);
if (!parsedBasePath.ok) {
  console.error(`\n${parsedBasePath.reason}\n`);
  process.exit(1);
}
export const BASE_PATH: string = parsedBasePath.value;
