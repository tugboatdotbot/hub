// The widget kit's check. Serves src/kit/ from a small file server of its own on a free port (no brain, no
// database, no painting), opens the gallery in a hidden browser at wall size (1080 x 1920) and phone size
// (390 x 844), and checks the widget kit:
//
//   1. the gallery loads at both sizes with no errors; a picture of each section goes to previews/kit/
//   2. every widget works inside a sealed frame like an applet's
//   3. every touch target meets its layout's size, and no text is under the layout's smallest
//   4. every pair of text and background tokens meets 4.5 to 1
//   5. each widget tells its events once, with the right value
//   6. no color or pixel size is written outside tokens.css (the kit, the applets built on it, the wall's own frame)
//   and: the code a phone scans is right, the older applets' plain parts and the cards keep their look.
//
//   node tests/kit.e2e.mjs

import { createServer } from "node:http";
import { themeCss, tokenDefaults } from "../src/shared/theme.js";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { JPEG, playwright, browserLaunch, OUTPUT } from "./harness.mjs";

const OS = fileURLToPath(new URL("../src", import.meta.url));
const { chromium } = playwright(); // this copy's graphics/node_modules, else the main checkout's: runs in any worktree
const SHOTS = join(OUTPUT, "previews", "kit");
mkdirSync(SHOTS, { recursive: true });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

// ---- a small file server: /kit/, /shell/ and /ext/ as the brain serves them, plus a few test pages ----
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".woff2": "font/woff2", ".ttf": "font/ttf", ".svg": "image/svg+xml" };
// The rules the brain gives an applet's page (src/core/server.ts): its own files only, and no fetching at all.
const APPLET_POLICY = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; frame-ancestors 'self'";
const ROOTS = { kit: join(OS, "kit"), shell: join(OS, "shell"), ext: join(OS, "extensions") };
const PLAIN = `<h2>Heading</h2><h3>Label</h3><p class="muted">Muted</p><button id="b">Plain</button><button class="primary">Primary</button><button class="soft">Soft</button><button class="on">On</button><button disabled>Off</button><div class="row"><span>a</span><span>b</span></div><div class="spread"><span>a</span><span class="time">8:00</span></div><div class="chips"><button>Chip</button></div><p class="error">Wrong</p>`;
// Widgets on a page of their own: the same markup with kit.css, and with only tokens.css and widgets.css (as
// the wall's own page loads them, after its own styles).
const ALONE = `<meadow-pin heading="Grown-ups only"></meadow-pin><meadow-qr text="http://192.168.1.20:8481/"></meadow-qr>
  <meadow-tabs options='["Today","Week"]' value="Week"></meadow-tabs><meadow-people value="p1" none-label="Anyone" people='[{"id":"p1","name":"Mia","color":1},{"id":"p2","name":"Sam","color":2}]'></meadow-people>
  <meadow-empty heading="No chores yet" text="Chores show here." action="Add a chore"></meadow-empty><meadow-checklist group-by="band" items='[{"id":"a","text":"Feed the cat","band":"Morning","note":"Twice"}]'></meadow-checklist>
  <meadow-day value="2026-12-30" min="2026-12-11"></meadow-day><meadow-time value="16:00"></meadow-time><meadow-repeat></meadow-repeat><meadow-notice tone="wrong">Couldn't reach it.</meadow-notice>
  <meadow-stars value="3" of="10" label="Movie night"></meadow-stars><meadow-field label="Add"></meadow-field><meadow-week start="2026-12-11"></meadow-week>
  <meadow-agenda now="0" days='[{"day":"2026-12-11","events":[{"id":"e","title":"Soccer","start":"16:00","who":"p2"}]}]'></meadow-agenda>
  <meadow-swatches value="2"></meadow-swatches><meadow-progress value="2" of="5"></meadow-progress>
  <meadow-sheet open heading="Who did it?" eyebrow="Bins out"><p class="quiet">Pick one.</p><button slot="actions" data-close>Cancel</button><button slot="actions" class="primary" data-close>Save</button></meadow-sheet>
  <script type="module" src="/kit/kit.js"></script>`;
// The card parts as the wall's own stylesheet drew them before they moved into the kit (src/shell/shell.css at v0.0).
// Kept here so the check can still say "every part measures what it did".
const OLD_CARD_PARTS = `
.card .eyebrow { font-size: 22px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color: var(--accent); }
.card .title { margin-top: 8px; font: 400 64px/1.05 Georgia, "DM Serif Text", serif; letter-spacing: -.035em; color: #1d3126; text-wrap: balance; }
.card .title.large { font-size: 76px; }
.card .detail { margin-top: 10px; font-size: 31px; line-height: 1.3; color: #4a5b50; }
.card .detail.quiet { font-size: 24px; color: #7b857c; }
.card .big { margin-top: 6px; font: 400 120px/1 Georgia, serif; letter-spacing: -.04em; font-variant-numeric: tabular-nums lining-nums; }
.card .drawing { margin-top: 14px; border-radius: 16px; background: repeating-linear-gradient(#faf3dd 0 62px, #eadfbf 62px 64px); }
.card .drawing svg { display: block; width: 100%; height: auto; max-height: 520px; }
.card .rows { margin-top: 8px; }
.card .row { display: flex; justify-content: space-between; align-items: baseline; gap: 20px; padding: 12px 0; border-top: 2px solid #e2e1d4; }
.card .row:first-child { border-top: 0; }
.card .row .label { font-size: 36px; font-weight: 600; }
.card .row .right { font: 400 60px/1 Georgia, serif; font-variant-numeric: tabular-nums lining-nums; letter-spacing: -.03em; }
.card .row.due .right { color: #9a3a10; }
.card .bars { margin-top: 22px; }
.card .bars .cols { display: flex; align-items: flex-end; gap: 8px; height: 96px; }
.card .bars .col { flex: 1; display: flex; flex-direction: column; justify-content: flex-end; height: 100%; }
.card .bars .bar { min-height: 4px; border-radius: 6px 6px 2px 2px; background: #9db6c9; }
.card .bars .bar.wet { background: #3d6a8a; }
.card .bars .labels { display: flex; gap: 8px; margin-top: 8px; font-size: 20px; color: #7b857c; }
.card .bars .labels span { flex: 1; white-space: nowrap; }
.card .bars .caption { margin-top: 4px; font-size: 20px; color: #7b857c; }
.card .actions { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 28px; }
.card .actions button {
  min-height: 80px; padding: 0 36px; border-radius: 20px;
  border: 2px solid #c9cbbd; background: transparent; font-size: 30px; font-weight: 600;
}
.card .actions button.primary { background: #2d503c; color: #fffdf1; border-color: transparent; }
.card .actions button:disabled { opacity: .5; }
`;
const PAGES = {
  "/widgets-kit.html": () => `<!doctype html><meta charset="utf-8"><html data-layout="wall"><link rel="stylesheet" href="/kit/kit.css"><body>${ALONE}`,
  "/widgets-alone.html": () => `<!doctype html><meta charset="utf-8"><html data-layout="wall"><link rel="stylesheet" href="/shell/shell.css"><link rel="stylesheet" href="/kit/tokens.css"><link rel="stylesheet" href="/kit/widgets.css"><body style="overflow:auto">${ALONE}`,
  // The gallery inside a frame sealed like an applet's.
  "/sealed.html": () => `<!doctype html><meta charset="utf-8"><title>sealed</title><body style="margin:0"><iframe id="f" sandbox="allow-scripts" src="/kit/gallery.html?sealed=1&layout=wall" style="border:0;width:1080px;height:1920px"></iframe>`,
  // The plain parts as the first three applets use them: with today's applet.css, and with the kit in its place.
  "/plain-old.html": () => `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/shell/applet.css"><body>${PLAIN}`,
  "/plain-kit.html": () => `<!doctype html><meta charset="utf-8"><html data-layout="wall"><link rel="stylesheet" href="/kit/kit.css"><body>${PLAIN}`,
  // Cards: with the styles the wall had before the kit (above), and with the kit's card parts loaded after the wall's own.
  // The wall's own stylesheet takes its values from tokens.css, so both load it.
  "/cards-old.html": () => `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/shell/shell.css"><link rel="stylesheet" href="/kit/tokens.css"><style>${OLD_CARD_PARTS}</style><body><div id="cards"></div><script type="module" src="/cards-probe.js"></script>`,
  "/cards-kit.html": () => `<!doctype html><meta charset="utf-8"><html data-layout="wall"><link rel="stylesheet" href="/shell/shell.css"><link rel="stylesheet" href="/kit/tokens.css"><link rel="stylesheet" href="/kit/cards.css"><body><div id="cards"></div><script type="module" src="/cards-probe.js"></script>`,
  // The keyboard and a sheet: things behind it, a button that opens it, and a second sheet opened from the first.
  "/sheet-keys.html": () => `<!doctype html><meta charset="utf-8"><html data-layout="wall"><link rel="stylesheet" href="/kit/kit.css"><body>
    <button id="behind-a" type="button">Behind</button><input id="behind-b" aria-label="Behind"><button id="open" type="button">Open the sheet</button>
    <meadow-sheet id="first" heading="Who did it?"><button id="inside" type="button">Mia</button><button id="next" type="button">More</button>
      <button slot="actions" id="cancel" data-close>Cancel</button><button slot="actions" class="primary">Save</button></meadow-sheet>
    <meadow-sheet id="second" heading="More"><button type="button">Sam</button></meadow-sheet>
    <script type="module" src="/sheet-keys.js"></script>`,
  "/sheet-keys.js": () => `import "/kit/kit.js";
    const first = document.getElementById("first"), second = document.getElementById("second");
    window.__told = [];
    for (const s of [first, second]) s.addEventListener("close", (e) => window.__told.push(s.id + ":" + e.detail.reason));
    document.getElementById("open").onclick = () => first.show();
    document.getElementById("next").onclick = () => { second.show(); first.close(); };
    await customElements.whenDefined("meadow-sheet");
    window.__ready = true;`,
  "/sheet-keys-sealed.html": () => `<!doctype html><meta charset="utf-8"><body style="margin:0"><iframe id="f" sandbox="allow-scripts" src="/sheet-keys.html" style="border:0;width:1080px;height:1920px"></iframe>`,
  "/cards-probe.js": () => `import { renderCard } from "/shell/cards.js";
    const card = { id: "probe", calls: ["x.y"], opens: [], layout: [
      { part: "eyebrow", text: "Chores" }, { part: "title", text: "{{title}}" }, { part: "title", size: "large", text: "Large" }, { part: "detail", text: "Detail" },
      { part: "detail", tone: "quiet", text: "Quiet" }, { part: "big", text: "12" }, { part: "drawing", from: "strokes" }, { part: "rows", from: "rows", text: "{{text}}", right: "{{right}}" },
      { part: "bars", from: "hours", value: "v", label: "{{l}}", caption: "Chance of rain" }, { part: "actions", items: [{ label: "Plain", call: "x.y" }, { label: "Main", call: "x.y", primary: true }] }] };
    const data = { title: "After school", strokes: [{ pts: [[.1, .1], [.5, .5], [.9, .2]], w: .01 }], hours: [{ v: 20, l: "1" }, { v: 70, l: "2" }, { v: 40, l: "3" }],
      rows: [{ text: "Pasta", right: "8:00" }, { text: "Eggs", right: "0:00", due: true }, { who: "p2", text: "Sam · 2 left" }, { who: "gone", text: "Somebody · 1 left" }] };
    document.getElementById("cards").append(renderCard(card, data, Date.now(), () => {}, [{ id: "p1", name: "Mia", color: 1 }, { id: "p2", name: "Sam", color: 2 }]));
    window.__ready = true;`,
};
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const path = decodeURIComponent(url.pathname);
  const sealed = url.searchParams.has("sealed");
  if (path === "/favicon.ico") { res.writeHead(204); return res.end(); }
  if (PAGES[path]) { res.writeHead(200, { "Content-Type": MIME[extname(path)], "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" }); return res.end(PAGES[path]()); }
  // The household's colors and type: the brain makes this one (src/shared/theme.js); the gallery is drawn in Meadow's own.
  if (path === "/kit/theme.css") {
    res.writeHead(200, { "Content-Type": MIME[".css"], "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
    return res.end(themeCss(null, tokenDefaults(readFileSync(resolve(ROOTS.kit, "tokens.css"), "utf8"))));
  }
  const m = path.match(/^\/(kit|shell|ext)\/(.+)$/);
  const base = m && ROOTS[m[1]], full = m && resolve(base, m[2]);
  if (!m || !full.startsWith(base + sep) || !existsSync(full) || !statSync(full).isFile()) { res.writeHead(404); return res.end("Not found"); }
  const headers = { "Content-Type": MIME[extname(full)] ?? "application/octet-stream", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff" };
  if (sealed && full.endsWith(".html")) headers["Content-Security-Policy"] = APPLET_POLICY;
  res.writeHead(200, headers);
  res.end(readFileSync(full));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const BASE = `http://127.0.0.1:${server.address().port}`;

// ---- helpers that run in the page ----
/** Touch targets under the layout's size and text under its smallest, inside the gallery. */
function measure({ target, text }) {
  const seen = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const say = (e) => `${e.tagName.toLowerCase()}${e.className && typeof e.className === "string" ? "." + e.className.trim().replace(/\s+/g, ".") : ""} in ${e.closest(".g")?.id ?? "?"} "${(e.textContent ?? "").trim().slice(0, 24)}"`;
  const small = [], tiny = [];
  let targets = 0, texts = 0;
  for (const e of document.querySelectorAll("#gallery button, #gallery input, #gallery a[href], #gallery select, #gallery textarea")) {
    if (!seen(e) || e.closest("meadow-sheet:not(.shown)")) continue;
    targets++;
    const r = e.getBoundingClientRect();
    if (r.height < target - 0.5) small.push(`${say(e)} is ${Math.round(r.height)} high`);
  }
  const walk = document.createTreeWalker(document.getElementById("gallery"), NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const e = n.parentElement;
    if (!n.textContent.trim() || !seen(e) || e.closest(".sr, meadow-sheet:not(.shown)")) continue;
    texts++;
    const size = parseFloat(getComputedStyle(e).fontSize);
    if (size < text - 0.01) tiny.push(`${say(e)} is ${size}px`);
  }
  // Nothing may stick out of the page sideways: a long name or forty things must still fit.
  const wide = [...document.querySelectorAll("#gallery *")].filter((e) => seen(e) && e.getBoundingClientRect().right > document.documentElement.clientWidth + 1 && !e.closest(".g-screen")).slice(0, 5).map(say);
  return { targets, texts, small, tiny, wide };
}

const errorsOf = (page) => { const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); }); return errors; };
const told = (page) => page.evaluate(() => window.__gallery.told.map((t) => ({ tag: t.tag, type: t.type, detail: JSON.parse(JSON.stringify(t.detail ?? null, (k, v) => (k === "item" || k === "event" || k === "events" ? undefined : v))) })));
/** Do something, and give back what the widgets told the page because of it. */
async function after(page, act) { const n = (await told(page)).length; await act(); await page.waitForTimeout(30); return (await told(page)).slice(n); }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const one = (list, type, detail) => list.length === 1 && list[0].type === type && same(list[0].detail, detail);

const TAGS = ["meadow-person", "meadow-people", "meadow-tabs", "meadow-checklist", "meadow-agenda", "meadow-week", "meadow-month", "meadow-progress", "meadow-sheet", "meadow-field",
  "meadow-day", "meadow-time", "meadow-repeat", "meadow-swatches", "meadow-empty", "meadow-notice", "meadow-stars", "meadow-qr", "meadow-pin"];

const browser = await chromium.launch(browserLaunch([], { full: true }));
const shots = [];
try {
  // ================= 1 and 3: the gallery at both sizes =================
  const sizes = {
    wall: { ctx: { viewport: { width: 1080, height: 1920 } }, target: 92, text: 26 },
    phone: { ctx: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, target: 48, text: 15 },
  };
  const pages = {};
  for (const [layout, size] of Object.entries(sizes)) {
    const ctx = await browser.newContext(size.ctx);
    const page = pages[layout] = await ctx.newPage();
    const errors = errorsOf(page);
    await page.goto(`${BASE}/kit/gallery.html?layout=${layout}`);
    const ready = await page.waitForFunction(() => window.__gallery?.ready, null, { timeout: 15_000 }).then(() => true, () => false);
    await page.evaluate(() => document.fonts.ready);
    const state = await page.evaluate((tags) => ({ layout: document.documentElement.dataset.layout, sections: document.querySelectorAll("#gallery .g").length, missing: tags.filter((t) => !customElements.get(t) || !document.querySelector(t)) }), TAGS);
    check(`${layout}: the gallery loads with no errors`, ready && errors.length === 0 && state.layout === layout, errors.slice(0, 3).join(" | ") || `${state.sections} sections`);
    check(`${layout}: all nineteen widgets are defined and shown`, state.missing.length === 0, state.missing.join(", ") || `${TAGS.length} widgets`);

    const m = await page.evaluate(measure, size);
    check(`${layout}: every touch target is at least ${size.target} px high`, m.targets > 100 && m.small.length === 0, m.small.slice(0, 4).join(" | ") || `${m.targets} targets`);
    check(`${layout}: no text is under ${size.text} px`, m.texts > 200 && m.tiny.length === 0, m.tiny.slice(0, 4).join(" | ") || `${m.texts} pieces of text`);
    check(`${layout}: nothing sticks out of the page, long names and forty things included`, m.wide.length === 0, m.wide.join(" | "));
    pages[layout].errors = errors;
  }

  // Within a child's reach: on the wall, a whole screen keeps everything to tap in the lower two thirds.
  const reach = await pages.wall.evaluate(() => ["screen-chores", "screen-empty"].map((id) => {
    const box = document.getElementById(id), r = box.getBoundingClientRect();
    const line = r.top + r.height * (490 / 1770); // one third down a 1920 wall; the panel starts 150 down
    const taps = [...box.querySelectorAll("button, input")].filter((e) => e.getBoundingClientRect().height > 0);
    const high = taps.filter((e) => e.getBoundingClientRect().top < line - 1);
    const tabs = box.querySelector("meadow-tabs, .foot button")?.getBoundingClientRect();
    return { id, taps: taps.length, high: high.length, tabsLow: tabs ? tabs.bottom > r.bottom - r.height * 0.1 : false, headBottom: Math.round(box.querySelector("header").getBoundingClientRect().bottom - r.top), line: Math.round(line - r.top) };
  }));
  check("wall: on a whole screen everything to tap is in the lower two thirds, tabs and the main action at the bottom", reach.every((s) => s.taps > 0 && s.high === 0 && s.tabsLow), JSON.stringify(reach));
  const phoneTabs = await pages.phone.evaluate(() => { const box = document.getElementById("screen-chores"); return box.querySelector("meadow-tabs").getBoundingClientRect().top < box.querySelector("main").getBoundingClientRect().top; });
  check("phone: on a whole screen the tabs sit under the heading", phoneTabs);

  // ================= 5: what each widget tells you =================
  const wall = pages.wall, phone = pages.phone;
  const T = await wall.evaluate(() => window.MeadowKit.today());
  let got;

  got = await after(wall, () => wall.click("#check-one .tick"));
  check("ticking tells toggle once, and the row changes at once", one(got, "toggle", { id: "a", done: true }) && await wall.locator("#check-one .tick-row.done").count() === 1, JSON.stringify(got));
  got = await after(wall, () => wall.click("#check-one .tick"));
  check("ticking again unticks, once", one(got, "toggle", { id: "a", done: false }), JSON.stringify(got));
  got = await after(wall, () => wall.click("#check-open .tick-row[data-id=s1] .more"));
  const got2 = await after(wall, () => wall.click("#check-open .tick-row[data-id=s1] .tick"));
  check("with tap=\"open\" the words tell open and the box tells toggle", one(got, "open", { id: "s1" }) && one(got2, "toggle", { id: "s1", done: true }), JSON.stringify([got, got2]));
  got = await after(wall, () => wall.click("#check-open .tick-row[data-id=s4] .tick", { force: true }).catch(() => {}));
  check("a thing that can't be ticked tells nothing", got.length === 0, JSON.stringify(got));
  const count = async () => (await wall.locator("#check-grouped .by-who").first().locator(".who-head .count").textContent()).trim();
  const before = await count();
  await wall.click("#check-grouped .tick-row[data-id=c4] .tick");
  check("a person's count follows the ticks", before === "3 of 5" && await count() === "4 of 5", `${before} → ${await count()}`);

  got = await after(wall, () => wall.click("#tabs button:has-text('Month')"));
  const again = await after(wall, () => wall.click("#tabs button:has-text('Month')"));
  check("tabs tell change with the new view, and nothing when it's the same", one(got, "change", { value: "month" }) && again.length === 0, JSON.stringify([got, again]));

  const month = T.slice(0, 7);
  const [y, mo] = month.split("-").map(Number);
  const nextMonth = `${mo === 12 ? y + 1 : y}-${String(mo === 12 ? 1 : mo + 1).padStart(2, "0")}`;
  got = await after(wall, () => wall.click("#month .turns button:last-child"));
  check("turning the month tells turn with the month", one(got, "turn", { month: nextMonth }) && await wall.locator("#month").getAttribute("month") === nextMonth, JSON.stringify(got));
  got = await after(wall, () => wall.locator("#month .date").nth(14).click());
  check("touching a date tells pick-day with the day", one(got, "pick-day", { day: `${nextMonth}-15` }), JSON.stringify(got));
  await wall.click("#month .turns button:first-child");

  got = await after(wall, () => wall.click("#people-four .who:has-text('Dad')"));
  check("picking a person tells change with their id", one(got, "change", { value: "p3" }), JSON.stringify(got));
  got = await after(wall, () => wall.click("#people-eight .who:has-text('Sam')"));
  check("picking several tells change with all of them", one(got, "change", { value: ["p1", "p5", "p2"] }), JSON.stringify(got));
  got = await after(wall, () => wall.click("#people-eight .who:has-text('Anyone')"));
  check("Anyone clears the choice", one(got, "change", { value: [] }), JSON.stringify(got));

  got = await after(wall, () => wall.locator("#swatches .swatch").nth(6).click());
  check("a color tells change with its place", one(got, "change", { value: 7 }), JSON.stringify(got));
  got = await after(wall, () => wall.click("#day .chips button:has-text('Today')"));
  check("a day tells change with the day", one(got, "change", { value: T }), JSON.stringify(got));
  const times = [];
  for (const sel of ["#time .hours button:text-is('5')", "#time .minutes button:text-is(':30')", "#time .halves button:text-is('AM')"]) times.push(...await after(wall, () => wall.click(sel)));
  check("a time tells change in 24-hour form", same(times.map((t) => t.detail.value), ["17:00", "17:30", "05:30"]) && (await wall.locator("#time .now").textContent()) === "5:30 AM", JSON.stringify(times.map((t) => t.detail.value)));
  const reps = [];
  for (const word of ["Every day", "Weekdays", "Monthly", "Never"]) reps.push(...await after(wall, () => wall.click(`#repeat .kinds button:text-is('${word}')`)));
  check("a repeat tells change with a rule the brain keeps", same(reps.map((r) => r.detail.value), [{ every: "day" }, { every: "week", on: ["mon", "tue", "wed", "thu", "fri"] }, { every: "month", day: Number(T.slice(8)) }, null]), JSON.stringify(reps.map((r) => r.detail.value)));
  await wall.click("#repeat .kinds button:text-is('Chosen days')");
  got = await after(wall, () => wall.click("#repeat .days button[aria-pressed=false] >> nth=0"));
  check("chosen days adds a day to the rule", got.length === 1 && got[0].detail.value.every === "week" && got[0].detail.value.on.length === 2, JSON.stringify(got));

  got = await after(wall, () => wall.click("#empty button"));
  check("an empty screen's button tells action", got.length === 1 && got[0].type === "action", JSON.stringify(got));
  got = await after(wall, () => wall.click("#agenda .event:has-text('Soccer')"));
  check("an event tells open with its id", got.length === 1 && got[0].type === "open" && got[0].detail.id === "e2", JSON.stringify(got));
  check("what's over is drawn quieter", await wall.locator("#agenda .event.over").count() === 1 && await wall.locator("#agenda .event.over:has-text('Dentist')").count() === 1);
  got = await after(wall, () => wall.locator("#week .week-day").nth(3).click());
  check("a day of the week tells pick-day", got.length === 1 && got[0].type === "pick-day" && got[0].detail.day > T, JSON.stringify(got));

  got = [];
  for (const d of "1234") got.push(...await after(wall, () => wall.click(`#pin .key:text-is('${d}')`)));
  check("the PIN pad tells enter once, after the fourth digit, and shows dots", one(got, "enter", { pin: "1234" }) && await wall.locator("#pin .dot.full").count() === 4 && !(await wall.locator("#pin").innerText()).includes("1234"), JSON.stringify(got));
  await wall.evaluate(() => document.getElementById("pin").wrong());
  check("a wrong PIN says so in words and starts over", await wall.locator("#pin .dot.full").count() === 0 && /Try again/.test(await wall.locator("#pin .error").textContent()));

  // The sheet: its buttons, a tap outside, and Back.
  const shown = () => wall.evaluate(() => document.getElementById("sheet").classList.contains("shown"));
  got = await after(wall, () => wall.click("#sheet .actions button:has-text('Cancel')"));
  check("a sheet closes on its button and tells close", one(got, "close", { reason: "button" }) && !(await shown()), JSON.stringify(got));
  await wall.evaluate(() => document.getElementById("sheet").show());
  got = await after(wall, () => wall.evaluate(() => window.dispatchEvent(new Event("meadow-back", { cancelable: true }))));
  check("a sheet closes on Back", one(got, "close", { reason: "back" }) && !(await shown()), JSON.stringify(got));
  await wall.evaluate(() => document.getElementById("sheet").show());
  got = await after(wall, () => wall.evaluate(() => document.querySelector("#sheet .shade").click()));
  check("a sheet closes on a tap outside it", one(got, "close", { reason: "outside" }), JSON.stringify(got));
  await wall.evaluate(() => document.getElementById("sheet").show());

  // The keyboard with a sheet open: it stays inside, and on closing it goes back to the button that opened it.
  // (Found by the Web Awesome trial, research_notes/web-awesome-trial.md.) On a page, and sealed like an applet.
  for (const [where, path] of [["on a page", "/sheet-keys.html"], ["sealed", "/sheet-keys-sealed.html"]]) {
    const kp = await (await browser.newContext({ viewport: { width: 1080, height: 1920 } })).newPage();
    await kp.goto(BASE + path);
    let f = kp.mainFrame();
    if (path.includes("sealed")) { await kp.waitForFunction(() => document.getElementById("f")?.contentWindow); f = (await (await kp.$("#f")).contentFrame()); }
    await f.waitForFunction(() => window.__ready, null, { timeout: 15_000 });
    const where2 = () => f.evaluate(() => { const a = document.activeElement; return !a || a === document.body ? "nowhere" : a.closest("meadow-sheet") ? `in ${a.closest("meadow-sheet").id}` : a.id || a.tagName.toLowerCase(); });
    const settle = () => kp.waitForTimeout(300);
    if (!path.includes("sealed")) {
      // Shown by a script before anyone has tapped (as when the brain's answer comes): it holds the keyboard from the first key.
      await f.evaluate(() => document.getElementById("first").show()); await settle();
      const early = new Set();
      for (let i = 0; i < 8; i++) { await kp.keyboard.press("Tab"); early.add(await where2()); }
      await kp.keyboard.press("Escape"); await settle();
      const closed = await f.evaluate(() => !document.getElementById("first").open && window.__told.splice(0).join(" "));
      check("a sheet shown before any tap holds the keyboard from the first key, and Escape still closes it", [...early].every((x) => x.startsWith("in ") || x === "nowhere") && early.has("in first") && closed === "first:escape", `reached ${[...early].join(", ")}; told ${closed}`);
    }
    await f.click("#open"); await settle();
    const movedIn = await where2();
    const seen = new Set();
    for (let i = 0; i < 12; i++) { await kp.keyboard.press("Tab"); seen.add(await where2()); }
    for (let i = 0; i < 6; i++) { await kp.keyboard.press("Shift+Tab"); seen.add(await where2()); }
    const outside = [...seen].filter((x) => !x.startsWith("in ") && x !== "nowhere");
    check(`${where}: with a sheet open the keyboard stays inside it and can't reach the page behind`, movedIn === "in first" && outside.length === 0 && seen.has("in first"), `moved in: ${movedIn}; reached ${[...seen].join(", ")}`);
    await kp.keyboard.press("Escape"); await settle();
    const afterEscape = await where2();
    await f.click("#open"); await settle();
    await f.click("#cancel"); await settle();
    const afterCancel = await where2();
    await f.click("#open"); await settle();
    await f.click("#next"); await settle();
    const inSecond = await where2();
    await kp.keyboard.press("Escape"); await settle();
    const afterChain = await where2();
    const told = await f.evaluate(() => window.__told);
    check(`${where}: when a sheet closes the keyboard goes back to the button that opened it (Escape, Cancel, and a sheet opened from a sheet)`,
      afterEscape === "open" && afterCancel === "open" && inSecond === "in second" && afterChain === "open" && same(told, ["first:escape", "first:button", "first:button", "second:escape"]),
      `after Escape ${afterEscape}, after Cancel ${afterCancel}, second sheet ${inSecond}, after it ${afterChain}; told ${told.join(" ")}`);
    await kp.context().close();
  }

  // Typing: only on a phone.
  const fieldSays = (await wall.locator("#field").innerText()).replace(/\s+/g, " ");
  check("on the wall a field offers no typing: it says to type on a phone and has a Connect a phone button, never a bare address", await wall.locator("#field input").count() === 0 && /To type, open Meadow on a phone/.test(fieldSays) && await wall.locator("#field meadow-connect button", { hasText: "Connect a phone" }).count() === 1 && await phone.locator("#field meadow-connect").count() === 0 && !/\d+\.\d+\.\d+\.\d+|:\d{4}/.test(fieldSays), fieldSays);

  // ---- found by the reviewers: tabs, a lone main button, a long sheet, an empty wall screen ----
  const built = async (page, make) => page.evaluate(async (src) => {
    const { h } = await import("/kit/base.js");
    const box = document.body.appendChild(h("div", { id: "zz-built", style: "position:fixed;left:0;top:0;width:100%;z-index:99" }));
    const out = await new Function("h", "box", `return (${src})(h, box)`)(h, box);
    box.remove();
    return out;
  }, make.toString());
  const lines = `(b) => { const r = document.createRange(); r.selectNodeContents(b); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size; }`;
  const tabsOf = (names) => built(wall, new Function("h", "box", `return (async () => {
    const lines = ${lines};
    const tabs = box.appendChild(h("meadow-tabs", { style: "margin:0 56px" }));
    tabs.options = ${JSON.stringify(names)}; tabs.value = ${JSON.stringify(names.at(-1))};
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    const bs = [...tabs.querySelectorAll("button")], t = tabs.getBoundingClientRect(), on = tabs.querySelector(".on").getBoundingClientRect();
    return { lines: bs.map(lines), cut: bs.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent), widths: bs.map((b) => Math.round(b.getBoundingClientRect().width)), heights: [...new Set(bs.map((b) => Math.round(b.getBoundingClientRect().height)))],
      scrolls: tabs.scrollWidth > tabs.clientWidth + 1, pageWide: document.documentElement.scrollWidth > innerWidth + 1, onSeen: on.left >= t.left - 1 && on.right <= t.right + 1 };
  })()`));
  const five = await tabsOf(["Shopping", "To do", "Party", "Camping trip", "Pantry"]);
  check("five tabs on the wall: every name on one line, none cut, all the same height", five.lines.every((n) => n === 1) && five.cut.length === 0 && five.heights.length === 1 && !five.scrolls && !five.pageWide, JSON.stringify(five));
  const two = await tabsOf(["Stars", "Rewards"]);
  check("tabs that fit keep the same width each", Math.abs(two.widths[0] - two.widths[1]) <= 1 && two.lines.every((n) => n === 1), JSON.stringify(two));
  const long = await tabsOf(["Christmas gifts for the family", "Things for the summer house", "Hardware store and garden", "Back to school shopping", "Birthday party for grandma"]);
  check("five 30-letter tabs never wrap: the row scrolls sideways, the chosen one in view, and the page doesn't", long.lines.every((n) => n === 1) && long.heights.length === 1 && long.scrolls && long.onSeen && !long.pageWide, JSON.stringify(long));

  const lone = await built(wall, async (h, box) => {
    const lum = (css) => { const [r, g, b] = css.match(/[\d.]+/g).slice(0, 3).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const sheet = box.appendChild(h("meadow-sheet", { heading: "Copy list" }, h("p", {}, "Words"), h("button", { slot: "actions", class: "primary", dataset: { close: "" } }, "Done")));
    const plain = box.appendChild(h("meadow-sheet", { heading: "Lists" }, h("p", {}, "Words")));
    sheet.show(); plain.show();
    await new Promise((ok) => setTimeout(ok, 400));
    const of = (s) => { const c = getComputedStyle(s.actions.querySelector("button")); const a = lum(c.color), b = lum(c.backgroundColor); return { color: c.color, back: c.backgroundColor, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) }; };
    return { main: of(sheet), cancel: of(plain) };
  });
  check("a sheet's one button reads clearly, as the main action or as a plain Cancel", lone.main.ratio >= 4.5 && lone.cancel.ratio >= 4.5 && lone.main.back !== lone.cancel.back, JSON.stringify(lone));

  for (const [layout, page] of [["wall", wall], ["phone", phone]]) {
    const tall = await built(page, async (h, box) => {
      const sheet = box.appendChild(h("meadow-sheet", { heading: "Friday's dinner", eyebrow: "Meals" },
        h("div", { class: "chips" }, Array.from({ length: 60 }, (_, i) => h("button", { type: "button" }, `Meal number ${i + 1}`))),
        h("button", { slot: "actions", dataset: { close: "" } }, "Cancel"), h("button", { slot: "actions", class: "primary" }, "Done")));
      sheet.show();
      await new Promise((ok) => setTimeout(ok, 500));
      const panel = sheet.querySelector(".panel").getBoundingClientRect(), body = sheet.body, done = sheet.actions.lastElementChild.getBoundingClientRect(), head = sheet.querySelector("h2").getBoundingClientRect();
      body.scrollTop = body.scrollHeight;
      const after = sheet.actions.lastElementChild.getBoundingClientRect(), last = body.querySelector(".chips").lastElementChild.getBoundingClientRect();
      return { h: innerHeight, panelTop: Math.round(panel.top), doneBottom: Math.round(done.bottom), headTop: Math.round(head.top), bodyScrolls: body.scrollHeight > body.clientHeight + 1, moved: Math.round(after.top - done.top),
        lastSeen: last.bottom <= after.top + 1 && last.top >= head.bottom - 1, share: panel.height / innerHeight };
    });
    check(`${layout}: a sheet with sixty chips keeps its heading and its buttons in place, and its middle scrolls`, tall.doneBottom <= tall.h && tall.headTop >= tall.panelTop && tall.bodyScrolls && tall.moved === 0 && tall.lastSeen && tall.share <= (layout === "wall" ? 0.67 : 0.89), JSON.stringify(tall));
  }

  const emptyOn = (page) => built(page, async (h, box) => {
    const e = box.appendChild(h("meadow-empty", { heading: "No chores yet", text: "Set them up on a phone.", connect: true }));
    const plain = box.appendChild(h("meadow-empty", { heading: "All done", text: "Nothing to do." }));
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    return { says: e.innerText.replace(/\s+/g, " "), plain: plain.innerText.replace(/\s+/g, " "), size: e.querySelector("meadow-connect button") ? parseFloat(getComputedStyle(e.querySelector("meadow-connect button")).fontSize) : 0, buttons: e.querySelectorAll("meadow-connect button").length };
  });
  const emptyWall = await emptyOn(wall), emptyPhone = await emptyOn(phone);
  check("an empty wall screen that needs a phone has a Connect a phone button, the same one as a field; a phone's doesn't", /Connect a phone/.test(emptyWall.says) && emptyWall.buttons === 1 && emptyPhone.buttons === 0 && emptyWall.size >= 26 && !/Connect a phone/.test(emptyWall.plain) && !/Connect a phone/.test(emptyPhone.says), JSON.stringify([emptyWall, emptyPhone]));
  got = await after(phone, async () => { await phone.locator("#field input").fill("Milk"); await phone.locator("#field input").press("Enter"); });
  check("on a phone a field tells input as it's typed and enter at the end", got.length === 2 && same(got[0], { tag: "meadow-field", type: "input", detail: { value: "Milk" } }) && same(got[1], { tag: "meadow-field", type: "enter", detail: { value: "Milk" } }) && await phone.evaluate(() => document.getElementById("field").value) === "Milk", JSON.stringify(got));

  // ================= the code a phone scans =================
  // A 29-square code for this text made by an independent encoder (the `qrcode` package), level M, mask 2.
  const KNOWN = ["11111110010000100101001111111", "10000010001001011010001000001", "10111010100010110010101011101", "10111010100000011110101011101", "10111010111101000001001011101", "10000010100001111010001000001", "11111110101010101010101111111", "00000000111001010000000000000", "10111110010000101111101111100", "01001100010000000111001010001", "10011011110000010100000110000", "10110100101100100001011010010", "10111010110000011111110101100", "11001000011011100101001010101", "01010011101111110100011000100", "00111101110001010000010100010", "01100110011010101100110000100", "11110001011110000011011011101", "10111010110000010110001001100", "10000001000100111001011010010", "10010011101110011100111110111", "00000000111011100111100011111", "11111110011111111101101011100", "10000010111111011000100010000", "10111010111100101100111111100", "10111010110111000010110100011", "10111010110101011001101011010", "10000010011110111010110110010", "11111110100000110100000001100"];
  const qr = await wall.evaluate(async () => {
    const { encode, errorBytes, formatBits } = await import("/kit/qr.js");
    const el = document.getElementById("qr");
    return {
      drawn: el.code.rows.map((r) => r.map((d) => (d ? "1" : "0")).join("")), mask: el.code.mask, squares: el.querySelector("svg path.dark") != null,
      rs: errorBytes([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], 10), format: formatBits(0).toString(2).padStart(15, "0"),
      sizes: [1, 14, 15, 26, 27, 42, 43, 62, 63, 84, 85, 106, 107, 122, 123, 152, 153, 180, 181, 213].map((n) => encode("x".repeat(n))?.version), tooLong: encode("x".repeat(214)),
      box: el.getBoundingClientRect().width,
    };
  });
  check("the code for an address matches an independent encoder's, square for square", same(qr.drawn, KNOWN) && qr.mask === 2 && qr.squares, `${qr.drawn.length} squares a side, ${Math.round(qr.box)} px wide`);
  check("the code's error-correction and format bits match the standard's worked examples", same(qr.rs, [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]) && qr.format === "101010000010010", `${qr.rs.join(" ")} · ${qr.format}`);
  check("longer text gets a bigger code, up to 213 bytes; past that it draws nothing", same(qr.sizes, [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10]) && qr.tooLong === null, qr.sizes.join(" "));

  // ================= 4: contrast, from the tokens =================
  for (const layout of ["wall", "phone", "night"]) {
    const page = pages[layout] ?? pages.wall;
    await page.evaluate((night) => window.MeadowKit.setNight(night), layout === "night");
    const pairs = await page.evaluate(() => {
      const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      const solid = (css) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = css; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const list = [["--ink", "--paper"], ["--ink", "--paper-raised"], ["--ink", "--soft"], ["--ink-strong", "--paper"], ["--ink-quiet", "--paper"], ["--ink-quiet", "--paper-raised"], ["--ink-quiet", "--soft"],
        ["--ink-label", "--paper"], ["--ink-label", "--paper-raised"], ["--ink-label", "--soft"], ["--on-action", "--action"], ["--warn", "--paper"], ["--warn", "--paper-raised"], ["--warn", "--soft"],
        ["--star", "--paper"], ["--star", "--paper-raised"], ["--card-ink-quiet", "--paper"], ["--action", "--paper"], ["--action", "--paper-raised"]];
      for (let n = 0; n <= 8; n++) list.push([`--on-person-${n}`, `--person-${n}`], [`--person-${n}`, "--paper"], [`--person-${n}`, "--paper-raised"], [`--person-${n}`, "--soft"]);
      const val = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      const out = list.map(([text, back]) => ({ text, back, ratio: ratio(solid(val(text)), solid(val(back))) }));
      // A person's color as text on their own soft background (made by tokens.css from the color itself).
      for (let n = 0; n <= 8; n++) {
        const box = document.body.appendChild(document.createElement("div"));
        box.dataset.personColor = String(n); box.style.cssText = "background: var(--person-soft); color: var(--person)";
        const s = getComputedStyle(box);
        out.push({ text: `--person-${n}`, back: `its own soft background`, ratio: ratio(solid(s.color), solid(s.backgroundColor)) });
        box.remove();
      }
      return out;
    });
    const low = pairs.filter((p) => !(p.ratio >= 4.5));
    const least = pairs.reduce((a, b) => (a.ratio < b.ratio ? a : b));
    if (layout === "night") {
      await page.waitForTimeout(250);
      for (const id of ["g-tokens", "g-screen", "g-sheet"]) { const file = `night-${id.replace(/^g-/, "")}.jpg`; await page.locator(`#${id}`).screenshot({ ...JPEG, path: join(SHOTS, file) }); shots.push(file); }
      await page.evaluate(() => window.MeadowKit.setNight(false));
    }
    check(`${layout}: every pair of text and background tokens meets 4.5 to 1`, pairs.length >= 60 && low.length === 0, low.length ? low.map((p) => `${p.text} on ${p.back} ${p.ratio.toFixed(2)}`).join(" | ") : `${pairs.length} pairs; the closest is ${least.text} on ${least.back}, ${least.ratio.toFixed(2)}`);
  }

  // ================= 2: inside a sealed frame, as an applet is =================
  const host = await (await browser.newContext({ viewport: { width: 1080, height: 1920 } })).newPage();
  const hostErrors = errorsOf(host);
  await host.goto(`${BASE}/sealed.html`);
  const frame = host.frames().find((f) => f.url().includes("gallery.html")) ?? (await host.waitForEvent("frameattached").then(() => host.frames().find((f) => f.url().includes("gallery.html"))));
  const sealedReady = await frame.waitForFunction(() => window.__gallery?.ready, null, { timeout: 15_000 }).then(() => true, () => false);
  const sealed = sealedReady && await frame.evaluate(async (tags) => {
    const drawn = (t) => { const e = document.querySelector(t); return Boolean(customElements.get(t)) && e != null && e.childNodes.length > 0 && e.getBoundingClientRect().height > 0; };
    let fetched = "blocked";
    try { await fetch("/kit/tokens.css"); fetched = "allowed"; } catch { /* as it should be */ }
    return {
      origin: window.origin, missing: tags.filter((t) => !drawn(t)), paper: getComputedStyle(document.documentElement).getPropertyValue("--paper").trim(),
      person: getComputedStyle(document.querySelector("meadow-person .chip-person")).backgroundColor, layout: document.documentElement.dataset.layout, fetched,
    };
  }, TAGS);
  check("sealed like an applet, the kit loads: every widget is defined and drawn, and the tokens are read", sealedReady && sealed.origin === "null" && sealed.missing.length === 0 && sealed.paper !== "" && sealed.person !== "rgba(0, 0, 0, 0)" && sealed.layout === "wall",
    sealedReady ? (sealed.missing.join(", ") || `origin ${sealed.origin}, paper ${sealed.paper}, a person's circle ${sealed.person}`) : hostErrors.slice(0, 3).join(" | "));
  if (sealedReady) {
    const toldIn = () => frame.evaluate(() => window.__gallery.told.map((t) => `${t.tag}:${t.type}`));
    const n = (await toldIn()).length;
    await frame.click("#check-one .tick");
    await frame.click("#tabs button:has-text('Today')");
    await frame.click("#pin .key:text-is('7')");
    // The host's back button: the screen sends the page a message, and the open sheet closes. (The gallery
    // has two sheets open at once, which a real screen never has; one Back closes one.)
    const said = host.evaluate(() => new Promise((ok) => { const seen = []; addEventListener("message", (e) => { if (e.data?.type === "meadow:sheet") { seen.push(e.data.open); if (e.data.open === false) ok(seen); } }); const back = () => document.getElementById("f").contentWindow.postMessage({ type: "meadow:back" }, "*"); back(); setTimeout(back, 100); setTimeout(() => ok(seen), 3000); }));
    const heard = await said;
    // The Connect a phone button: the page asks its host for that one screen, and the message carries nothing else.
    const asked = host.evaluate(() => new Promise((ok) => { addEventListener("message", (e) => { if (e.data?.type === "meadow:connect") ok(Object.keys(e.data)); }); setTimeout(() => ok(null), 3000); }));
    await frame.click("#field meadow-connect button");
    const askedWith = await asked;
    check("sealed, touching Connect a phone asks the host for that screen, and says nothing else", same(askedWith, ["type"]), JSON.stringify(askedWith));
    const events = (await toldIn()).slice(n);
    check("sealed, the widgets still answer taps and tell their events", events.includes("meadow-checklist:toggle") && events.includes("meadow-tabs:change"), events.join(" "));
    check("sealed, the host's Back closes the open sheet, and the page tells its host", events.filter((e) => e === "meadow-sheet:close").length === 2 && same(heard, [true, false]), `${events.filter((e) => e.includes("sheet")).join(" ")} · told the host ${JSON.stringify(heard)}`);
    check("sealed, the page still can't fetch anything", sealed.fetched === "blocked", sealed.fetched);
  }
  const realHostErrors = hostErrors.filter((e) => !/Refused to connect|violates the following Content Security Policy|Failed to fetch/.test(e)); // our own fetch attempt, refused as it should be
  check("sealed, no errors", realHostErrors.length === 0, realHostErrors.slice(0, 3).join(" | "));

  // ================= the older applets' plain parts, and the cards, keep their look =================
  const styles = async (path, selectors, props) => {
    const p = await (await browser.newContext({ viewport: { width: 1080, height: 1920 } })).newPage();
    await p.goto(BASE + path);
    if (path.includes("cards")) await p.waitForFunction(() => window.__ready);
    if (path.includes("widgets")) await p.waitForFunction(() => customElements.get("meadow-pin") && document.querySelector("meadow-pin .key") && document.querySelector("meadow-sheet.shown"));
    await p.evaluate(() => document.fonts.ready);
    const out = await p.evaluate(({ selectors, props }) => Object.fromEntries(selectors.map((s) => { const e = document.querySelector(s); if (!e) return [s, null]; const c = getComputedStyle(e); return [s, Object.fromEntries(props.map((k) => [k, k === "font-family" ? c.getPropertyValue(k).split(",")[0] : c.getPropertyValue(k)]))]; })), { selectors, props });
    await p.context().close();
    return out;
  };
  const differ = (a, b) => Object.keys(a).flatMap((s) => (a[s] && b[s] ? Object.keys(a[s]).filter((k) => a[s][k] !== b[s][k]).map((k) => `${s} ${k}: ${a[s][k]} → ${b[s][k]}`) : [`${s} is missing`]));
  const PROPS = ["font-size", "font-weight", "font-family", "line-height", "letter-spacing", "color", "background-color", "min-height", "padding-top", "padding-left", "padding-bottom", "margin-top", "border-top-width", "border-top-color", "border-top-left-radius", "gap", "opacity", "text-transform", "display"];
  const plainSel = ["body", "h2", "h3", ".muted", "#b", "button.primary", "button.soft", "button.on", "button:disabled", ".row", ".spread", ".chips", ".chips button", ".time", ".error"];
  const plainDiff = differ(await styles("/plain-old.html", plainSel, PROPS), await styles("/plain-kit.html", plainSel, PROPS));
  // The differences we mean: small labels and chips move up to the wall's smallest text and target, and two
  // sizes move onto the scale. Everything else measures what it did.
  const meant = [/^h3 font-size: 24px → 26px$/, /^h3 (line-height|letter-spacing)/, /^\.chips gap: 14px → 16px$/, /^\.chips button (font-size: 28px → 26px|min-height: 80px → 92px|padding-left: 30px → 36px|line-height)/, /^\.time font-size: 64px → 60px$/, /^\.time (letter-spacing|line-height)/];
  const surprise = plainDiff.filter((d) => !meant.some((re) => re.test(d)));
  check("with the kit in place of applet.css, the older applets' parts keep their look", surprise.length === 0, surprise.slice(0, 5).join(" | ") || `${plainDiff.length} small changes, all meant: ${plainDiff.filter((d) => !/line-height|letter-spacing/.test(d)).join("; ")}`);

  const cardSel = [".card .eyebrow", ".card .title", ".card .title.large", ".card .detail", ".card .detail.quiet", ".card .big", ".card .drawing", ".card .drawing svg", ".card .rows", ".card .row", ".card .row:nth-child(2)", ".card .row .label", ".card .row .right", ".card .row.due .right",
    ".card .bars", ".card .bars .cols", ".card .bars .bar", ".card .bars .bar.wet", ".card .bars .labels", ".card .bars .caption", ".card .actions", ".card .actions button", ".card .actions button.primary"];
  const cardsOld = await styles("/cards-old.html", cardSel, PROPS), cardsKit = await styles("/cards-kit.html", cardSel, PROPS);
  const cardDiff = differ(cardsOld, cardsKit);
  const leftBehind = readFileSync(join(OS, "shell", "shell.css"), "utf8").match(/\.card \.(eyebrow|title|detail|big|drawing|rows?|bars|actions)\b/g) ?? [];
  check("the wall's own stylesheet no longer styles the parts inside a card; the kit's cards.css does", leftBehind.length === 0, leftBehind.slice(0, 4).join(" "));
  check("drawn with the kit's tokens, every card part measures what it did", cardDiff.length === 0, cardDiff.slice(0, 5).join(" | ") || `${cardSel.length} parts, ${PROPS.length} measures each`);
  const who = await (async () => {
    const p = await (await browser.newContext({ viewport: { width: 1080, height: 800 } })).newPage();
    await p.goto(`${BASE}/cards-kit.html`); await p.waitForFunction(() => window.__ready);
    const out = await p.evaluate(() => [...document.querySelectorAll(".card .row")].map((r) => { const d = r.querySelector(".who-dot"); return d ? `${r.dataset.personColor}:${getComputedStyle(d).backgroundColor}:${Math.round(d.getBoundingClientRect().width)}` : "-"; }));
    await p.locator(".card").screenshot({ ...JPEG, path: join(SHOTS, "card-parts.jpg") });
    await p.context().close();
    return out;
  })();
  const person2 = await wall.evaluate(() => { const s = document.body.appendChild(document.createElement("i")); s.style.color = "var(--person-2)"; const c = getComputedStyle(s).color; s.remove(); return c; });
  check("a card row that is somebody's starts with their color; someone who has left is grey", who[0] === "-" && who[1] === "-" && who[2] === `2:${person2}:20` && who[3].startsWith("0:"), who.join("  "));

  const aloneSel = ["meadow-pin h2", "meadow-pin .key", "meadow-pin .key.word", "meadow-pin .error", "meadow-tabs button", "meadow-tabs button.on", "meadow-people .who", "meadow-people .who.on", "meadow-people .who .name",
    "meadow-empty h2", "meadow-empty .quiet", "meadow-empty button", "meadow-checklist .band", "meadow-checklist .text", "meadow-checklist .note", "meadow-checklist .tick", "meadow-day .chips button", "meadow-day .chips button.on",
    "meadow-month .month-name", "meadow-month .dow", "meadow-month .date", "meadow-month .turns button", "meadow-time .now", "meadow-time .hours button", "meadow-repeat .said", "meadow-notice", "meadow-stars .what", "meadow-stars .n",
    "meadow-field .no-typing", "meadow-week .week-day", "meadow-week .when .name", "meadow-agenda .day-name", "meadow-agenda .event", "meadow-agenda .title", "meadow-agenda .hour", "meadow-swatches .swatch", "meadow-swatches .label",
    "meadow-progress .of", "meadow-sheet .panel", "meadow-sheet h2", "meadow-sheet .eyebrow", "meadow-sheet .quiet", "meadow-sheet .actions button", "meadow-sheet .actions button.primary", "meadow-qr"];
  const aloneProps = [...PROPS, "text-align", "box-sizing", "cursor", "outline-style"];
  const aloneDiff = differ(await styles("/widgets-kit.html", aloneSel, aloneProps), await styles("/widgets-alone.html", aloneSel, aloneProps));
  check("on a page without kit.css (the wall's own), the widgets look the same", aloneDiff.length === 0, aloneDiff.slice(0, 6).join(" | ") || `${aloneSel.length} parts, ${aloneProps.length} measures each`);

  // ================= 6: nothing but tokens =================
  const scanned = [], found = [];
  const scan = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) { if (name !== "vendor" && name !== "node_modules") scan(full); continue; }
      if (!/\.(css|js|mjs|html)$/.test(name) || full === join(OS, "kit", "tokens.css")) continue;
      scanFile(full);
    }
  };
  const scanFile = (full) => {
    scanned.push(full);
    readFileSync(full, "utf8").split("\n").forEach((line, i) => {
      const hit = line.match(/#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})\b(?![\w-])|\b(?:rgb|rgba|hsl|hsla|oklch)\(|\d+(?:\.\d+)?px\b/i);
      if (hit) found.push(`${full.slice(OS.length + 1).replaceAll("\\", "/")}:${i + 1} ${hit[0]}`);
    });
  };
  scan(join(OS, "kit"));
  // The wall's own frame: the clock, cards, alerts and Undo; Today, the bar above an open applet, the dock, Connect a phone.
  for (const file of ["shell.css", "places.css", "today.css"]) scanFile(join(OS, "shell", file));
  // The applets built on the kit hold to the same rule.
  for (const applet of ["calendar", "lists", "chores", "stars", "meals"]) { const dir = join(OS, "extensions", "applets", applet); if (existsSync(dir)) scan(dir); }
  check("no color or pixel size is written outside tokens.css: the kit, the applets on it, and the wall's own frame", scanned.length >= 28 && found.length === 0, found.slice(0, 6).join(" | ") || `${scanned.length} files searched`);

  // ================= the seams: what the applets' builders asked the kit for =================
  // The gallery gives the day after tomorrow five things (when it is still this month).
  const month3 = await wall.evaluate(() => [...document.querySelectorAll("#month .date")].map((b) => ({ dots: b.querySelectorAll(".dot").length, count: b.querySelector(".count")?.textContent ?? "", size: parseFloat(getComputedStyle(b.querySelector(".count") ?? b).fontSize) })));
  const fullDay = new Date(Number(T.slice(0, 4)), Number(T.slice(5, 7)) - 1, Number(T.slice(8)) + 2);
  const fullHere = fullDay.getMonth() === Number(T.slice(5, 7)) - 1 ? month3[fullDay.getDate() - 1] : null;
  check("a month's day shows up to three dots and, past three, how many more", month3.every((d) => d.dots <= 3 && (!d.count || (d.dots === 3 && d.size >= 26))) && (!fullHere || fullHere.count === "+2"), JSON.stringify(fullHere ?? "the full day is next month"));
  const once = await wall.evaluate(() => { const r = document.getElementById("repeat-once"); return [r.querySelector(".kinds button").textContent, r.querySelector(".said").textContent, document.querySelector("#repeat .kinds button").textContent]; });
  check("a repeat picker takes the applet's own words for never", same(once, ["Just once", "Just once", "Never"]), once.join(" · "));
  const heard = await wall.evaluate(() => {
    let n = 0; const count = () => { n++; }; document.addEventListener("meadow-people", count);
    const was = window.MeadowKit.getPeople(), out = [];
    window.MeadowKit.setPeople(structuredClone(was)); out.push(n);
    window.MeadowKit.setPeople(was.map((p, i) => (i ? p : { ...p, name: "Mia B" }))); out.push(n);
    window.MeadowKit.setPeople(was); out.push(n);
    document.removeEventListener("meadow-people", count);
    return out;
  });
  check("the widgets hear meadow-people only when someone really changed", same(heard, [0, 1, 2]), heard.join(" "));
  await wall.waitForTimeout(50);
  for (const [layout, page] of Object.entries(pages)) {
    const names = await page.evaluate(() => [...document.querySelectorAll("#people-eight .who .name, #g-person meadow-person .name")].map((el) => {
      const text = el.firstChild, words = [...el.textContent.matchAll(/[^\s-]+-?/g)], split = [];
      for (const w of words) { const r = document.createRange(); r.setStart(text, w.index); r.setEnd(text, w.index + w[0].length); if (new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1) split.push(w[0]); }
      const box = el.getBoundingClientRect(), tile = (el.closest(".who") ?? el.parentElement).getBoundingClientRect();
      return { name: el.textContent, split, out: box.right > tile.right + 1 || box.left < tile.left - 1, cut: el.scrollWidth > el.clientWidth + 1 };
    }));
    const days = await page.evaluate(() => [...document.querySelectorAll("#month .date")].filter((b) => b.querySelector(".count")).map((b) => { const c = b.querySelector(".count").getBoundingClientRect(), d = b.querySelector(".dot").getBoundingClientRect(), r = b.getBoundingClientRect(); return { day: b.querySelector(".n").textContent, left: Math.round(d.left - r.left), right: Math.round(r.right - c.right) }; }));
    check(`${layout}: a full day's three dots and its count stay inside the day`, days.length > 0 && days.every((d) => d.left >= 1 && d.right >= 1), JSON.stringify(days));
    const bad = names.filter((n) => n.split.length || n.out || n.cut);
    check(`${layout}: a long name breaks at a space or a hyphen, never inside a word, and stays in its tile`, names.length >= 12 && bad.length === 0, bad.map((n) => `${n.name}: ${n.split.join(" ") || (n.cut ? "cut short" : "sticks out")}`).join(" | ") || `${names.length} names`);
  }
  const ring = await wall.evaluate(async () => { const sh = document.getElementById("sheet"); sh.close(); sh.show(); await new Promise((ok) => setTimeout(ok, 50)); const hd = sh.querySelector(".panel > h2"); hd.focus(); return { focused: document.activeElement === hd, outline: getComputedStyle(hd).outlineStyle }; });
  check("a sheet's heading takes the focus without showing a ring", ring.focused && ring.outline === "none", JSON.stringify(ring));
  const row = await wall.evaluate(() => { const e = document.querySelector("#agenda .event"); const was = getComputedStyle(e).backgroundColor; e.classList.add("on"); const is = getComputedStyle(e).backgroundColor; e.classList.remove("on"); const chip = getComputedStyle(document.querySelector("#g-plain .chips button.on")).backgroundColor; return { was, is, chip }; });
  check("an agenda row marked on is not painted like a chosen button", row.was === row.is && row.chip !== row.is, JSON.stringify(row));
  const cardSizes = await phone.evaluate(() => ["--card-title", "--card-row", "--card-button"].map((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim()));
  check("the phone's sizes for the card parts are in the kit's tokens, not the phone page's", same(cardSizes, ["26px", "17px", "44px"]) && !/--card-[\w-]+\s*:/.test(readFileSync(join(OS, "shell", "phone.css"), "utf8")), cardSizes.join(" "));

  // ================= pictures, at the end =================
  for (const layout of ["wall", "phone"]) {
    const page = pages[layout];
    check(`${layout}: still no errors after everything was tapped`, page.errors.length === 0, page.errors.slice(0, 3).join(" | "));
    await page.reload();
    await page.waitForFunction(() => window.__gallery?.ready);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400); // the sheets finish rising (160 ms)
    for (const id of await page.evaluate(() => [...document.querySelectorAll("#gallery .g")].map((s) => s.id))) {
      const file = `${layout}-${id.replace(/^g-/, "")}.jpg`;
      await page.locator(`#${id}`).screenshot({ ...JPEG, path: join(SHOTS, file) });
      shots.push(file);
    }
  }
  check("a picture of each section at each size is in previews/kit/", shots.length >= 40, `${shots.length} pictures`);
} catch (e) {
  check("the kit check ran to the end", false, e.message.split("\n").slice(0, 4).join(" "));
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
process.exit(failed.length ? 1 : 0);
