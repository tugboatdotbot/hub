// The documentation site's small server. It reads the repository as it is on disk: there is no build step and no
// list of pages to keep. See docs/site/README.md.
//
//   node docs/site/serve.mjs            serve the site at http://127.0.0.1:8500/ (this PC only)
//   node docs/site/serve.mjs --port N   another port
//   node docs/site/serve.mjs --check    look for links between pages that lead nowhere, then stop
//   node docs/site/serve.mjs --write    write docs/site/index.json, for a host that only serves files

import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, lstatSync, readFileSync, readdirSync, watch, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = resolve(fileURLToPath(new URL(".", import.meta.url)));
const REPO = resolve(SITE, "..", "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };

const checkout = existsSync(join(REPO, ".git"));
function git(...args) {
  if (!checkout) return "";
  try {
    return execFileSync("git", args, { cwd: REPO, stdio: ["ignore", "pipe", "ignore"], encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch { return ""; }
}

/** "src/kit/**" and "docs/guide/*.md" as a test. `*` stays inside one folder; `**` crosses folders. */
function glob(pattern) {
  const re = pattern.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*\*\/?/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*");
  return new RegExp(`^${re}$`);
}

// ---- what is in the repository --------------------------------------------------------------------------------
// Keep local builds, profiles and links out of the viewer, even after unpacking a source archive.
const viewer = new Set(["docs/site/vendor/marked.esm.js"]);
function sourcePath(path, directory = false) {
  if (path.split("/").some(p => !p || p.startsWith(".") || p === "node_modules" || p === "dist")) return false;
  if (/^(?:build|assets\/(?:source|optimized)|check-output)(?:\/|$)/.test(path)) return false;
  if ((directory || path.includes("/")) && !/^(?:src|docs|assets|graphics|platforms|tools|tests)(?:\/|$)/.test(path)) return false;
  if (directory || path === "LICENSE") return true;
  return /\.(?:md|js|mjs|cjs|ts|css|html|json|java|cs|cmd|ps1|sh|xml|webmanifest|woff2|ttf|jpg|png|svg|wgsl|LICENSE)$/.test(path)
    || /(?:-OFL|-LICENSE|Apache-2\.0|NOTICE)\.txt$/.test(path);
}
function isSourceFile(path) {
  if (!sourcePath(path)) return false;
  let file = REPO, info;
  for (const part of path.split("/")) {
    file = join(file, part);
    info = lstatSync(file, { throwIfNoEntry: false });
    if (!info || info.isSymbolicLink()) return false;
  }
  return info.isFile();
}
function listFiles() {
  const out = git("ls-files", "--cached", "-z");
  if (checkout) {
    if (!out) throw Error("Cannot read the tracked files. Check that Git is installed and the checkout is complete.");
    return out.split("\0").filter(isSourceFile);
  }
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(join(REPO, dir), { withFileTypes: true })) {
      const name = entry.name;
      if (entry.isSymbolicLink()) continue;
      const path = dir ? `${dir}/${name}` : name;
      if (entry.isDirectory() && sourcePath(path, true)) walk(path);
      else if (entry.isFile() && sourcePath(path)) found.push(path);
    }
  };
  walk("");
  return found;
}

/** When each file last changed in Git's history: one pass over the log. */
function lastChanges() {
  const when = new Map();
  let day = "";
  for (const line of git("log", "--format=%x01%cs", "--name-only").split("\n")) {
    if (line.startsWith("\u0001")) day = line.slice(1);
    else if (line && !when.has(line)) when.set(line, day);
  }
  return when;
}

const isPage = (path) => /\.md$/i.test(path) || /(^|\/)applet\.json$/.test(path);
const read = (path) => readFileSync(join(REPO, path), "utf8");

function titleOf(path, text) {
  if (path.endsWith(".json")) { try { return JSON.parse(text).name ?? path; } catch { return path; } }
  const h = /^#\s+(.+?)\s*#*\s*$/m.exec(withoutCode(text));
  return h ? plain(h[1]) : posix.basename(path).replace(/\.md$/i, "");
}
const plain = (s) => s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_]/g, "").trim();
const withoutCode = (text) => text.replace(/^(```|~~~)[\s\S]*?^\1[^\n]*$/gm, (m) => m.replace(/[^\n]/g, " "));

let made = { at: 0, index: null };
/** The site's index: the pages in groups (docs/site/map.json says the order), and every file's path. */
function buildIndex() {
  if (Date.now() - made.at < 1500) return made.index;
  const map = JSON.parse(readFileSync(join(SITE, "map.json"), "utf8"));
  const files = listFiles();
  const hidden = (map.hide ?? []).map(glob);
  const changed = lastChanges();
  const pages = files.filter((f) => isPage(f) && !hidden.some((h) => h.test(f)));
  const taken = new Set();
  const page = (path) => {
    const text = read(path);
    return { path, title: titleOf(path, text), changed: changed.get(path) ?? "", words: text.split(/\s+/).length };
  };
  const groups = map.groups.map((g) => {
    const mine = [];
    for (const pattern of g.pages) {
      const test = glob(pattern);
      for (const p of pages.filter((x) => test.test(x) && !taken.has(x)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }))) { taken.add(p); mine.push(page(p)); }
    }
    return { title: g.title, note: g.note ?? "", pages: mine };
  }).filter((g) => g.pages.length);
  const rest = pages.filter((p) => !taken.has(p)).map(page);
  if (rest.length) groups.push({ title: "Other pages", note: "Not placed in docs/site/map.json yet", pages: rest });
  const remote = git("remote", "get-url", "origin").trim().replace(/\.git$/, "").replace(/^git@github\.com:/, "https://github.com/");
  const index = {
    title: map.title, home: map.home, groups,
    files: files.filter((f) => !hidden.some((h) => h.test(f))),
    repo: {
      branch: git("rev-parse", "--abbrev-ref", "HEAD").trim(),
      commit: git("rev-parse", "--short", "HEAD").trim(),
      github: /^https:\/\/github\.com\//.test(remote) ? remote : "",
    },
    made: new Date().toISOString(),
  };
  made = { at: Date.now(), index };
  return index;
}

// ---- links that lead nowhere ----------------------------------------------------------------------------------
/** The id GitHub gives a heading, which the site gives it too. */
export function slug(heading) {
  return plain(heading).toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
}
function anchorsOf(text) {
  const seen = new Map(), out = new Set();
  for (const m of withoutCode(text).matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
    const s = slug(m[1]), n = seen.get(s) ?? 0;
    seen.set(s, n + 1);
    out.add(n ? `${s}-${n}` : s);
  }
  for (const m of text.matchAll(/<a\s+(?:id|name)="([^"]+)"/g)) out.add(m[1]);
  return out;
}
function checkLinks() {
  const index = buildIndex();
  const files = new Set(index.files), all = new Set(listFiles());
  const folders = new Set();
  for (const f of all) for (let d = posix.dirname(f); d !== "."; d = posix.dirname(d)) folders.add(d);
  const anchors = new Map();
  const bad = [], old = [];
  if (!files.has(index.home)) bad.push("Missing documentation home page " + index.home);
  const kept = new Set(index.groups.filter((g) => /not kept/i.test(g.note)).flatMap((g) => g.pages.map((p) => p.path)));
  let links = 0;
  for (const p of index.groups.flatMap((g) => g.pages).filter((x) => x.path.endsWith(".md"))) {
    const broken = kept.has(p.path) ? old : bad;
    const lines = withoutCode(read(p.path)).replace(/`[^`\n]*`/g, (m) => " ".repeat(m.length)).split("\n");
    lines.forEach((line, i) => {
      const markdown = /\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
      const images = /<img\b[^>]*?\bsrc=["']([^"']+)["']/gi;
      for (const m of [...line.matchAll(markdown), ...line.matchAll(images)]) {
        const href = m[1];
        if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) continue;
        links++;
        const [to, hash] = href.split("#");
        let target = p.path;
        if (to) { try { target = posix.normalize(posix.join(posix.dirname(p.path), decodeURIComponent(to))).replace(/\/$/, ""); } catch { target = to; } }
        const where = `${p.path}:${i + 1}`;
        if (target.startsWith("..")) { broken.push(`${where}  ${href}  (leaves the repository)`); continue; }
        if (!all.has(target) && !folders.has(target)) { broken.push(`${where}  ${href}  (no such file)`); continue; }
        if (hash && /\.md$/i.test(target) && files.has(target)) {
          if (!anchors.has(target)) anchors.set(target, anchorsOf(read(target)));
          if (!anchors.get(target).has(decodeURIComponent(hash).toLowerCase()) && !anchors.get(target).has(decodeURIComponent(hash))) broken.push(`${where}  ${href}  (no heading "${hash}" in ${target})`);
        }
      }
    });
  }
  return { pages: index.groups.reduce((n, g) => n + g.pages.length, 0), links, broken: bad, old };
}

if (flag("check")) {
  const { pages, links, broken, old } = checkLinks();
  for (const b of broken) console.log(b);
  console.log(`${pages} pages, ${links} links between them, ${broken.length} that lead nowhere.`);
  if (old.length) console.log(`(${old.length} more in pages kept for reference, which are not kept up to date: ${old.map((b) => b.split("  ")[0]).join(", ")})`);
  process.exit(broken.length ? 1 : 0);
}
if (flag("write")) {
  writeFileSync(join(SITE, "index.json"), JSON.stringify(buildIndex()));
  console.log("Wrote docs/site/index.json. Serve the repository's folder as files and open docs/site/.");
  process.exit(0);
}

// ---- the server -------------------------------------------------------------------------------------------------
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".md": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".woff2": "font/woff2", ".ico": "image/x-icon", ".pdf": "application/pdf",
};
const listeners = new Set();

const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  let path;
  try { path = decodeURIComponent(url.pathname).replace(/^\/+/, ""); } catch { path = "\0"; }
  const send = (status, type, body) => { res.writeHead(status, { "content-type": type, "cache-control": "no-store" }); res.end(body); };
  if (req.method !== "GET" && req.method !== "HEAD") return send(405, "text/plain", "Only reading.");
  if (path === "" || path === "docs/site") { res.writeHead(302, { location: "/docs/site/" }); return res.end(); }
  if (path === "docs/site/") path = "docs/site/index.html";
  if (path === "docs/site/index.json") return send(200, TYPES[".json"], JSON.stringify(buildIndex()));
  if (path === "docs/site/events") {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    res.write(": hello\n\n");
    listeners.add(res);
    req.on("close", () => listeners.delete(res));
    return;
  }
  // Only files the index lists are served, by their exact path: nothing ignored, nothing outside the repository.
  // (The site's own files are served too, the copied-in reader among them.)
  if (path.split(/[\\/]/).includes("..") || path.includes("\0")) return send(404, "text/plain", "No such file here.");
  const file = resolve(REPO, path);
  if ((!buildIndex().files.includes(path) && !viewer.has(path)) || !isSourceFile(path)) return send(404, "text/plain", "No such file here.");
  res.writeHead(200, { "content-type": TYPES[extname(file).toLowerCase()] ?? "text/plain; charset=utf-8", "cache-control": "no-store" });
  if (req.method === "HEAD") return res.end();
  createReadStream(file).pipe(res);
});

// Tell open pages when a file changes, so a page being written redraws by itself.
let quiet = null;
const changedFiles = new Set();
try {
  watch(REPO, { recursive: true }, (_, name) => {
    if (!name) return;
    const path = String(name).replaceAll("\\", "/");
    if (!sourcePath(path) || (checkout && !made.index?.files.includes(path))) return;
    changedFiles.add(path);
    clearTimeout(quiet);
    quiet = setTimeout(() => {
      made.at = 0;
      const data = JSON.stringify([...changedFiles]);
      changedFiles.clear();
      for (const res of listeners) res.write(`data: ${data}\n\n`);
    }, 200);
  });
} catch { /* no watching on this system: pages still load, they just don't redraw by themselves */ }

const want = Number(option("port", "8500"));
const listen = (port, triesLeft) => {
  server.once("error", (e) => {
    if (e.code === "EADDRINUSE" && triesLeft > 0 && !args.includes("--port")) return listen(port + 1, triesLeft - 1);
    console.error(e.code === "EADDRINUSE" ? `Port ${port} is in use. Try --port with another number.` : e.message);
    process.exit(1);
  });
  server.listen(port, "127.0.0.1", () => {
    const index = buildIndex();
    console.log(`Tugboat Hub documents: http://127.0.0.1:${port}/   (${index.groups.reduce((n, g) => n + g.pages.length, 0)} pages, read from ${REPO})`);
  });
};
listen(want, 10);
