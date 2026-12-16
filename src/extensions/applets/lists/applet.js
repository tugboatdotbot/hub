// Lists: shopping, to-do and any other list the household keeps.
// On the wall: tabs, tick, the usual things one tap each, Clear ticked. On a phone: type to add, change, remove,
// make and rename lists. Everything is the household's records (list, item, usual), kept by the brain; this page
// keeps a copy to draw from, changes it first when someone taps, then tells the brain.

const LIMIT = { lists: 12, items: 200, text: 80, name: 30, usuals: 300 };
const FIXED = { shopping: { name: "Shopping", order: 0 }, todo: { name: "To do", order: 1 } };
const STARTER = ["Milk", "Eggs", "Bread", "Butter", "Bananas", "Apples", "Coffee", "Cheese", "Yogurt", "Pasta", "Rice", "Toilet paper"];
const TIDY_AFTER_MS = 7 * 24 * 3600_000; // ticked things older than this are tidied away
const MORE = "__more";

const $ = (id) => document.getElementById(id);
const phone = () => Meadow.layout === "phone";
const key = (text) => String(text).trim().toLowerCase();
/** One line, at most 80 letters; "milk" becomes "Milk" (but "iPad" stays "iPad"). */
const clean = (text) => {
  const t = String(text ?? "").replace(/\s+/g, " ").trim().slice(0, LIMIT.text);
  return /^\p{Ll}(?!\p{Lu})/u.test(t) ? t[0].toUpperCase() + t.slice(1) : t;
};
const things = (n) => `${n} ${n === 1 ? "thing" : "things"}`;

// Every change goes to the brain through write(), so a list read from the brain while a change is on its way
// (and so doesn't have it yet) never replaces what this page already shows.
let pending = 0, writes = 0;
// Hub removes the whole editor on Back. Let it wait until the last write
// from this gesture, including the next item after a comma, has settled.
let saving = false, saveFailed = false;
function beginSave() {
  if (saving || !phone() || parent === window) return;
  saving = true;
  saveFailed = false;
  parent.postMessage({ type: "meadow:saving", busy: true }, "*");
}
function endSave() {
  // A resolved write can queue the next one in its promise continuation.
  if (!saving || pending) return;
  saving = false;
  parent.postMessage({ type: "meadow:saving", busy: false, ok: !saveFailed }, "*");
}
function records(kind) {
  const r = Meadow.records(kind);
  // Draw each tap immediately, but save in tap order. A tick can otherwise
  // reach the home before the add it belongs to. Count queued writes too.
  let tail = Promise.resolve();
  async function write(fn) {
    beginSave();
    pending++; writes++;
    const result = tail.then(fn);
    tail = result.catch(() => {}); // report this error to its caller and let the next tap proceed
    try { return await result; } finally {
      if (!--pending) {
        if (saving) setTimeout(endSave, 0);
        void refresh();
      }
    }
  }
  return {
    list: () => r.list(), onChange: (fn) => r.onChange(fn),
    add: (data, id) => write(() => r.add(data, id)), change: (id, data, ifRev) => write(() => r.change(id, data, ifRev)),
    remove: (ids) => write(() => r.remove(ids)), restore: (ids) => write(() => r.restore(ids)),
  };
}
const LISTS = records("list"), ITEMS = records("item"), USUALS = records("usual");

let lists = [], items = [], usuals = [];
let current = "shopping";
let fieldList = null;
const drafts = new Map(); // unsent typing stays with its list while switching
let loading = 0;
let editing = null;   // the item open in the change sheet
let naming = null;    // "new" or a list id, in the name sheet

// ---- the household's lists, as this page last heard them -----------------------------------------------------------
const sortedLists = () => [...lists].sort((a, b) => (a.data.order ?? 0) - (b.data.order ?? 0) || a.at - b.at);
const listOf = (id) => lists.find((l) => l.id === id) ?? null;
const nameOf = (id) => listOf(id)?.data.name ?? FIXED[id]?.name ?? "this list";
const itemsOf = (id) => items.filter((i) => i.data.list === id);
const leftOn = (id) => itemsOf(id).filter((i) => !i.data.done).length;
/** Unticked first, in the order added; ticked below. */
const shown = (id) => { const all = itemsOf(id); return [...all.filter((i) => !i.data.done), ...all.filter((i) => i.data.done)]; };

async function load() {
  const n = ++loading, w = writes;
  const [l, i, u] = await Promise.all([LISTS.list(), ITEMS.list(), USUALS.list()]);
  if (n !== loading) return false; // a newer load is on its way
  if (pending || w !== writes) return false; // a change went out meanwhile; it reads again when that is saved
  lists = l; items = i; usuals = u;
  return true;
}
let started = false; // nothing is drawn before the first list is chosen
async function refresh() {
  if (!started) return;
  try { if (await load()) draw(); } catch (e) { say(e.message); }
}

/** Shopping and To do exist from the start. Their ids are fixed, so two screens opening at once make them once. */
async function makeFixed() {
  for (const [id, data] of Object.entries(FIXED)) if (!listOf(id)) await LISTS.add({ ...data }, id);
}

/** Up to twelve usual things not on the list now: the household's own most used first, then (on Shopping) the starter set. */
function usualFor(listId) {
  const onList = new Set(itemsOf(listId).filter((i) => !i.data.done).map((i) => key(i.data.text)));
  const seen = new Set(), out = [];
  const own = usuals.filter((u) => u.data.list === listId).sort((a, b) => b.data.count - a.data.count || b.data.last - a.data.last);
  for (const u of own) { const k = key(u.data.text); if (seen.has(k)) continue; seen.add(k); if (!onList.has(k)) out.push(u.data.text); }
  if (listId === "shopping") for (const s of STARTER) { const k = key(s); if (!seen.has(k) && !onList.has(k)) { seen.add(k); out.push(s); } }
  return out.slice(0, 12);
}

// ---- drawing -------------------------------------------------------------------------------------------------------
// Leave unchanged tap targets in place. Replacing a button between pointerdown
// and pointerup cancels a real tap, even if the replacement looks identical.
let drawnRows = "", drawnChips = "", drawnTabs = "";
function draw() {
  if (!listOf(current)) current = listOf("shopping") ? "shopping" : sortedLists()[0]?.id ?? "shopping";
  const name = nameOf(current), all = shown(current), left = leftOn(current), ticked = all.length - left;
  if (fieldList !== current) {
    if (fieldList && listOf(fieldList)) drafts.set(fieldList, $("field").value);
    $("field").value = drafts.get(current) ?? "";
    fieldList = current;
    for (const id of drafts.keys()) if (!listOf(id)) drafts.delete(id);
  }
  document.title = `Lists · ${name}`;
  $("name").textContent = name;
  $("switch-name").textContent = name;
  $("count").textContent = !all.length ? "" : left ? things(left) : "All ticked";
  $("sub").textContent = !all.length ? "" : [left ? `${things(left)} to go` : "All ticked", ticked && left ? `${ticked} ticked` : ""].filter(Boolean).join(" · ");
  $("field").label = `Add to ${name}`;
  $("field").placeholder = current === "shopping" ? "Milk, eggs…" : "Type, then Enter";
  drawTabs();

  const list = $("list");
  const tap = phone() ? "open" : "toggle";
  const rows = all.slice(0, LIMIT.items).map((i) => ({ id: i.id, text: i.data.text, done: Boolean(i.data.done) }));
  const rowKey = JSON.stringify([current, tap, rows]);
  if (rowKey !== drawnRows) {
    drawnRows = rowKey;
    list.tap = tap;
    list.items = rows;
  }
  list.hidden = !all.length;
  if (flashing.size) queueMicrotask(() => showFlashes()); // after the list has drawn itself
  $("cut").hidden = all.length <= LIMIT.items;
  $("cut").textContent = `And ${all.length - LIMIT.items} more. Clear ticked things to see them.`;

  const chips = usualFor(current);
  const chipKey = JSON.stringify([current, chips]);
  if (chipKey !== drawnChips) {
    drawnChips = chipKey;
    $("chips").replaceChildren(...chips.map((text) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.addEventListener("click", () => add(current, [text]));
      return b;
    }));
  }
  $("again").hidden = !chips.length;
  // On the wall the usual things stay in reach under the list; on a phone they follow it.
  const again = $("again");
  if (phone() && again.parentElement !== $("scroll")) $("scroll").append(again);
  if (!phone() && again.parentElement !== document.querySelector("main")) $("wrong").before(again);

  const empty = $("empty");
  empty.hidden = Boolean(all.length);
  empty.heading = `Nothing on ${name}`;
  empty.text = phone()
    ? (chips.length ? "Type above to add the first thing, or tap a usual one." : "Type above to add the first thing.")
    : (chips.length ? "Tap a usual thing below, or add one from a phone." : "Add the first thing from a phone.");

  $("clear").hidden = !ticked;
  $("clear").textContent = ticked === 1 ? "Clear ticked" : `Clear ${ticked} ticked`;
  document.querySelector(".foot").classList.toggle("bare", phone() && !ticked);
  $("opt-remove").hidden = Boolean(FIXED[current]);
  $("opt-fixed").hidden = !FIXED[current];
  $("opt-fixed").textContent = `${name} is always here, so it can't be removed.`;
  $("options-sheet").heading = name;
  $("opt-pin").textContent = pinned(listOf(current)) ? "Take it off the wall" : "Show on the wall today";
  document.body.hidden = false;
  requestAnimationFrame(edge);
}

/** A list that goes on below the fold fades out at the bottom, so it reads as "more below", not as cut off. */
function edge() {
  const s = $("scroll");
  s.classList.toggle("more-below", s.scrollTop + s.clientHeight < s.scrollHeight - 2);
}
$("scroll").addEventListener("scroll", edge, { passive: true });
addEventListener("resize", edge);

/** Tabs on the wall: up to five lists; past five, four and a More tab that opens the rest. */
function drawTabs() {
  const all = sortedLists();
  let options = all.map((l) => ({ value: l.id, label: l.data.name }));
  if (options.length > 5) {
    const first = options.slice(0, 4);
    if (!first.some((o) => o.value === current)) first[3] = options.find((o) => o.value === current) ?? first[3];
    options = [...first, { value: MORE, label: `More (${all.length - 4})` }];
  }
  const tabs = $("tabs");
  tabs.hidden = options.length < 2;
  const tabKey = JSON.stringify(options);
  if (tabKey !== drawnTabs) {
    drawnTabs = tabKey;
    tabs.options = options;
  }
  if (tabs.value !== current) tabs.value = current;
}

function say(words, where = "wrong") {
  const n = $(where);
  n.textContent = words ?? "";
  n.hidden = !words;
}

/** The brain answered no, or didn't answer: say so, and draw what is really saved. */
async function failed(e, where) {
  saveFailed = true;
  say(e?.message || "That didn't work. Try again.", where);
  try { if (await load()) draw(); } catch { /* the words already say it */ }
}

const flashing = new Map(); // item id -> until when it shows as flashed (it survives the list being drawn again)
function flash(id) {
  window.__listsFlashed = (window.__listsFlashed ?? 0) + 1; // for checks: how many times something flashed
  flashing.set(id, performance.now() + 1200);
  showFlashes(true);
  setTimeout(showFlashes, 1250);
}
function showFlashes(scroll = false) {
  const t = performance.now();
  for (const row of $("list").querySelectorAll(".tick-row")) {
    const on = (flashing.get(row.dataset.id) ?? 0) > t;
    row.classList.toggle("flash", on);
    if (on && scroll) row.scrollIntoView({ block: "nearest" });
  }
  for (const [id, until] of flashing) if (until <= t) flashing.delete(id);
}
// The kit draws its widgets again whenever the household's people may have changed (today: with every state from
// the screen), so a flash is put back after that too.
document.addEventListener("meadow-people", () => { if (flashing.size) setTimeout(showFlashes, 0); }); // after the widgets have drawn

// ---- changing things ------------------------------------------------------------------------------------------------
async function open(listId) {
  if (listId === MORE) return showMore();
  if (!listOf(listId)) return;
  current = listId;
  say("");
  draw();
  $("scroll").scrollTop = 0;
  // Meadow remembers which list was open last, for the next screen that opens Lists.
  try { await LISTS.change(listId, { opened: Meadow.now() }); } catch { /* only a memory */ }
}

/** Add things to a list. Something already there isn't added twice: an unticked one flashes, a ticked one comes back. */
async function add(listId, texts, typed = false) {
  say("");
  const flashes = [];
  try {
    for (const raw of texts) {
      const text = clean(raw);
      if (!text) continue;
      const same = itemsOf(listId).find((i) => key(i.data.text) === key(text));
      if (same && !same.data.done) { flashes.push(same.id); continue; }
      if (same) {
        Object.assign(same.data, { done: false, doneAt: null });
        draw();
        // Another screen may have just cleared it: then it is added afresh.
        const back = await ITEMS.change(same.id, { done: false, doneAt: null }).then(() => true, () => false);
        if (!back) {
          items = items.filter((i) => i.id !== same.id);
          await addNew(listId, text);
        }
      } else {
        if (itemsOf(listId).length >= LIMIT.items) {
          const room = itemsOf(listId).some((i) => i.data.done) ? "Clear ticked ones to make room." : "Tick some off and clear them to make room.";
          throw new Error(`${nameOf(listId)} holds ${LIMIT.items} things, the most a list can. ${room}`);
        }
        await addNew(listId, text);
      }
      await countUsual(listId, text);
    }
  } catch (e) {
    // Keep the entry for review. Submitting again skips groceries already
    // on the list. Never replace newer typing or fill a different list.
    if (typed && listOf(listId)) {
      if (current !== listId && !drafts.get(listId)) drafts.set(listId, texts.join(","));
      if (current === listId && !$("field").value) $("field").value = texts.join(",");
    }
    await failed(e);
  }
  for (const id of flashes) flash(id);
}

/**
 * Put something new on a list. Its id is worked out from the list and the words, so two screens adding the same
 * thing at the same moment make one thing: the brain gives the second screen the first one's record back.
 */
async function addNew(listId, text) {
  const data = { list: listId, text, done: false };
  let id = itemId(listId, key(text));
  if (items.some((i) => i.id === id)) id = Meadow.requestId(); // that id went to something since renamed
  // A quick edit of the visible row must leave the queued add unchanged.
  items.push({ id, rev: 0, at: Meadow.now(), data: { ...data } });
  draw();
  const saved = await ITEMS.add(data, id);
  if (saved.data.list !== listId || key(saved.data.text) !== key(text)) {
    // The id is held by something renamed on another screen: this one gets an id of its own.
    const own = Meadow.requestId();
    items = items.map((i) => (i.id === id && i.rev === 0 ? { ...i, id: own } : i));
    await ITEMS.add(data, own);
  } else if (saved.data.done) {
    await ITEMS.change(id, { done: false, doneAt: null }); // ticked on another screen a moment ago: it is wanted again
  }
}

/**
 * Each time something is added, its usual count goes up (capitals don't matter). Another screen may be counting
 * the same thing at the same moment, so each count says which saved count it goes on top of, and counts again
 * from the newer one if the brain says someone got there first.
 */
let counting = Promise.resolve(); // one count at a time on this page: the next one counts on top of what this one saved
function countUsual(listId, text) {
  const next = counting.then(() => countOne(listId, text));
  counting = next.catch(() => {});
  return next;
}
async function countOne(listId, text) {
  const k = key(text), id = usualId(listId, k);
  const keep = (saved) => { usuals = [...usuals.filter((x) => x.id !== saved.id), saved]; };
  for (let tries = 0; ; tries++) {
    const t = Meadow.now();
    const u = usuals.find((x) => x.data.list === listId && key(x.data.text) === k);
    try {
      if (u) return keep(await USUALS.change(u.id, { count: u.data.count + 1, last: t }, u.rev));
      const saved = await USUALS.add({ list: listId, text, count: 1, last: t }, id);
      keep(saved);
      if (saved.data.count === 1 && saved.data.last === t) return; // made here, just now
      // Another screen made it at the same moment: count on top of theirs.
    } catch (e) {
      if (tries >= 5) throw e;
      usuals = await USUALS.list(); // someone changed or removed it just now: look again
    }
  }
}
/** One usual record per list and word, whichever screen adds it first; and one thing on a list per word. */
const usualId = (listId, k) => `u-${listId}-${hash(k)}`.slice(0, 64);
const itemId = (listId, k) => `i-${hash(listId)}-${hash(k)}`;
function hash(text) {
  let h = 0x811c9dc5;
  for (const c of text) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

async function tick(id, done) {
  const it = items.find((i) => i.id === id);
  if (!it) return;
  const t = Meadow.now();
  Object.assign(it.data, { done, doneAt: done ? t : null });
  say("");
  draw(); // ticked things go below at once
  try { await ITEMS.change(id, { done, doneAt: done ? t : null }); } catch (e) { await failed(e); }
}

async function clearTicked() {
  const gone = itemsOf(current).filter((i) => i.data.done);
  if (!gone.length) return;
  const ids = gone.map((i) => i.id);
  items = items.filter((i) => !ids.includes(i.id));
  draw();
  try {
    await ITEMS.remove(ids);
    Meadow.undo(gone.length === 1 ? `Cleared ${gone[0].data.text}` : `Cleared ${gone.length} ticked things`, () => restore(ids));
  } catch (e) { await failed(e); }
}

async function restore(ids, listIds = []) {
  try {
    if (listIds.length) await LISTS.restore(listIds);
    await ITEMS.restore(ids);
  } catch (e) { await failed(e); }
}

/** Ticked things more than seven days old are tidied away, so a list never grows a long tail. Also old one-off usual things. */
async function tidy() {
  if (Meadow.unseen || document.visibilityState === "hidden") return;
  const t = Meadow.now();
  const old = items.filter((i) => i.data.done && (i.data.doneAt ?? i.changed ?? 0) < t - TIDY_AFTER_MS).map((i) => i.id);
  if (old.length) { items = items.filter((i) => !old.includes(i.id)); await ITEMS.remove(old); }
  const extra = [];
  for (const l of lists) {
    const own = usuals.filter((u) => u.data.list === l.id).sort((a, b) => b.data.count - a.data.count || b.data.last - a.data.last);
    extra.push(...own.slice(LIMIT.usuals).map((u) => u.id));
  }
  if (extra.length) { usuals = usuals.filter((u) => !extra.includes(u.id)); await USUALS.remove(extra); }
}

// ---- phone: change one thing ----------------------------------------------------------------------------------------
function openItem(id) {
  const it = items.find((i) => i.id === id);
  if (!it) return;
  editing = it;
  const sheet = $("item-sheet");
  sheet.eyebrow = nameOf(it.data.list);
  sheet.heading = "Change";
  $("item-field").value = it.data.text;
  say("", "item-wrong");
  sheet.show();
}

async function saveItem() {
  const it = editing;
  if (!it) return;
  const text = clean($("item-field").value);
  if (!text) return say("Type what it is, or tap Remove.", "item-wrong");
  if (itemsOf(it.data.list).some((i) => i.id !== it.id && key(i.data.text) === key(text))) return say(`${text} is already on ${nameOf(it.data.list)}.`, "item-wrong");
  $("item-sheet").close("button");
  if (text === it.data.text) return;
  it.data.text = text;
  draw();
  try { await ITEMS.change(it.id, { text }); } catch (e) { await failed(e); }
}

async function removeItem() {
  const it = editing;
  if (!it) return;
  $("item-sheet").close("button");
  items = items.filter((i) => i.id !== it.id);
  draw();
  try {
    await ITEMS.remove([it.id]);
    Meadow.undo(`Removed ${it.data.text}`, () => restore([it.id]));
  } catch (e) { await failed(e); }
}

// ---- phone: lists ---------------------------------------------------------------------------------------------------
function listButton(l, onPick) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `wide choice${l.id === current ? " on" : ""}`;
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = l.data.name;
  const n = document.createElement("span");
  n.className = "n";
  const left = leftOn(l.id);
  n.textContent = left ? things(left) : l.id === "shopping" ? "Nothing to buy" : "Nothing on it";
  b.append(name, n);
  b.addEventListener("click", onPick);
  return b;
}

function showSwitch() {
  $("switch-lists").replaceChildren(...sortedLists().map((l) => listButton(l, () => { $("switch-sheet").close("button"); open(l.id); })));
  $("new-list").hidden = lists.length >= LIMIT.lists;
  $("switch-sheet").show();
}

function showMore() {
  $("tabs").value = current;
  const first = new Set($("tabs").options.map((o) => o.value));
  const rest = sortedLists().filter((l) => !first.has(l.id));
  $("more-lists").replaceChildren(...rest.map((l) => listButton(l, () => { $("more-sheet").close("button"); open(l.id); })));
  $("more-sheet").show();
}

/**
 * One sheet in place of another (Lists → New list, Options → Copy list). The new one is up before the old one goes,
 * so the screen hears "a sheet is open" throughout: on a phone that stays one step of its back button, and the
 * phone never closes the new sheet while it takes back the old one's step.
 */
function swapSheet(to, ...from) {
  to.show();
  to.draw();
  for (const s of from) s.close("button");
}

function showName(which) {
  naming = which;
  const sheet = $("name-sheet");
  sheet.eyebrow = which === "new" ? "Lists" : nameOf(which);
  sheet.heading = which === "new" ? "New list" : "Rename";
  $("name-field").value = which === "new" ? "" : nameOf(which);
  $("name-field").placeholder = which === "new" ? "Hardware store, Packing…" : "";
  say("", "name-wrong");
  swapSheet(sheet, $("switch-sheet"), $("options-sheet"));
}

async function saveName() {
  const name = String($("name-field").value ?? "").replace(/\s+/g, " ").trim().slice(0, LIMIT.name);
  if (!name) return say("Give the list a name.", "name-wrong");
  if (lists.some((l) => l.id !== naming && key(l.data.name) === key(name))) return say(`There's already a list called ${name}.`, "name-wrong");
  if (naming === "new") {
    if (lists.length >= LIMIT.lists) return say(`Meadow keeps up to ${LIMIT.lists} lists. Remove one to make another.`, "name-wrong");
    const id = Meadow.requestId(), data = { name, order: Math.max(1, ...lists.map((l) => l.data.order ?? 0)) + 1, opened: Meadow.now() };
    try {
      await LISTS.add(data, id);
      lists.push({ id, rev: 1, at: Meadow.now(), data });
      $("name-sheet").close("button");
      current = id;
      draw();
    } catch (e) { saveFailed = true; say(e.message, "name-wrong"); }
    return;
  }
  const l = listOf(naming);
  if (!l) return $("name-sheet").close("button");
  $("name-sheet").close("button");
  l.data.name = name;
  draw();
  try { await LISTS.change(l.id, { name }); } catch (e) { await failed(e); }
}

async function removeList() {
  const l = listOf(current);
  $("options-sheet").close("button");
  if (!l || FIXED[l.id]) return;
  const ids = itemsOf(l.id).map((i) => i.id);
  lists = lists.filter((x) => x.id !== l.id);
  items = items.filter((i) => i.data.list !== l.id);
  current = "shopping";
  draw();
  try {
    if (ids.length) await ITEMS.remove(ids);
    await LISTS.remove([l.id]);
    Meadow.undo(`Removed ${l.data.name}`, async () => { await restore(ids, [l.id]); current = l.id; if (await load()) draw(); });
  } catch (e) { await failed(e); }
}

// ---- Shoulds: copy a list; show a list on the wall today -----------------------------------------------------------
function copyList() {
  const name = nameOf(current);
  const left = itemsOf(current).filter((i) => !i.data.done).map((i) => i.data.text);
  const text = left.length ? `${name}\n${left.map((t) => `- ${t}`).join("\n")}` : `${name}: nothing on it`;
  const area = $("copy-text");
  area.value = text;
  swapSheet($("copy-sheet"), $("options-sheet"));
  area.focus();
  area.select();
  let copied = false;
  try { copied = document.execCommand("copy"); } catch { copied = false; }
  $("copy-said").textContent = copied
    ? `Copied ${things(left.length)}. Paste it into a message to take it with you.`
    : "Select the words below and copy them, to paste into a message.";
  if (!copied) navigator.clipboard?.writeText(text).then(() => { $("copy-said").textContent = `Copied ${things(left.length)}. Paste it into a message to take it with you.`; }, () => {});
}

const pinned = (l) => Boolean(l?.data.pinnedUntil && l.data.pinnedUntil > Meadow.now());

async function togglePin() {
  $("options-sheet").close("button");
  const l = listOf(current);
  if (!l) return;
  const on = !pinned(l);
  // One list at a time on the painting: showing this one takes any other down.
  const others = lists.filter((x) => x.id !== l.id && pinned(x));
  l.data.pinnedUntil = on ? Meadow.at("24:00") : null;
  for (const o of others) o.data.pinnedUntil = null;
  draw();
  try {
    for (const o of others) await LISTS.change(o.id, { pinnedUntil: null });
    await LISTS.change(l.id, { pinnedUntil: on ? Meadow.at("24:00") : null });
  } catch (e) { await failed(e); }
}

// ---- what shows on Today, and on the painting when asked -----------------------------------------------------------
function whatMatters() {
  const goodUntil = Meadow.at("24:00");
  const entries = [];
  const withThings = sortedLists().map((l) => ({ l, n: leftOn(l.id) })).filter((x) => x.n > 0);
  if (withThings.length) {
    // A card draws at most four lines (src/shell/cards.js), so past four the card says how many more.
    const rows = withThings.map(({ l, n }) => ({ name: l.data.name, left: things(n) }));
    entries.push({
      card: "summary", level: "board", until: goodUntil,
      data: { lists: rows.slice(0, 4), more: rows.length > 4 ? `And ${rows.length - 4} more ${rows.length - 4 === 1 ? "list" : "lists"}` : "" },
      reason: rows.map((r) => `${r.name} · ${r.left}`).join(", ").slice(0, 120),
    });
  }
  const pin = lists.find(pinned);
  if (pin) {
    const left = itemsOf(pin.id).filter((i) => !i.data.done).map((i) => i.data.text);
    entries.push({
      card: "pinned", level: "today", until: Math.min(goodUntil, pin.data.pinnedUntil),
      // The card's title says how many; the line under it names the first five.
      data: { id: pin.id, name: pin.data.name, left: left.length ? things(left.length) : "All done", first: left.slice(0, 5).join(" · ") },
      reason: `${pin.data.name} was put on the wall for today`.slice(0, 120),
    });
  }
  return { goodUntil, entries };
}

// ---- wiring ---------------------------------------------------------------------------------------------------------
$("tabs").addEventListener("change", (e) => open(e.detail.value));
$("list").addEventListener("toggle", (e) => { void tick(e.detail.id, e.detail.done); });
$("list").addEventListener("open", (e) => openItem(e.detail.id));
$("clear").addEventListener("click", clearTicked);
$("switch").addEventListener("click", showSwitch);
$("options").addEventListener("click", () => $("options-sheet").show());
$("new-list").addEventListener("click", () => showName("new"));
$("opt-rename").addEventListener("click", () => showName(current));
$("opt-remove").addEventListener("click", removeList);
$("opt-copy").addEventListener("click", copyList);
$("opt-pin").addEventListener("click", togglePin);
$("name-save").addEventListener("click", saveName);
$("name-field").addEventListener("enter", saveName);
$("item-save").addEventListener("click", saveItem);
$("item-field").addEventListener("enter", saveItem);
$("item-remove").addEventListener("click", removeItem);

function addTyped() {
  const field = $("field");
  const texts = String(field.value ?? "").split(",");
  field.clear();
  field.focus(); // ready for the next one
  void add(current, texts, true);
}
$("field").addEventListener("enter", addTyped);
$("add").addEventListener("click", addTyped);

(async () => {
  await Meadow.ready;
  await Promise.all(["meadow-checklist", "meadow-tabs", "meadow-sheet", "meadow-field", "meadow-empty"].map((t) => customElements.whenDefined(t)));
  document.documentElement.dataset.layout = phone() ? "phone" : "wall";
  try {
    await load();
    // Loaded unseen (only to say what shows on Today), the page changes nothing: the first screen someone looks at
    // makes Shopping and To do.
    if (!Meadow.unseen) { await makeFixed(); await load(); }
  } catch (e) {
    say(e.message);
  }
  // Which list: the one a card or link asked for, else the one open last.
  const asked = Meadow.opened?.view;
  const pin = asked === "pinned" ? lists.find(pinned) : null;
  const last = [...lists].sort((a, b) => (b.data.opened ?? 0) - (a.data.opened ?? 0))[0];
  current = pin?.id ?? (asked && listOf(asked) ? asked : last?.data.opened ? last.id : "shopping");
  started = true;
  draw();
  try { await tidy(); } catch { /* tidying can wait for the next time */ }
  draw();

  LISTS.onChange(refresh);
  ITEMS.onChange(refresh);
  USUALS.onChange(refresh);
  Meadow.whatMatters(async () => { if (await load()) draw(); return whatMatters(); });
})();
