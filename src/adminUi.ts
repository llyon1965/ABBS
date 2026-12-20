// The admin page's three files (HTML, CSS, JavaScript) as strings, served by adminApp.ts. They live in the
// compiled program, not in a separate folder, so the deployment package needs no extra files.
//
// Rules the page follows (the Content-Security-Policy would enforce the first two anyway):
//   * no inline script and no inline style: the script and the stylesheet are separate files from this server;
//   * everything the lists show (names, descriptions) is put in the page with textContent, NEVER as HTML,
//     so a board called "<script>" is just text;
//   * the JavaScript below must not contain a backtick or a dollar-brace: it sits inside String.raw.

const escapeAttribute = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function adminHtml(basePath: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>ABBS admin</title>
<link rel="stylesheet" href="admin.css">
</head>
<body data-base="${escapeAttribute(basePath)}">
<header>
<h1>ABBS admin</h1>
<span id="who"></span>
<button id="logout" type="button" hidden>Log out</button>
</header>
<main id="main"><p class="dim">Loading...</p></main>
<p id="msg" role="status"></p>
<footer id="foot"></footer>
<script src="admin.js"></script>
</body>
</html>
`;
}

export const ADMIN_CSS: string = String.raw`
:root { color-scheme: light dark; }
body { font-family: system-ui, "Segoe UI", sans-serif; max-width: 62rem; margin: 0 auto; padding: 1rem; line-height: 1.4; }
header { display: flex; align-items: center; gap: 1rem; border-bottom: 1px solid #8888; margin-bottom: 1rem; }
header h1 { font-size: 1.4rem; margin: 0.4rem 0; flex: 1; }
h2 { margin: 1.6rem 0 0.4rem; }
.dim { opacity: 0.65; font-size: 0.9em; }
.cat { border: 1px solid #8886; border-radius: 6px; margin: 0.7rem 0; padding: 0.5rem 0.7rem; }
.cathead { display: flex; align-items: center; gap: 0.4rem; margin-bottom: 0.4rem; }
.cathead strong { margin-right: auto; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: 0.25rem 0.5rem; border-bottom: 1px solid #8884; vertical-align: top; }
th { font-size: 0.85em; opacity: 0.75; }
tr.is-hidden td { opacity: 0.55; }
.badge { background: #b36b00; color: #fff; border-radius: 3px; font-size: 0.7em; padding: 0 0.35em; margin-left: 0.5em; }
button { cursor: pointer; padding: 0.25rem 0.7rem; }
button.small { padding: 0.1rem 0.45rem; font-size: 0.85em; }
td button { margin-right: 0.25rem; }
.adds { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.6rem; }
input[type=text], input[type=password], select { padding: 0.25rem 0.4rem; }
form.login { display: flex; flex-direction: column; gap: 0.5rem; max-width: 20rem; margin: 2rem auto; }
#msg { min-height: 1.5rem; font-weight: 600; }
#msg.ok { color: #1a7f37; }
#msg.err { color: #c62828; }
textarea { width: 100%; box-sizing: border-box; font-family: ui-monospace, Consolas, monospace; font-size: 0.95em; padding: 0.4rem; }
.warn { color: #b36b00; font-size: 0.9em; }
.textinfo { margin: 0.2rem 0 0.4rem; }
.cathead .dim { margin-right: 0.5rem; }
footer { opacity: 0.6; font-size: 0.85em; margin-top: 2rem; }
`;

export const ADMIN_JS: string = String.raw`
(function () {
  "use strict";
  var base = document.body.getAttribute("data-base");
  var csrf = "";
  var uploadMax = 0;
  var canManageFiles = false;
  var state = null;
  var main = document.getElementById("main");
  var msg = document.getElementById("msg");
  var who = document.getElementById("who");
  var logoutBtn = document.getElementById("logout");
  var foot = document.getElementById("foot");

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function button(label, onclick, cls) {
    var b = el("button", cls || "", label);
    b.type = "button";
    b.addEventListener("click", onclick);
    return b;
  }
  function option(value, label) {
    var o = el("option", "", label);
    o.value = value;
    return o;
  }
  function say(text, bad) {
    msg.textContent = text || "";
    msg.className = text ? (bad ? "err" : "ok") : "";
  }
  function api(method, path, body) {
    var opts = { method: method, credentials: "same-origin", headers: {} };
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    if (method !== "GET") opts.headers["X-CSRF-Token"] = csrf;
    return fetch(base + path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        return { status: r.status, data: data };
      });
    });
  }

  function showLogin(note) {
    who.textContent = "";
    logoutBtn.hidden = true;
    main.textContent = "";
    var form = el("form", "login");
    var h = el("input");
    h.type = "text"; h.placeholder = "SYSOP handle"; h.autocomplete = "username"; h.maxLength = 32;
    var p = el("input");
    p.type = "password"; p.placeholder = "Password"; p.autocomplete = "current-password"; p.maxLength = 72;
    var go = el("button", "", "Log in");
    go.type = "submit";
    form.appendChild(el("h2", "", "Sysop login"));
    form.appendChild(h);
    form.appendChild(p);
    form.appendChild(go);
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      api("POST", "/api/login", { handle: h.value, password: p.value }).then(function (r) {
        p.value = "";
        if (r.status === 200 && r.data.ok) {
          csrf = r.data.csrf;
          uploadMax = r.data.uploadMaxBytes || 0;
          canManageFiles = !!r.data.canManageFiles;
          who.textContent = "Logged in as " + r.data.handle;
          say("");
          load();
        } else {
          say(r.data.error || "Login failed.", true);
        }
      });
    });
    main.appendChild(form);
    say(note || "", !!note);
    h.focus();
  }

  function load() {
    return api("GET", "/api/state").then(function (r) {
      if (r.status === 401) { showLogin("Your session has ended. Please log in again."); return; }
      if (r.status !== 200) { say("Could not load the lists (" + r.status + ").", true); return; }
      state = r.data;
      render();
    });
  }

  function run(commands) {
    return api("POST", "/api/commands", { commands: commands }).then(function (r) {
      if (r.status === 401) { showLogin("Your session has ended. Please log in again."); return; }
      if (r.status !== 200) { say(r.data.error || ("Refused (" + r.status + ")."), true); return; }
      say(r.data.message, !r.data.ok);
      return load();
    });
  }

  function reorder(kind, cats, i, dir) {
    var j = i + dir;
    if (j < 0 || j >= cats.length) return;
    var order = cats.slice();
    var t = order[i]; order[i] = order[j]; order[j] = t;
    run(order.map(function (c, n) { return ["category", "order", kind, String(c.id), String((n + 1) * 10)]; }));
  }

  function areaTable(kind, areas, cats) {
    if (areas.length === 0) return el("p", "dim", "(empty)");
    var noun = kind === "board" ? "board" : "catalogue";
    var t = el("table");
    var hr = el("tr");
    ["ID", "Name", "Read", "Post", kind === "board" ? "Posts" : "Files", "Category", "Actions"].forEach(function (h) {
      hr.appendChild(el("th", "", h));
    });
    t.appendChild(hr);
    areas.forEach(function (a) {
      var id = String(a.id);
      var tr = el("tr", a.hidden ? "is-hidden" : "");
      tr.appendChild(el("td", "", id));
      var nameCell = el("td");
      nameCell.appendChild(el("span", "", a.name));
      if (a.hidden) nameCell.appendChild(el("span", "badge", "HIDDEN"));
      if (a.description) nameCell.appendChild(el("div", "dim", a.description));
      tr.appendChild(nameCell);
      tr.appendChild(el("td", "", String(a.read_level)));
      tr.appendChild(el("td", "", String(a.post_level)));
      tr.appendChild(el("td", "", String(a.count)));

      var sel = el("select");
      sel.appendChild(option("", "(none)"));
      cats.forEach(function (c) { sel.appendChild(option(String(c.id), c.name)); });
      sel.value = a.category_id === null ? "" : String(a.category_id);
      sel.addEventListener("change", function () {
        run([sel.value === "" ? [kind, "move", id, "--none"] : [kind, "move", id, sel.value]]);
      });
      var catCell = el("td");
      catCell.appendChild(sel);
      tr.appendChild(catCell);

      var act = el("td");
      act.appendChild(button("Rename", function () {
        var n = window.prompt("New name for this " + noun + ":", a.name);
        if (n !== null) run([[kind, "rename", id, n]]);
      }, "small"));
      act.appendChild(button("Levels", function () {
        var r = window.prompt("Read level (0-9):", String(a.read_level));
        if (r === null) return;
        var p = window.prompt("Post level (0-9):", String(a.post_level));
        if (p === null) return;
        run([[kind, "levels", id, "--read=" + r.trim(), "--post=" + p.trim()]]);
      }, "small"));
      if (kind === "catalog") {
        act.appendChild(button("Describe", function () {
          var d = window.prompt("Description of this catalogue:", a.description || "");
          if (d !== null) run([["catalog", "describe", id, d]]);
        }, "small"));
      }
      act.appendChild(button(a.hidden ? "Show" : "Hide", function () {
        run([[kind, a.hidden ? "show" : "hide", id]]);
      }, "small"));
      act.appendChild(button("Remove", function () {
        if (window.confirm("Remove the " + noun + " " + JSON.stringify(a.name) + "? Only an empty one can be removed, and this cannot be undone.")) {
          run([[kind, "remove", id]]);
        }
      }, "small"));
      tr.appendChild(act);
      t.appendChild(tr);
    });
    return t;
  }

  function addForms(kind, noun, cats) {
    var wrap = el("div", "adds");
    var c1 = el("input");
    c1.type = "text"; c1.placeholder = "New category name"; c1.maxLength = 40;
    wrap.appendChild(c1);
    wrap.appendChild(button("Add category", function () {
      if (c1.value.trim() === "") return;
      run([["category", "add", kind, c1.value]]);
    }));
    var a1 = el("input");
    a1.type = "text"; a1.placeholder = "New " + noun + " name"; a1.maxLength = 80;
    var sel = el("select");
    sel.appendChild(option("", "(no category)"));
    cats.forEach(function (c) { sel.appendChild(option(String(c.id), c.name)); });
    wrap.appendChild(a1);
    wrap.appendChild(sel);
    wrap.appendChild(button("Add " + noun, function () {
      if (a1.value.trim() === "") return;
      var args = [kind, "add", a1.value];
      if (sel.value !== "") args.push("--category=" + sel.value);
      run([args]);
    }));
    return wrap;
  }

  function section(kind, title, data) {
    var noun = kind === "board" ? "board" : "catalogue";
    var sec = el("section");
    sec.appendChild(el("h2", "", title));
    var cats = data.categories;
    var groups = {};
    var loose = [];
    cats.forEach(function (c) { groups[c.id] = []; });
    data.areas.forEach(function (a) {
      if (a.category_id !== null && groups[a.category_id]) groups[a.category_id].push(a);
      else loose.push(a);
    });
    cats.forEach(function (c, i) {
      var box = el("div", "cat");
      var head = el("div", "cathead");
      head.appendChild(el("strong", "", c.name));
      head.appendChild(button("\u25B2", function () { reorder(kind, cats, i, -1); }, "small"));
      head.appendChild(button("\u25BC", function () { reorder(kind, cats, i, 1); }, "small"));
      head.appendChild(button("Rename", function () {
        var n = window.prompt("New name for this category:", c.name);
        if (n !== null) run([["category", "rename", kind, String(c.id), n]]);
      }, "small"));
      head.appendChild(button("Remove", function () {
        if (window.confirm("Remove the category " + JSON.stringify(c.name) + "? Its " + noun + "s are NOT deleted; they just lose the heading.")) {
          run([["category", "remove", kind, String(c.id)]]);
        }
      }, "small"));
      box.appendChild(head);
      box.appendChild(areaTable(kind, groups[c.id], cats));
      sec.appendChild(box);
    });
    if (loose.length > 0 || cats.length === 0) {
      var box2 = el("div", "cat");
      box2.appendChild(el("div", "cathead", cats.length > 0 ? "No category (listed under \"Other\")" : "No categories yet"));
      box2.appendChild(areaTable(kind, loose, cats));
      sec.appendChild(box2);
    }
    sec.appendChild(addForms(kind, noun, cats));
    return sec;
  }

  // ---- upload a file into a catalogue
  function uploadSection() {
    var sec = el("section");
    sec.appendChild(el("h2", "", "Upload a file"));
    sec.appendChild(el("p", "dim", "Adds a file to a catalogue, shown as uploaded by you. Largest file: " + Math.floor(uploadMax / (1024 * 1024)) + " MB. Callers can download it at once."));
    var catalogs = state.catalogs.areas;
    if (catalogs.length === 0) {
      sec.appendChild(el("p", "dim", "There is no catalogue to put a file in; add one above first."));
      return sec;
    }
    var form = el("div", "adds");
    var sel = el("select");
    catalogs.forEach(function (c) { sel.appendChild(option(String(c.id), c.id + "  " + c.name)); });
    var pick = el("input");
    pick.type = "file";
    var nm = el("input");
    nm.type = "text"; nm.placeholder = "Name callers see (default: the file's own)"; nm.maxLength = 120; nm.size = 32;
    var ds = el("input");
    ds.type = "text"; ds.placeholder = "One-line description (required, up to 80)"; ds.maxLength = 80; ds.size = 44;
    pick.addEventListener("change", function () {
      if (pick.files && pick.files.length > 0) nm.value = pick.files[0].name;
    });
    var go = el("button", "", "Upload");
    go.type = "button";
    go.addEventListener("click", function () {
      if (!pick.files || pick.files.length === 0) { say("Choose a file first.", true); return; }
      var file = pick.files[0];
      if (file.size > uploadMax) { say("That file is " + Math.ceil(file.size / (1024 * 1024)) + " MB; the limit is " + Math.floor(uploadMax / (1024 * 1024)) + " MB.", true); return; }
      if (ds.value.trim() === "") { say("Give the file a description.", true); return; }
      var fd = new FormData();
      fd.append("catalog", sel.value);
      fd.append("description", ds.value);
      fd.append("name", nm.value);
      fd.append("file", file);
      var xhr = new XMLHttpRequest();
      xhr.open("POST", base + "/api/upload");
      xhr.setRequestHeader("X-CSRF-Token", csrf);
      go.disabled = true;
      xhr.upload.onprogress = function (ev) {
        if (ev.lengthComputable) say("Uploading... " + Math.floor((ev.loaded * 100) / ev.total) + "%");
      };
      xhr.onerror = function () { go.disabled = false; say("The upload failed (connection problem).", true); };
      xhr.onload = function () {
        go.disabled = false;
        var data = {};
        try { data = JSON.parse(xhr.responseText); } catch (e) { data = {}; }
        if (xhr.status === 401) { showLogin("Your session has ended. Please log in again."); return; }
        if (xhr.status === 413) { say(data.error || "That file is too large.", true); return; }
        if (xhr.status !== 200) { say(data.error || ("Refused (" + xhr.status + ")."), true); return; }
        say(data.message, !data.ok);
        if (data.ok) load();
      };
      say("Uploading... 0%");
      xhr.send(fd);
    });
    form.appendChild(sel);
    form.appendChild(pick);
    form.appendChild(nm);
    form.appendChild(ds);
    form.appendChild(go);
    sec.appendChild(form);
    return sec;
  }

  // ---- files already in a catalogue: rename, describe, move, delete
  var filesBox = null;
  var filesCatalog = "";

  function kb(bytes) {
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + " MB";
    if (bytes >= 1024) return Math.round(bytes / 1024) + " KB";
    return bytes + " B";
  }

  function filesSection() {
    var sec = el("section");
    sec.appendChild(el("h2", "", "Manage files"));
    var catalogs = state.catalogs.areas;
    if (catalogs.length === 0) {
      sec.appendChild(el("p", "dim", "There are no catalogues."));
      return sec;
    }
    sec.appendChild(el("p", "dim", "Rename, re-describe, move or delete a file that is already in a catalogue. Deleting removes it from the BBS and from the disk and cannot be undone. A file's own contents never change."));
    var sel = el("select");
    catalogs.forEach(function (c) { sel.appendChild(option(String(c.id), c.id + "  " + c.name)); });
    if (filesCatalog !== "") sel.value = filesCatalog;
    filesCatalog = sel.value;
    sec.appendChild(sel);
    var holder = el("div");
    sec.appendChild(holder);
    function show() {
      filesCatalog = sel.value;
      holder.textContent = "";
      api("GET", "/api/files?catalog=" + encodeURIComponent(sel.value)).then(function (r) {
        if (r.status === 401) { showLogin("Your session has ended. Please log in again."); return; }
        if (r.status !== 200) { say("Could not load the files (" + r.status + ").", true); return; }
        drawFiles(holder, r.data, catalogs, show);
      });
    }
    sel.addEventListener("change", show);
    show();
    return sec;
  }

  function drawFiles(holder, data, catalogs, again) {
    holder.textContent = "";
    if (data.files.length === 0) { holder.appendChild(el("p", "dim", "(no files)")); return; }
    holder.appendChild(el("p", "dim", data.truncated ? "Showing the newest " + data.files.length + " of " + data.total + " files." : data.total + " files."));
    var t = el("table");
    var hr = el("tr");
    ["ID", "Name", "Size", "Uploaded", "By", "Downloads", "Catalogue", "Actions"].forEach(function (h) { hr.appendChild(el("th", "", h)); });
    t.appendChild(hr);
    data.files.forEach(function (f) {
      var tr = el("tr");
      tr.appendChild(el("td", "", String(f.id)));
      var nameCell = el("td");
      nameCell.appendChild(el("span", "", f.original_filename));
      nameCell.appendChild(el("div", "dim", f.description));
      tr.appendChild(nameCell);
      tr.appendChild(el("td", "", kb(f.size_bytes)));
      tr.appendChild(el("td", "", (f.uploaded_at || "").slice(0, 10)));
      tr.appendChild(el("td", "", f.uploader_handle || ""));
      tr.appendChild(el("td", "", String(f.download_count)));
      var mv = el("select");
      catalogs.forEach(function (c) { mv.appendChild(option(String(c.id), c.name)); });
      mv.value = filesCatalog;
      mv.addEventListener("change", function () {
        textPost("/api/files/update", { id: f.id, catalog: parseInt(mv.value, 10) }).then(function (d) {
          if (d !== null) { again(); load(); }
        });
      });
      var mvCell = el("td");
      mvCell.appendChild(mv);
      tr.appendChild(mvCell);
      var act = el("td");
      act.appendChild(button("Rename", function () {
        var n = window.prompt("Name callers see:", f.original_filename);
        if (n !== null) textPost("/api/files/update", { id: f.id, name: n }).then(function (d) { if (d !== null) again(); });
      }, "small"));
      act.appendChild(button("Describe", function () {
        var d = window.prompt("One-line description (up to 80 characters):", f.description);
        if (d !== null) textPost("/api/files/update", { id: f.id, description: d }).then(function (x) { if (x !== null) again(); });
      }, "small"));
      act.appendChild(button("Delete", function () {
        if (window.confirm("Delete " + JSON.stringify(f.original_filename) + " from the BBS and the disk? This cannot be undone.")) {
          textPost("/api/files/delete", { id: f.id }).then(function (x) { if (x !== null) { again(); load(); } });
        }
      }, "small"));
      tr.appendChild(act);
      t.appendChild(tr);
    });
    holder.appendChild(t);
  }

  // ---- members and their security levels
  var membersBox = null;
  var members = [];
  var memberNote = "";
  var memberFilter = "";

  function loadMembers() {
    return api("GET", "/api/members").then(function (r) {
      if (r.status === 401) { showLogin("Your session has ended. Please log in again."); return; }
      if (r.status !== 200) { say("Could not load the members (" + r.status + ").", true); return; }
      members = r.data.members;
      memberNote = r.data.truncated ? "Showing the first " + members.length + " of " + r.data.total + " members." : r.data.total + " members.";
      renderMembers();
    });
  }

  var eraseBox = null;

  // Erasing a member: first a PREVIEW from the server of exactly what would change, then the handle must be typed.
  function eraseDialog(m) {
    eraseBox.textContent = "";
    var box = el("div", "cat");
    box.appendChild(el("strong", "", "Erase " + m.handle + "?"));
    box.appendChild(el("p", "dim", "This removes their personal data for good: the account is anonymised and cannot be logged into, their private messages and game records are deleted. It cannot be undone. Their posts and uploads stay under an anonymous name unless you choose otherwise."));
    var del = el("input");
    del.type = "checkbox";
    var lab = el("label");
    lab.appendChild(del);
    lab.appendChild(document.createTextNode(" Also delete their board posts"));
    box.appendChild(lab);
    var list = el("ul");
    box.appendChild(list);
    var typed = el("input");
    typed.type = "text"; typed.placeholder = "Type the handle to confirm"; typed.autocomplete = "off";
    var go = button("Erase permanently", function () {
      textPost("/api/members/erase", { handle: m.handle, deletePosts: del.checked, confirm: true, confirmHandle: typed.value }).then(function (d) {
        if (d && d.ok) { eraseBox.textContent = ""; loadMembers(); }
      });
    });
    go.disabled = true;
    typed.addEventListener("input", function () { go.disabled = typed.value.trim().toLowerCase() !== m.handle.toLowerCase(); });
    function preview() {
      list.textContent = "";
      api("POST", "/api/members/erase", { handle: m.handle, deletePosts: del.checked }).then(function (r) {
        if (r.status === 401) { showLogin("Your session has ended. Please log in again."); return; }
        if (r.status !== 200 || !r.data.ok) { say(r.data.message || r.data.error || "Could not preview that.", true); eraseBox.textContent = ""; return; }
        r.data.steps.forEach(function (s) { list.appendChild(el("li", "", s.count + "  " + s.what)); });
      });
    }
    del.addEventListener("change", preview);
    box.appendChild(typed);
    box.appendChild(go);
    box.appendChild(button("Cancel", function () { eraseBox.textContent = ""; }));
    eraseBox.appendChild(box);
    preview();
  }

  function renderMembers() {
    membersBox.textContent = "";
    membersBox.appendChild(el("h2", "", "Members"));
    membersBox.appendChild(el("p", "dim", "A member's security level decides which boards and catalogues they may read and post to. A caller who is online now may keep the old level until they next log in. Your own level and other sysops' levels are not changed here, and level 9 is only given at the server. Names and email addresses are for your eyes only."));
    eraseBox = el("div");
    membersBox.appendChild(eraseBox);
    var find = el("input");
    find.type = "text"; find.placeholder = "Filter by handle, name or email"; find.size = 34; find.value = memberFilter;
    membersBox.appendChild(find);
    var count = el("span", "dim", "");
    membersBox.appendChild(count);
    var holder = el("div");
    membersBox.appendChild(holder);
    function draw() {
      memberFilter = find.value;
      var q = find.value.trim().toLowerCase();
      holder.textContent = "";
      var shown = members.filter(function (m) {
        return q === "" || (m.handle + " " + (m.real_name || "") + " " + (m.email || "")).toLowerCase().indexOf(q) >= 0;
      });
      count.textContent = "  " + (q === "" ? memberNote : shown.length + " match. " + memberNote);
      var t = el("table");
      var hr = el("tr");
      ["Handle", "Level", "Name", "Email", "Joined", "Last login (UTC)", ""].forEach(function (h) { hr.appendChild(el("th", "", h)); });
      t.appendChild(hr);
      shown.forEach(function (m) {
        var tr = el("tr");
        tr.appendChild(el("td", "", m.handle + (m.self ? "  (you)" : "")));
        var lv = el("td");
        if (m.self || m.level >= 9) {
          lv.textContent = String(m.level) + (m.level >= 9 ? " (sysop)" : "");
        } else {
          var sel = el("select");
          for (var n = 0; n <= 8; n++) sel.appendChild(option(String(n), String(n)));
          sel.value = String(m.level);
          sel.addEventListener("change", function () {
            textPost("/api/members/level", { handle: m.handle, level: parseInt(sel.value, 10) }).then(function (d) {
              if (d === null) return;
              loadMembers();
            });
          });
          lv.appendChild(sel);
        }
        tr.appendChild(lv);
        tr.appendChild(el("td", "", m.real_name || ""));
        tr.appendChild(el("td", "", m.email || ""));
        tr.appendChild(el("td", "", (m.created_at || "").slice(0, 10)));
        tr.appendChild(el("td", "", (m.last_login_at || "").slice(0, 16)));
        var ex = el("td");
        if (!m.self && m.level < 9) ex.appendChild(button("Erase...", function () { eraseDialog(m); }, "small"));
        tr.appendChild(ex);
        t.appendChild(tr);
      });
      holder.appendChild(t);
    }
    find.addEventListener("input", draw);
    draw();
  }

  // ---- the sysop's texts: News, About, disclaimer, and News for one security level
  var textsBox = null;
  var texts = [];
  var pendingKeys = [];

  function overrideLabel(key) {
    return "News for callers at security level " + key.slice(5) + " only (replaces the general News for them)";
  }

  function textPost(path, payload) {
    return api("POST", path, payload).then(function (r) {
      if (r.status === 401) { showLogin("Your session has ended. Please log in again."); return null; }
      if (r.status !== 200) { say(r.data.error || ("Refused (" + r.status + ")."), true); return null; }
      say(r.data.message, !r.data.ok);
      return r.data;
    });
  }

  function loadTexts() {
    return api("GET", "/api/texts").then(function (r) {
      if (r.status === 401) { showLogin("Your session has ended. Please log in again."); return; }
      if (r.status !== 200) { say("Could not load the texts (" + r.status + ").", true); return; }
      texts = r.data.texts;
      renderTexts();
    });
  }

  function textEditor(t, unsaved) {
    var box = el("div", "cat");
    var head = el("div", "cathead");
    head.appendChild(el("strong", "", t.label));
    head.appendChild(el("span", "dim", t.key));
    box.appendChild(head);
    var ta = el("textarea");
    ta.value = t.body;
    ta.rows = Math.min(24, Math.max(6, t.body.split("\n").length + 1));
    ta.maxLength = 8000;
    ta.setAttribute("wrap", "off");
    box.appendChild(ta);
    var info = el("div", "textinfo dim");
    function count() {
      var lines = ta.value.split("\n");
      var longest = 0;
      lines.forEach(function (l) { if (l.length > longest) longest = l.length; });
      var s = ta.value.length + " of 8000 characters, " + lines.length + " of 200 lines, longest line " + longest;
      if (longest > 80) s += " - over 80, so it will wrap on the terminal screen";
      info.textContent = s;
      info.className = longest > 80 ? "textinfo warn" : "textinfo dim";
    }
    ta.addEventListener("input", count);
    count();
    box.appendChild(info);
    var row = el("div", "cathead");
    row.appendChild(button("Save", function () {
      textPost("/api/texts/save", { key: t.key, body: ta.value }).then(function (d) {
        if (d && d.ok) { pendingKeys = pendingKeys.filter(function (k) { return k !== t.key; }); loadTexts(); }
      });
    }));
    row.appendChild(button("Revert", function () { ta.value = t.body; count(); }));
    if (!t.core) {
      row.appendChild(button("Remove", function () {
        if (unsaved) { pendingKeys = pendingKeys.filter(function (k) { return k !== t.key; }); renderTexts(); return; }
        if (!window.confirm("Remove this text? Callers at that level will see the general News again.")) return;
        textPost("/api/texts/remove", { key: t.key }).then(function (d) { if (d && d.ok) loadTexts(); });
      }));
    }
    box.appendChild(row);
    return box;
  }

  function renderTexts() {
    textsBox.textContent = "";
    textsBox.appendChild(el("h2", "", "Texts"));
    textsBox.appendChild(el("p", "dim", "What callers read in the BBS. The terminal is 80 characters wide. Changes show at once; take care, as the old text is not kept (the nightly backup holds yesterday's)."));
    var have = {};
    texts.forEach(function (t) { have[t.key] = true; textsBox.appendChild(textEditor(t, false)); });
    pendingKeys.forEach(function (k) {
      if (!have[k]) { have[k] = true; textsBox.appendChild(textEditor({ key: k, label: overrideLabel(k), body: "", core: false }, true)); }
    });
    var wrap = el("div", "adds");
    var sel = el("select");
    for (var n = 0; n <= 9; n++) { if (!have["news_" + n]) sel.appendChild(option("news_" + n, "Level " + n)); }
    if (sel.options.length > 0) {
      wrap.appendChild(sel);
      wrap.appendChild(button("Add News for one security level", function () {
        pendingKeys.push(sel.value);
        renderTexts();
      }));
      textsBox.appendChild(wrap);
    }
  }

  function render() {
    main.textContent = "";
    logoutBtn.hidden = false;
    main.appendChild(section("board", "Message boards", state.boards));
    main.appendChild(section("catalog", "File catalogues", state.catalogs));
    if (uploadMax > 0) main.appendChild(uploadSection());
    if (canManageFiles) main.appendChild(filesSection());
    membersBox = el("section");
    main.appendChild(membersBox);
    loadMembers();
    textsBox = el("section");
    main.appendChild(textsBox);
    loadTexts();
  }

  logoutBtn.addEventListener("click", function () {
    api("POST", "/api/logout", {}).then(function () {
      csrf = "";
      showLogin("You have been logged out.");
    });
  });

  api("GET", "/api/session").then(function (r) {
    if (r.data.version) foot.textContent = "ABBS " + r.data.version;
    if (r.status === 200 && r.data.loggedIn) {
      csrf = r.data.csrf;
      uploadMax = r.data.uploadMaxBytes || 0;
      canManageFiles = !!r.data.canManageFiles;
      who.textContent = "Logged in as " + r.data.handle;
      load();
    } else {
      showLogin("");
    }
  });
})();
`;
