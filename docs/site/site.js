// Tugboat Hub's documentation viewer requests the index of pages and source files, then
// reads each Markdown file as it is opened and draws it. Nothing is built ahead of time. See README.md here.

import { marked } from "./vendor/marked.esm.js";

const ROOT = "../../"; // the repository's folder, seen from docs/site/
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v; else if (k === "html") e.innerHTML = v; else if (k in e) e[k] = v; else e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
  return e;
};
/** Put these inside a part of the page, in place of what was there (nothing for null or false). */
const fill = (node, ...kids) => node.replaceChildren(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;
const TEXT = /\.(md|txt|js|mjs|cjs|ts|tsx|jsx|json|css|html|cmd|sh|ps1|py|yml|yaml|toml|service|conf|csv|gitignore|gitattributes|license)$/i;

let index;                 // { title, home, groups, files, repo }
let pages = new Map();     // path -> { path, title, changed, words, group }
let files = new Set();     // every file's path
let folders = new Set();   // every folder's path
const texts = new Map();   // path -> a promise of its text
let current = { path: "", anchor: "" };

const load = (path) => {
  if (!texts.has(path)) {
    texts.set(path, fetch(ROOT + path.split("/").map(encodeURIComponent).join("/")).then((r) => {
      if (!r.ok) throw new Error(`${r.status}`);
      return r.text();
    }));
    texts.get(path).catch(() => texts.delete(path));
  }
  return texts.get(path);
};

// ---- addresses ---------------------------------------------------------------------------------------------------
// A page's address is #/<its path in the repository>, then #<a heading> or #L<a line>: #/docs/ROADMAP.md#the-alpha
const routeTo = (path, anchor = "") => `#/${path.split("/").map(encodeURIComponent).join("/")}${anchor ? `#${encodeURIComponent(anchor)}` : ""}`;
function readRoute() {
  const raw = location.hash.replace(/^#\/?/, "");
  const cut = raw.indexOf("#");
  const dec = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
  return { path: dec(cut < 0 ? raw : raw.slice(0, cut)), anchor: cut < 0 ? "" : dec(raw.slice(cut + 1)) };
}
/** Where a link written in the page at `from` leads: a path in the repository. */
function resolve(from, to) {
  const parts = to.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const p of to.split("/")) {
    if (p === "" || p === ".") continue;
    if (p === "..") parts.pop(); else parts.push(p);
  }
  return parts.join("/");
}
/** The id GitHub gives a heading, so links written for GitHub land here too. */
const slug = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");

// ---- the index and the list of pages ------------------------------------------------------------------------------
async function readIndex() {
  index = await fetch("index.json", { cache: "no-store" }).then((r) => r.json());
  pages = new Map();
  for (const g of index.groups) for (const p of g.pages) pages.set(p.path, { ...p, group: g });
  files = new Set(index.files);
  folders = new Set();
  for (const f of files) for (let d = f; d.includes("/");) { d = d.slice(0, d.lastIndexOf("/")); folders.add(d); }
  drawMap();
  const r = index.repo;
  fill($("repo"),
    el("span", {}, `${[...pages.keys()].length} pages`, r.branch ? ` · ${r.branch}` : "", r.commit ? ` at ${r.commit}` : ""),
    r.github ? el("a", { href: r.github, target: "_blank", rel: "noopener" }, "GitHub") : null,
  );
}
function drawMap() {
  const quietGroup = (g) => Boolean(g.note) || /licen|evidence/i.test(g.title);
  fill($("map"), ...index.groups.map((g) => {
    const here = g.pages.some((p) => p.path === current.path);
    return el("details", { open: here || !quietGroup(g), class: quietGroup(g) ? "quiet-group" : "" },
      el("summary", {}, g.title, el("span", { class: "count" }, String(g.pages.length))),
      g.note ? el("p", { class: "note" }, g.note) : null,
      el("ul", {}, g.pages.map((p) => el("li", {}, el("a", { href: routeTo(p.path), title: p.path, class: p.path === current.path ? "here" : "" }, p.title)))),
    );
  }));
}

// ---- drawing a page -----------------------------------------------------------------------------------------------
marked.use({ gfm: true });

async function show() {
  const { path: asked, anchor } = readRoute();
  let path = asked.replace(/\/$/, "") || index.home;
  current = { path, anchor };
  $("side").classList.remove("open");
  for (const a of $("map").querySelectorAll("a")) a.classList.toggle("here", a.title === path);
  const hereLink = $("map").querySelector("a.here");
  if (hereLink) { hereLink.closest("details").open = true; hereLink.scrollIntoView({ block: "nearest" }); }
  const doc = $("doc");
  try {
    if (anchor === "source" && files.has(path)) await drawSource(doc, path);
    else if (pages.has(path) && path.endsWith(".md")) drawMarkdown(doc, path, await load(path));
    else if (pages.has(path)) drawApplet(doc, path, JSON.parse(await load(path)));
    else if (folders.has(path)) await drawFolder(doc, path);
    else if (files.has(path) && IMAGE.test(path)) drawImage(doc, path);
    else if (files.has(path)) await drawSource(doc, path);
    else drawMissing(doc, path);
  } catch (e) {
    fill(doc, el("h1", {}, "That page didn't load"), el("p", { class: "quiet" }, `${path}: ${e.message}`));
  }
  if (current.path !== path) return; // another page was asked for meanwhile
  const h1 = doc.querySelector("h1");
  document.title = `${h1?.textContent ?? path} · Tugboat Hub`;
  $("where").textContent = pages.get(path)?.group.title ?? "";
  drawOutline();
  drawFoot();
  goToAnchor();
}

function strip(path) {
  const p = pages.get(path), r = index.repo;
  const copy = el("button", { class: "path", type: "button", title: "Copy this path" }, path);
  copy.onclick = () => navigator.clipboard?.writeText(path).then(() => { copy.classList.add("copied"); setTimeout(() => copy.classList.remove("copied"), 900); });
  return el("div", { class: "strip" },
    copy,
    p?.changed ? el("span", {}, `changed ${new Date(`${p.changed}T12:00`).toLocaleDateString("en", { month: "short", day: "numeric", year: "numeric" })}`) : null,
    p?.words > 400 ? el("span", {}, `about ${Math.max(1, Math.round(p.words / 220))} min`) : null,
    pages.has(path) && current.anchor !== "source" ? el("a", { href: routeTo(path, "source") }, "as written") : null,
    r.github ? el("a", { href: `${r.github}/blob/${r.branch}/${path}`, target: "_blank", rel: "noopener" }, "on GitHub") : null,
  );
}

function drawMarkdown(doc, path, text) {
  const body = el("div", { class: "prose", html: marked.parse(text) });
  const note = pages.get(path)?.group.note;
  fill(doc, strip(path), note && /not kept/i.test(note) ? el("p", { class: "banner" }, "Kept for reference. It is not kept up to date, so what it says may have been overtaken.") : null, body);
  // Headings get the ids GitHub would give them, and a link to themselves.
  const seen = new Map();
  for (const h of body.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    const s = slug(h.textContent), n = seen.get(s) ?? 0;
    seen.set(s, n + 1);
    h.id = n ? `${s}-${n}` : s;
    if (h.tagName !== "H1") h.append(el("a", { class: "self", href: routeTo(path, h.id), title: "A link to this part", "aria-label": "A link to this part" }, "#"));
  }
  wire(body, path);
}

/** Make a drawn page's links, pictures and file names work inside the site. */
function wire(body, path) {
  for (const a of body.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href");
    if (a.classList.contains("self")) continue;
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) { a.target = "_blank"; a.rel = "noopener"; a.classList.add("out"); continue; }
    if (href.startsWith("#")) { a.href = routeTo(path, decodeURIComponent(href.slice(1))); continue; }
    const cut = href.indexOf("#");
    let to = cut < 0 ? href : href.slice(0, cut);
    try { to = decodeURIComponent(to); } catch { /* as written */ }
    const target = resolve(path, to), anchor = cut < 0 ? "" : decodeURIComponent(href.slice(cut + 1));
    if (pages.has(target) || files.has(target)) a.href = routeTo(target, anchor);
    else if (folders.has(target) || target === "") a.href = `${routeTo(target)}/`;
    else { a.classList.add("broken"); a.title = `Nothing at ${target}`; a.removeAttribute("href"); }
  }
  for (const img of body.querySelectorAll("img[src]")) {
    const src = img.getAttribute("src");
    if (/^[a-z][a-z0-9+.-]*:/i.test(src) || img.closest(".pictures")) continue;
    const target = resolve(path, decodeURIComponent(src));
    img.src = ROOT + target.split("/").map(encodeURIComponent).join("/");
    img.loading = "lazy";
    if (!img.closest("a")) { const link = el("a", { href: routeTo(target), class: "picture" }); img.replaceWith(link); link.append(img); }
  }
  for (const table of body.querySelectorAll("table")) { const wrap = el("div", { class: "wide" }); table.replaceWith(wrap); wrap.append(table); }
  // Link inline references such as `src/core/main.ts`, `src/kit/`, `AGENTS.md` and `src/core/wall.ts:116`.
  for (const code of body.querySelectorAll("code")) {
    if (code.closest("pre, a")) continue;
    const m = /^([\w.@-]+(?:\/[\w.@ -]+)*)(\/)?(?::(\d+))?$/.exec(code.textContent.trim());
    if (!m || (!m[1].includes("/") && !m[1].includes("."))) continue;
    const hit = [m[1], resolve(path, m[1])].find((p) => files.has(p) || (folders.has(p) && (m[2] || p.includes("/"))));
    if (!hit) continue;
    const link = el("a", { class: "file", href: files.has(hit) ? routeTo(hit, m[3] ? `L${m[3]}` : "") : `${routeTo(hit)}/` });
    code.replaceWith(link);
    link.append(code);
  }
}

async function drawSource(doc, path) {
  if (!TEXT.test(path) && !/(^|\/)[A-Z_]+$/.test(path)) {
    return fill(doc, strip(path), el("h1", {}, path.split("/").pop()), el("p", {}, "This file isn't text. ", el("a", { href: ROOT + path, target: "_blank" }, "Open it by itself.")));
  }
  const text = await load(path);
  const lines = text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
  const many = lines.length > 6000;
  const pre = el("pre", { class: "source" }, el("code", { html: lines.slice(0, 6000).map((l, i) => `<span class="line" id="L${i + 1}"><a href="${routeTo(path, `L${i + 1}`)}">${i + 1}</a>${esc(l) || " "}</span>`).join("") }));
  fill(doc, strip(path), el("h1", { class: "file-name" }, path.split("/").pop()),
    el("p", { class: "quiet" }, `${lines.length} lines`, pages.has(path) ? el("span", {}, " · ", el("a", { href: routeTo(path) }, "read it as a page")) : null, many ? " · the first 6,000 are shown" : ""),
    pre);
}

function drawImage(doc, path) {
  fill(doc, strip(path), el("h1", { class: "file-name" }, path.split("/").pop()), el("p", {}, el("img", { class: "whole", src: ROOT + path, alt: path })));
}

function folderParts(path) {
  const inside = path ? `${path}/` : "";
  const subs = new Set(), own = [];
  for (const f of files) {
    if (!f.startsWith(inside)) continue;
    const rest = f.slice(inside.length);
    if (rest.includes("/")) subs.add(rest.slice(0, rest.indexOf("/"))); else own.push(rest);
  }
  return { inside, subs: [...subs].sort(), own: own.sort((a, b) => a.localeCompare(b, "en", { numeric: true })) };
}
async function drawFolder(doc, path) {
  const { inside, subs, own } = folderParts(path);
  const pictures = own.filter((f) => IMAGE.test(f));
  const up = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  fill(doc,
    el("div", { class: "strip" }, el("span", { class: "path" }, `${path}/`), path ? el("a", { href: up ? `${routeTo(up)}/` : routeTo(index.home) }, "up a folder") : null),
    el("h1", { class: "file-name" }, `${path.split("/").pop()}/`),
    el("ul", { class: "listing" },
      subs.map((s) => el("li", {}, el("a", { href: `${routeTo(inside + s)}/` }, `${s}/`))),
      own.filter((f) => !IMAGE.test(f)).map((f) => el("li", {}, el("a", { href: routeTo(inside + f) }, f), pages.has(inside + f) ? el("span", { class: "quiet" }, ` ${pages.get(inside + f).title}`) : null))),
    pictures.length ? el("div", { class: "pictures" }, pictures.slice(0, 80).map((f) => el("a", { href: routeTo(inside + f), title: f }, el("img", { src: ROOT + inside + f, loading: "lazy", alt: f }), el("span", {}, f)))) : null,
    pictures.length > 80 ? el("p", { class: "quiet" }, `${pictures.length - 80} more pictures are in this folder.`) : null,
  );
  const readme = own.find((f) => /^readme\.md$/i.test(f));
  if (readme && current.path === path) {
    const body = el("div", { class: "prose inner", html: marked.parse(await load(inside + readme)) });
    wire(body, inside + readme);
    doc.append(body);
  }
}

/** An applet's page, made from its own applet.json and the files beside it. */
function drawApplet(doc, path, a) {
  const dir = path.slice(0, path.lastIndexOf("/"));
  const { own, subs } = folderParts(dir);
  const kinds = Object.entries(a.records ?? {});
  const explain = (t) => {
    const optional = t.endsWith("?"), base = optional ? t.slice(0, -1) : t;
    const words = base.startsWith("ref:") ? `one of its ${base.slice(4)} records` : ({ text: "words", number: "a number", date: "a day", moment: "a moment in time", person: "a person", yesno: "yes or no", repeat: "a repeat (every day, some weekdays…)" })[base] ?? base;
    return `${words}${optional ? ", may be left out" : ""}`;
  };
  const checks = [`${dir}/check.e2e.mjs`, `tests/${a.id}.e2e.mjs`].filter((f) => files.has(f));
  const cards = (a.cards ?? []).map((c) => `${dir}/cards/${c}.json`).filter((f) => files.has(f));
  const body = el("div", { class: "prose" },
    el("p", { class: "eyebrow" }, dir.includes("/templates/") ? "Applet template" : "Applet"),
    el("h1", {}, a.name ?? a.id),
    a.launcher?.hint ? el("p", { class: "lead" }, a.launcher.hint) : null,
    el("p", {}, "Its folder is ", el("code", {}, `${dir}/`), ". ", a.phone ? "It opens on the wall and on a phone." : "It opens on the wall only.",
      a.version !== undefined ? ` Version ${a.version} of its saved data.` : ""),
    kinds.length ? el("h2", {}, "What it keeps") : null,
    kinds.length ? el("p", {}, "Each kind of record it saves in the household's data, and what a record holds.") : null,
    kinds.length ? el("table", {}, el("thead", {}, el("tr", {}, el("th", {}, "Kind"), el("th", {}, "Field"), el("th", {}, "Holds"))),
      el("tbody", {}, kinds.flatMap(([kind, fields]) => Object.entries(fields).map(([name, type], i, all) =>
        el("tr", {}, i === 0 ? el("td", { rowSpan: all.length, class: "kind" }, el("code", {}, kind), (a.grownUps ?? []).includes(kind) ? el("span", { class: "tag" }, "grown-ups change it") : null) : null,
          el("td", {}, el("code", {}, name)), el("td", {}, explain(String(type)))))))) : null,
    (a.reads ?? []).length ? el("h2", {}, "What it reads from others") : null,
    (a.reads ?? []).length ? el("ul", {}, a.reads.map((r) => el("li", {}, el("code", {}, r), r.includes(".") ? ` : the ${r.split(".")[1]} records of ${r.split(".")[0]}` : " : the household's people"))) : null,
    cards.length ? el("h2", {}, "Its cards") : null,
    cards.length ? el("ul", {}, cards.map((c) => el("li", {}, el("code", {}, c)))) : null,
    checks.length ? el("h2", {}, "Its check") : null,
    checks.length ? el("ul", {}, checks.map((c) => el("li", {}, el("code", {}, c)))) : null,
    el("h2", {}, "Its files"),
    el("ul", {}, subs.map((s) => el("li", {}, el("code", {}, `${dir}/${s}/`))), own.map((f) => el("li", {}, el("code", {}, `${dir}/${f}`)))),
  );
  fill(doc, strip(path), body);
  for (const h of body.querySelectorAll("h2")) h.id = slug(h.textContent);
  wire(body, path);
}

function drawMissing(doc, path) {
  const word = path.split("/").pop().replace(/\.\w+$/, "").toLowerCase();
  const near = [...pages.values()].filter((p) => p.path.toLowerCase().includes(word) || p.title.toLowerCase().includes(word)).slice(0, 6);
  fill(doc, el("h1", {}, "Nothing is at that address"), el("p", { class: "quiet" }, path),
    near.length ? el("p", {}, "Perhaps one of these:") : null,
    el("ul", {}, near.map((p) => el("li", {}, el("a", { href: routeTo(p.path) }, p.title)))));
}

// ---- around the page: the outline, the foot, getting to a heading ---------------------------------------------------
let spy;
function drawOutline() {
  spy?.disconnect();
  const heads = [...$("doc").querySelectorAll(".prose:not(.inner) h2[id], .prose:not(.inner) h3[id]")];
  if (heads.length < 3) return fill($("outline"), );
  const text = (h) => [...h.childNodes].filter((n) => !n.classList?.contains("self")).map((n) => n.textContent).join("");
  const links = new Map(heads.map((h) => [h, el("a", { href: routeTo(current.path, h.id), class: h.tagName === "H3" ? "sub" : "" }, text(h))]));
  fill($("outline"), el("p", { class: "label" }, "On this page"), ...links.values());
  let waiting = false;
  const mark = () => {
    waiting = false;
    const top = heads.filter((h) => h.getBoundingClientRect().top < 140).pop() ?? heads[0];
    for (const [h, a] of links) a.classList.toggle("here", h === top);
  };
  const onScroll = () => { if (!waiting) { waiting = true; requestAnimationFrame(mark); } };
  addEventListener("scroll", onScroll, { passive: true });
  spy = { disconnect: () => removeEventListener("scroll", onScroll) };
  mark();
}
function drawFoot() {
  const p = pages.get(current.path);
  if (!p) return fill($("foot"), );
  const list = p.group.pages, i = list.findIndex((x) => x.path === p.path);
  const step = (x, word) => x ? el("a", { href: routeTo(x.path), class: word }, el("span", {}, word === "prev" ? "Before, in this group" : "Next, in this group"), x.title) : el("span", {});
  const from = [...(backlinks.get(p.path) ?? [])].filter((x) => x !== p.path && pages.has(x));
  fill($("foot"),
    el("div", { class: "steps" }, step(list[i - 1], "prev"), step(list[i + 1], "next")),
    from.length ? el("div", { class: "from" }, el("p", { class: "label" }, "Pages that link here"), el("ul", {}, from.map((x) => el("li", {}, el("a", { href: routeTo(x) }, pages.get(x).title))))) : null,
  );
}
function goToAnchor() {
  const { anchor } = current;
  const saved = scrolls.get(location.hash);
  for (const l of $("doc").querySelectorAll(".line.at")) l.classList.remove("at");
  const lines = /^L(\d+)(?:-L?(\d+))?$/.exec(anchor);
  if (back && saved !== undefined) { back = false; return scrollTo(0, saved); }
  if (lines) {
    for (let n = Number(lines[1]); n <= Number(lines[2] ?? lines[1]); n++) document.getElementById(`L${n}`)?.classList.add("at");
    return document.getElementById(`L${lines[1]}`)?.scrollIntoView({ block: "center" });
  }
  const target = anchor && anchor !== "source" ? document.getElementById(anchor) ?? document.getElementById(anchor.toLowerCase()) : null;
  if (target) target.scrollIntoView();
  else scrollTo(0, 0);
}
const scrolls = new Map();
let back = false, lastHash = location.hash;
const rememberScroll = () => scrolls.set(lastHash, scrollY);
// Going back or forward returns to where the page was scrolled to.
window.navigation?.addEventListener("navigate", (e) => { back = e.navigationType === "traverse"; });
addEventListener("hashchange", () => { rememberScroll(); lastHash = location.hash; show(); });
// A page is fetched as soon as the pointer rests on a link to it, so opening it is instant.
document.addEventListener("pointerover", (e) => {
  const a = e.target.closest?.("a[href^='#/']");
  if (!a) return;
  const path = decodeURIComponent(a.getAttribute("href").slice(2).split("#")[0]);
  if (pages.has(path)) load(path).catch(() => {});
});

// ---- search ---------------------------------------------------------------------------------------------------------
let sections = null, reading = null;
const backlinks = new Map(); // a page -> the pages that link to it
function readEverything() {
  reading ??= (async () => {
    const all = [...pages.values()], out = [];
    let next = 0;
    const worker = async () => {
      while (next < all.length) {
        const p = all[next++];
        const text = await load(p.path).catch(() => "");
        if (!p.path.endsWith(".md")) { out.push({ page: p, heading: "", anchor: "", text, low: text.toLowerCase() }); continue; }
        const seen = new Map();
        let part = { page: p, heading: "", anchor: "", lines: [] }, fence = false;
        const close = () => { const t = part.lines.join("\n"); out.push({ ...part, text: t, low: t.toLowerCase() }); };
        for (const line of text.split("\n")) {
          if (/^(```|~~~)/.test(line)) fence = !fence;
          const h = !fence && /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
          if (h) {
            close();
            const words = h[2].replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_]/g, "");
            const s = slug(words), n = seen.get(s) ?? 0;
            seen.set(s, n + 1);
            part = { page: p, heading: words, anchor: h[1].length === 1 ? "" : n ? `${s}-${n}` : s, lines: [] };
          } else part.lines.push(line);
          if (!fence) for (const m of line.matchAll(/\]\(\s*<?([^)\s>#]+)[^)]*\)/g)) {
            if (/^[a-z][a-z0-9+.-]*:/i.test(m[1])) continue;
            let to; try { to = resolve(p.path, decodeURIComponent(m[1])); } catch { continue; }
            if (!backlinks.has(to)) backlinks.set(to, new Set());
            backlinks.get(to).add(p.path);
          }
        }
        close();
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    sections = out;
    drawFoot();
  })();
  return reading;
}
function search(q) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const box = $("results");
  if (!terms.length) { box.hidden = true; $("map").hidden = false; return; }
  box.hidden = false; $("map").hidden = true;
  const mark = (s) => terms.reduce((html, t) => html.replace(new RegExp(`(${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})(?![^<]*>)`, "gi"), "<mark>$1</mark>"), esc(s));
  let hits;
  if (sections) {
    hits = sections.map((s) => {
      const head = s.heading.toLowerCase(), title = s.page.title.toLowerCase();
      if (!terms.every((t) => s.low.includes(t) || head.includes(t) || title.includes(t))) return null;
      let score = 0;
      for (const t of terms) score += (head.includes(t) ? 30 : 0) + (title.includes(t) ? 15 : 0) + Math.min(10, s.low.split(t).length - 1);
      if (!terms.some((t) => s.low.includes(t) || head.includes(t))) score -= s.heading ? 40 : 0; // only the page's title matched: its first part is enough
      if (s.page.group.note) score -= 25;
      return { s, score };
    }).filter(Boolean).filter((h) => h.score > 0).sort((a, b) => b.score - a.score).slice(0, 40);
  } else {
    hits = [...pages.values()].filter((p) => terms.every((t) => p.title.toLowerCase().includes(t) || p.path.toLowerCase().includes(t))).map((p) => ({ s: { page: p, heading: "", anchor: "", text: "", low: "" } }));
    readEverything().then(() => { if ($("find").value === q) search(q); });
  }
  const snippet = (s) => {
    const at = Math.max(0, ...terms.map((t) => s.low.indexOf(t)).filter((i) => i >= 0).slice(0, 1));
    const from = Math.max(0, at - 50);
    return (from ? "…" : "") + s.text.slice(from, from + 150).replace(/\s+/g, " ").replace(/[#*`|>]/g, "");
  };
  fill(box,
    el("p", { class: "label" }, sections ? `${hits.length === 40 ? "The best 40" : hits.length} ${hits.length === 1 ? "place" : "places"}` : "Page names (reading every page…)"),
    ...hits.map(({ s }, i) => el("a", { href: routeTo(s.page.path, s.anchor), class: i === 0 ? "first" : "" },
      el("strong", { html: mark(s.heading || s.page.title) }), s.heading ? el("span", { class: "in" }, s.page.title) : null,
      s.text ? el("span", { class: "snip", html: mark(snippet(s)) }) : null)),
    hits.length ? null : el("p", { class: "quiet" }, "Nothing has all of those words."),
  );
}
$("find").addEventListener("input", (e) => search(e.target.value));
$("find").addEventListener("focus", () => readEverything());
$("find").addEventListener("keydown", (e) => {
  const links = [...$("results").querySelectorAll("a")], at = links.findIndex((a) => a.classList.contains("first"));
  if (e.key === "Enter" && links[at]) { location.hash = links[at].getAttribute("href"); e.target.blur(); }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const to = links[Math.max(0, Math.min(links.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))];
    links[at]?.classList.remove("first"); to?.classList.add("first"); to?.scrollIntoView({ block: "nearest" });
  }
  if (e.key === "Escape") { e.target.value = ""; search(""); e.target.blur(); }
});
addEventListener("keydown", (e) => {
  if (e.key === "/" && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) { e.preventDefault(); $("find").focus(); $("find").select(); }
});
$("menu").onclick = () => $("side").classList.toggle("open");

// ---- start, and redraw when a file changes on disk -------------------------------------------------------------------
try {
  await readIndex();
} catch {
  fill($("doc"), el("h1", {}, "The list of pages didn't load"), el("p", {}, "Start the site with ", el("code", {}, "node docs/site/serve.mjs"), " and open the address it prints."));
  throw new Error("no index");
}
await show();
(window.requestIdleCallback ?? setTimeout)(() => readEverything());
try {
  const events = new EventSource("events");
  events.onmessage = async (e) => {
    const changed = JSON.parse(e.data);
    for (const f of changed) texts.delete(f);
    if (changed.some((f) => /\.md$|applet\.json$|map\.json$/.test(f))) { sections = null; reading = null; backlinks.clear(); await readIndex(); }
    const dir = current.path.includes("/") ? current.path.slice(0, current.path.lastIndexOf("/")) : "";
    if (changed.some((f) => f === current.path || f.startsWith(`${folders.has(current.path) ? current.path : dir}/`))) {
      const y = scrollY;
      await show();
      scrollTo(0, y);
    }
  };
  events.onerror = () => { if (events.readyState === EventSource.CLOSED) events.close(); };
} catch { /* a host that only serves files: pages don't redraw by themselves */ }
