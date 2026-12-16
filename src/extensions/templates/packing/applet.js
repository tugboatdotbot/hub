// Packing: the template applet. A list of things to pack, kept by Meadow, the same on the wall and on every phone.
// Wall: tap a thing to tick it; "Clear packed" removes the ticked ones, and the wall's own Undo bar brings them back.
// Phone: the same, and type a thing, then Enter, to add it.
// Today shows "2 things left to pack" all day; the painting shows it from 6:00 to 8:00 PM. Nothing left: no card.

const M = window.Meadow;
const $ = (id) => document.getElementById(id);
const things = M.records("thing"); // the kind of record named in applet.json

await M.ready; // the first state has come: Meadow.today(), Meadow.at(), Meadow.layout can be used now

// ---- what Today and the painting should show -----------------------------------------------------------------------
// Worked out from the records, never from what is on the screen: an unseen page has drawn nothing.
M.whatMatters(async () => {
  const left = (await things.list()).filter((r) => !r.data.packed).length;
  const goodUntil = M.at("24:00"); // the coming midnight: always still to come, so the brain never refuses it
  if (!left) return { goodUntil, entries: [] }; // nothing left to pack: no card anywhere
  const data = { title: `${left} ${left === 1 ? "thing" : "things"} left to pack` };
  return { goodUntil, entries: [
    { card: "left", level: "board", data, reason: "Things still to pack" }, // a line on Today, from now until goodUntil
    { card: "left", level: "today", from: M.at("18:00"), until: M.at("20:00"), data, reason: "Packing tonight" },
  ] };
});

// ---- the screen ------------------------------------------------------------------------------------------------------
let shown = [], asked = 0, kept = 0;

/** List the things again. Answers can come back out of order: an older one never replaces a newer one. */
async function load() {
  const mine = ++asked;
  const list = await things.list(); // oldest first
  if (mine <= kept) return;
  kept = mine;
  shown = list;
  draw();
}

function draw() {
  const left = shown.filter((r) => !r.data.packed).length;
  $("sub").textContent = !shown.length ? "" : left ? `${left} left` : "All packed";
  $("list").items = shown.map((r) => ({ id: r.id, text: r.data.text, done: r.data.packed }));
  $("empty").hidden = shown.length > 0;
  $("clear").hidden = left === shown.length;
}

/** Say what went wrong, in the brain's own words, until the next thing works. */
const say = (e) => { $("wrong").textContent = e?.message ?? ""; $("wrong").hidden = !e; };
const save = (promise) => promise.then(() => say(null), say);

if (!M.unseen) { // loaded unseen only to hand in what matters: draw nothing, change nothing
  $("list").addEventListener("toggle", (e) => save(things.change(e.detail.id, { packed: e.detail.done })));
  $("field").addEventListener("enter", (e) => {
    const text = e.detail.value.trim();
    if (!text) return;
    $("field").clear();
    save(things.add({ text, packed: false }));
  });
  $("clear").addEventListener("click", () => {
    const ids = shown.filter((r) => r.data.packed).map((r) => r.id);
    save(things.remove(ids).then(() => M.undo(`Cleared ${ids.length} packed`, () => save(things.restore(ids)))));
  });
  things.onChange(load); // any screen changed a thing (this one too): list again and draw
  await load();
  document.documentElement.dataset.ready = "1"; // drawn once: checks can wait for html[data-ready]
}
