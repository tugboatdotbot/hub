// Stand-in applets for the host's checks (around.e2e.mjs, today.e2e.mjs, phone.e2e.mjs). The real Chores, Lists
// and Meals are being built beside the host, so these small ones give the family slide, Today and the applet host
// something real to show: records, what matters, a card, tabs, a sheet, Undo, a grown-ups' record kind.
// They are written into a throwaway copy of src/extensions (the brain is started with --extensions FOLDER) and
// are never part of Meadow.

import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OS } from "./harness.mjs";

const page = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<link rel="stylesheet" href="/kit/kit.css">
</head><body class="screen">
${body}
<script src="/shell/applet-client.js"></script>
<script type="module" src="/kit/kit.js"></script>
<script type="module" src="applet.js"></script>
</body></html>`;

const CHORES = {
  json: {
    id: "chores", version: 1, name: "Chores", entry: "index.html", phone: true, reads: ["people"],
    records: { chore: { title: "text", who: "person?" }, done: { chore: "ref:chore", on: "date", by: "person?" }, earned: { who: "person", stars: "number", month: "text", at: "moment" } }, // (`earned`: the real Stars reads it)
    cards: ["left"], grownUps: ["chore"],
    launcher: { label: "Chores", order: 5, hint: "Who still has chores today" },
  },
  cards: {
    left: {
      version: 1, name: "Chores", accent: "#a4572a",
      layout: [
        { part: "eyebrow", text: "Chores" },
        { part: "rows", from: "rows", text: "{{text}}", right: "{{right}}" },
        { part: "actions", items: [{ label: "Chores", open: "chores", view: "today" }] },
      ],
    },
  },
  html: page("Chores", `<header><p class="eyebrow">Chores</p><h1 id="heading">Today</h1><p class="quiet" id="sub"></p></header>
<nav><meadow-tabs id="tabs" options='["Today","Week"]' value="Today"></meadow-tabs></nav>
<main><meadow-checklist id="list" group-by="who" none-label="For anyone"></meadow-checklist>
<p id="week" hidden>The week, one row a day.</p>
<p class="error" id="error" role="alert"></p></main>
<footer class="foot"><button type="button" id="add">Add "Water plants"</button><button type="button" id="remove">Remove the last chore</button></footer>
<meadow-sheet id="who" heading="Who did it?"><meadow-people id="who-people"></meadow-people></meadow-sheet>`),
  js: `await Meadow.ready;
const chores = Meadow.records("chore"), done = Meadow.records("done");
const $ = (id) => document.getElementById(id);
let all = [], ticks = [], asking = null;
if (Meadow.opened.view) document.documentElement.dataset.view = Meadow.opened.view;
document.documentElement.dataset.from = Meadow.opened.from ?? "";
async function draw() {
  [all, ticks] = await Promise.all([chores.list(), done.list()]);
  const today = Meadow.today();
  const isDone = (c) => ticks.some((d) => d.data.chore === c.id && d.data.on === today);
  $("list").items = all.map((c) => ({ id: c.id, text: c.data.title, who: c.data.who ?? "", done: isDone(c) }));
  $("sub").textContent = all.filter((c) => !isDone(c)).length + " left";
}
$("list").addEventListener("toggle", async (e) => {
  const c = all.find((x) => x.id === e.detail.id);
  const id = c.id + "-" + Meadow.today();
  try {
    if (!e.detail.done) { await done.remove(id); return; }
    if (!c.data.who) { asking = c; $("who").show(); return; }
    await done.add({ chore: c.id, on: Meadow.today(), by: c.data.who }, id);
  } catch (err) { $("error").textContent = err.message; }
});
$("who-people").addEventListener("change", async (e) => {
  $("who").close();
  await done.add({ chore: asking.id, on: Meadow.today(), by: e.detail.value || undefined }, asking.id + "-" + Meadow.today());
});
$("who").addEventListener("close", () => void draw());
$("tabs").addEventListener("change", (e) => { $("list").hidden = e.detail.value !== "Today"; $("week").hidden = e.detail.value !== "Week"; $("heading").textContent = e.detail.value === "Week" ? "This week" : "Today"; });
$("add").addEventListener("click", async () => {
  $("error").textContent = "";
  try { await chores.add({ title: "Water plants" }); } catch (err) { $("error").textContent = err.message; document.documentElement.dataset.refused = err.code ?? "yes"; }
});
$("remove").addEventListener("click", async () => {
  const last = all.at(-1);
  if (!last) return;
  try { await chores.remove(last.id); Meadow.undo("Removed " + last.data.title, () => chores.restore(last.id)); } catch (err) { $("error").textContent = err.message; }
});
chores.onChange(draw); done.onChange(draw);
Meadow.whatMatters(async () => {
  const [cs, ds] = await Promise.all([chores.list(), done.list()]);
  const today = Meadow.today();
  const left = (p) => cs.filter((c) => c.data.who === p.id && !ds.some((d) => d.data.chore === c.id && d.data.on === today)).length;
  const rows = Meadow.people().filter((p) => cs.some((c) => c.data.who === p.id)).map((p) => ({ who: p.id, text: p.name, right: left(p) ? left(p) + " left" : "Done" }));
  const total = rows.reduce((a, r) => a + (parseInt(r.right) || 0), 0);
  return { goodUntil: Meadow.at("24:00"), entries: rows.length ? [{ card: "left", level: "today", from: Meadow.at("06:00"), data: { rows }, reason: total ? total + " chores are left today" : "the chores are done" }] : [] };
});
await draw();
document.documentElement.dataset.ready = "1";
`,
};

const LISTS = {
  json: {
    id: "lists", version: 1, name: "Lists", entry: "index.html", phone: true,
    records: { item: { title: "text", done: "yesno?" } }, cards: ["count"],
    launcher: { label: "Lists", order: 4, hint: "Shopping and other lists" },
  },
  cards: {
    count: {
      version: 1, name: "Shopping", accent: "#4f7a8a",
      layout: [{ part: "eyebrow", text: "Shopping" }, { part: "title", text: "{{title}}" }, { part: "actions", items: [{ label: "Lists", open: "lists" }] }],
    },
  },
  html: page("Lists", `<header><p class="eyebrow">Lists</p><h1>Shopping</h1></header>
<main><meadow-checklist id="list"></meadow-checklist><meadow-empty id="empty" heading="Nothing to buy" text="Add the first thing below." hidden></meadow-empty></main>
<footer class="foot"><button type="button" class="primary" id="add">Add milk</button></footer>`),
  js: `await Meadow.ready;
const items = Meadow.records("item");
const $ = (id) => document.getElementById(id);
async function draw() {
  const all = await items.list();
  $("list").items = all.map((r) => ({ id: r.id, text: r.data.title, done: Boolean(r.data.done) }));
  $("empty").hidden = all.length > 0;
}
$("add").addEventListener("click", () => items.add({ title: "Milk" }));
$("list").addEventListener("toggle", (e) => items.change(e.detail.id, { done: e.detail.done }));
items.onChange(draw);
Meadow.whatMatters(async () => {
  const n = (await items.list()).filter((r) => !r.data.done).length;
  return { goodUntil: Meadow.at("24:00"), entries: n ? [{ card: "count", level: "board", data: { title: n === 1 ? "1 thing" : n + " things" }, reason: "Shopping has " + n + " things" }] : [] };
});
await draw();
document.documentElement.dataset.ready = "1";
`,
};

const MEALS = {
  json: {
    id: "meals", version: 1, name: "Meals", entry: "index.html", phone: true,
    records: { meal: { title: "text", on: "date" } }, cards: ["tonight"],
    launcher: { label: "Meals", order: 6, hint: "What's for dinner" },
  },
  cards: {
    tonight: {
      version: 1, name: "Dinner", accent: "#b98a2e",
      layout: [{ part: "eyebrow", text: "Dinner" }, { part: "title", text: "{{title}}" }, { part: "actions", items: [{ label: "Meals", open: "meals" }] }],
    },
  },
  html: page("Meals", `<header><p class="eyebrow">Meals</p><h1 id="tonight">Tonight</h1></header><main class="low"><p class="quiet" id="what"></p></main>`),
  js: `await Meadow.ready;
const meals = Meadow.records("meal");
const tonight = async () => (await meals.list()).find((m) => m.data.on === Meadow.today());
async function draw() { const m = await tonight(); document.getElementById("what").textContent = m ? m.data.title : "Nothing planned for tonight."; }
meals.onChange(draw);
Meadow.whatMatters(async () => {
  const m = await tonight();
  return { goodUntil: Meadow.at("24:00"), entries: m ? [{ card: "tonight", level: "today", from: Meadow.at("15:00"), data: { title: m.data.title }, reason: m.data.title.toLowerCase() + " tonight" }] : [] };
});
await draw();
document.documentElement.dataset.ready = "1";
`,
};

/** A throwaway copy of src/extensions with Chores, Lists and Meals stand-ins. Gives { dir, args, remove() }. */
export function standIns(applets = { chores: CHORES, lists: LISTS, meals: MEALS }) {
  const root = mkdtempSync(join(tmpdir(), "meadow-standins-"));
  const dir = join(root, "extensions");
  cpSync(join(OS, "extensions"), dir, { recursive: true });
  for (const [id, a] of Object.entries(applets)) {
    const folder = join(dir, "applets", id);
    mkdirSync(join(folder, "cards"), { recursive: true });
    writeFileSync(join(folder, "applet.json"), JSON.stringify(a.json, null, 2));
    writeFileSync(join(folder, "index.html"), a.html);
    writeFileSync(join(folder, "applet.js"), a.js);
    for (const [name, card] of Object.entries(a.cards ?? {})) writeFileSync(join(folder, "cards", `${name}.json`), JSON.stringify(card, null, 2));
  }
  return { dir, args: ["--extensions", dir], remove: () => { try { rmSync(root, { recursive: true, force: true }); } catch { /* Windows may hold it a moment */ } } };
}

/**
 * A family day, put in as the applets would: chores for Sam and Mia and one for anyone, six things to buy, tacos.
 * `people` is what t.sampleFamily() gave: Ana, Dad, Mia, Sam.
 */
export async function familyDay(t, people) {
  const [, , mia, sam] = people;
  const day = (await t.state()).day;
  const add = (applet, kind, id, data) => t.call("records.add", { kind, id, data }, { as: `applet:${applet}` });
  await add("chores", "chore", "c1", { title: "Feed the cat", who: sam.id });
  await add("chores", "chore", "c2", { title: "Homework", who: sam.id });
  await add("chores", "chore", "c3", { title: "Make bed", who: mia.id });
  await add("chores", "chore", "c4", { title: "Bins out" });
  await add("chores", "done", `c3-${day}`, { chore: "c3", on: day, by: mia.id });
  for (const [i, title] of ["Milk", "Eggs", "Bread", "Apples", "Rice", "Soap"].entries()) await add("lists", "item", `i${i}`, { title });
  await add("meals", "meal", "m1", { title: "Tacos", on: day });
}
