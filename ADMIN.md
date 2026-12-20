# The admin web page

A browser version of the sysop's area tool (`node dist/areasRun.js`): see the message boards and file
catalogues grouped under categories, and add, rename, reorder, move, hide, show and remove them with
buttons. It is a **separate program** from the BBS, **off by default**, and meant for your own network only.

Everything it does is done by the same code as the command-line tool (`src/areas.ts`), so it can do
nothing the command line cannot, and it has the same refusals. In particular a board or catalogue that
holds posts or files can never be removed from the page, only hidden.

## How it is protected

Each layer is meant to be enough on its own:

1. It listens on **127.0.0.1 only** (there is no setting to change that). Your web server (nginx) is what
   the network talks to, and it should let **only your LAN** through.
2. Even then, every request must arrive through the local proxy **from a private address** (10/8, 172.16/12,
   192.168/16, fc00::/7, or this machine). Anything else is refused before it is read.
3. A **SYSOP login** (security level 9 or more) using the BBS's own accounts and its lock-out after repeated
   failures. A failed login counts against the same limits as a failed BBS login; a successful one is not
   counted as a BBS call.
4. **Sessions**: a random cookie (HttpOnly, SameSite=Strict, Secure when the proxy reports HTTPS); 30 minutes
   idle or 8 hours in total, whichever comes first; at most 20 at once.
5. **Every change** needs the session's CSRF token in a header and, when the browser sends one, an `Origin`
   that is this very host; only JSON is accepted.
6. The page is plain HTML, CSS and JavaScript served by the program itself under a strict
   Content-Security-Policy (no inline script, nothing from other sites), and it never puts data into the
   page as HTML.
7. Only commands that start with `category`, `board` or `catalog` are accepted, as an argument list: no shell
   is involved anywhere.

Every change is logged to `data/area-admin.log` with who made it and from which address.

## Setting it up (Debian, nginx in front)

1. **A second service.** Copy `debian/abbs-admin.service` and change `User`, `WorkingDirectory`,
   `EnvironmentFile` and the `ReadWritePaths` line to match your BBS service (`systemctl cat abbs` shows
   yours). It must run as the same user as the BBS, because it writes the same database.
2. **Switch it on.** Create the settings file the service reads (for example `/etc/abbs-admin.env`):

   ```
   ADMIN_ENABLE=1
   ADMIN_PORT=3200
   ADMIN_BASE_PATH=/abbsadmin
   ADMIN_UPLOAD_MAX_MB=100
   ```

   (`ADMIN_UPLOAD_MAX_MB` is the largest file the page accepts; `0` switches file upload off.)

   Without `ADMIN_ENABLE=1` the program refuses to start and says why.
3. **nginx.** Add this to the site, above the catch-all `location /` that proxies to the BBS:

   ```
   location ^~ /abbsadmin/ {
       allow 192.168.1.0/24;      # your LAN, and nothing else
       deny all;
       client_max_body_size 110m;  # a little above ADMIN_UPLOAD_MAX_MB (nginx's own default is 1m)
       proxy_request_buffering off; # stream uploads straight through
       proxy_read_timeout 600s;
       proxy_send_timeout 600s;
       proxy_pass http://127.0.0.1:3200;
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-For $remote_addr;
       proxy_set_header X-Forwarded-Proto $scheme;
   }
   location = /abbsadmin { return 301 /abbsadmin/; }
   ```

   `X-Forwarded-For` **must** be set to `$remote_addr` (as above) and `Host` must be passed on: the page
   checks both.
4. `sudo systemctl daemon-reload && sudo systemctl enable --now abbs-admin`, then open
   `https://your-site/abbsadmin/` from a machine on the LAN and log in with the SYSOP handle.

From outside the LAN, use a VPN that puts you on the LAN. (A bare SSH tunnel straight to port 3200 will
not work: the page insists on arriving through the proxy, which supplies the address it checks.)
Do not open it to the internet.

## Using it

Two sections, Message boards and File catalogues. Each category is a box with its areas in a table.

- **Category:** the arrows move it up or down the list callers see; Rename; Remove (its areas are *not*
  deleted - they lose the heading and appear under "Other").
- **Area:** the drop-down moves it into a category; Rename; Levels (who may read and post: 0-9); Describe
  (catalogues); Hide / Show (hidden areas are not shown to callers, and their new posts or files are left out
  of the login new-scan); Remove (only if empty).
- **At the bottom of each section:** add a category, or add a board or catalogue.

Changes show to callers at once; no restart is needed.

**Upload a file:** choose a catalogue, a file, the name callers will see (filled in from the file, editable)
and a one-line description (required, 80 characters at most), then Upload; a percentage shows progress. It is
the same code as `node dist/addFileRun.js`, so the same rules apply: the file is stored under a random name
with no extension, nothing is added unless the whole file arrived and the disk has room (with a 64 MB margin),
and the uploader shown is whoever is logged in. The members' 10 MB limit does not apply; the page's own
limit (default 100 MB) does. Files arrive first in `data/incoming/` and are removed from there as soon as they
are added or refused. A hidden catalogue accepts uploads too. Uploading is not logged by content: the log has
the name, the catalogue and the size.

**Manage files:** pick a catalogue to list its files (newest first; name, description, size, date, uploader,
download count). Rename and Describe use the same rules as the upload (no slash or control characters in a
name, a required one-line description of up to 80 characters); the drop-down moves a file to another catalogue;
Delete removes the listing and the file on disk, and cannot be undone. A file's contents and its random
name on disk never change, and only a name of exactly that random shape is ever deleted from disk.

**Members:** a list of members (A-Z, with a filter box) showing handle, security level, real name, email,
join date and last login (UTC), with a drop-down on each row to change that member's level (0 to 8). Names and
email addresses are shown to the sysop only, as the login privacy notice says, and are never written to the
log; the log records the handle and the old and new level. Guard-rails: you cannot change your own level;
other sysops (level 9 or more) are not changed from the page, and nobody is raised to 9 from it (that stays
a job at the server); erased accounts are not listed; the list stops at 1000 members and says so. A caller who
is online when their level changes may keep the old level until they next log in.

**Erase...** (on each member's row, except yours and other sysops') does what `npm run account-erase` does:
the account is anonymised to `deleted_<id>` and can no longer be logged into, and their real name, email,
addresses, private messages, login records and game records are removed or released; their board posts and
uploaded files stay under the anonymous name unless you tick "Also delete their board posts" (uploaded files
can then be removed under Manage files). The page first shows a PREVIEW of exactly what would change (nothing
is changed by it), and the erase only happens when you type the member's handle; the server checks that too.
It cannot be undone. A member who is logged in at that moment keeps their session until they disconnect. The
log records the handle, the anonymous name and the posts choice, nothing personal.

**Texts** (last section): a text box for each of the News (menu N, and the once-a-day login news), About
this BBS (menu I) and the login disclaimer/privacy notice, plus an optional News shown *only* to callers at
one exact security level (it replaces the general News for them; remove it to go back). It warns when a line
is over 80 characters (the terminal's width). Texts are limited to 8000 characters and 200 lines, cannot be
empty, and have control characters stripped, as everywhere in the BBS. The log records which text was
changed and its size, never the words. The previous text is not kept (the nightly backup has yesterday's).

## Limits of this version

It manages categories, boards, catalogues, file uploads and existing files, member levels, erasing accounts
and the texts. Accounts are created by people registering on the BBS itself (there is deliberately no page for
setting someone's password); changing a password, giving level 9, and the add-file and account-erase tools'
other options are still done at the server. Checks for it: `npm run admin-check` (part of `npm run check-all`).
