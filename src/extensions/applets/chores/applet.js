// Chores: who has what to do today, ticked off on the wall. Set up in Hub or on a phone.
//
// Records (applet.json): chore { title, who?, repeat?, day?, band?, stars?, paused? } and
// done { chore, on, by?, at, stars? }. A done record's id is the chore's id plus the day, so two taps at once
// (or the wall and a phone) tick it once. Unticking removes it. The brain copies the chore's stars into the tick
// (`copy:chore.stars`), so a tick is worth what the chore says when it is ticked, whatever a page sends.
// Old ticks don't pile up: the brain folds a month that ended more than a week ago into one `earned` record per
// person (who, stars, month), which Stars counts in their place, and erases its ticks (`fold` in applet.json; the
// brain does it once a day, whatever screens are on). A tick is for today (`on` is a `recentday`), and keeps its
// chore, day and stars: to change one, Chores removes it and adds a new one. It never changes a `done`.
// What matters: a dated list for today and tomorrow (Meadow.whatMatters), good until the midnight after tomorrow.

// When the "Chores left" card rises, kept in one place to be tuned after living with them.
export const TIMES = { schoolDay: "16:00", weekend: "10:00", until: "21:00", doneFor: 30 * 60_000, morningFrom: "07:00", morningUntil: "08:30" };
const BANDS = [["", "Any time"], ["morning", "Morning"], ["afternoon", "After school"], ["evening", "Evening"]];
const BAND_LABEL = Object.fromEntries(BANDS);
const COMMON = ["Make the bed", "Feed the cat", "Set the table", "Dishes", "Take out the trash", "Homework", "Tidy your room", "Laundry", "Water the plants"];

const M = window.Meadow;
const $ = (id) => document.getElementById(id);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const starsText = (n) => (n > 0 ? "★".repeat(Math.min(3, n)) : "");

let chores = [], dones = [];
let view = "today";

await M.ready;
await customElements.whenDefined("meadow-checklist");
const choreRecords = M.records("chore"), doneRecords = M.records("done");
const phone = M.layout === "phone";
// A card or a link may open Chores at a view: "today" (the card) or, on a phone, "all".
if (phone && M.opened?.view === "all") view = "all";

// ---- reading -------------------------------------------------------------------------------------------------------
// Lists can come back out of order (a slow one after a newer one). An older answer never replaces a newer one.
let asked = 0, kept = 0;
async function load() {
  const mine = ++asked;
  const got = await Promise.all([choreRecords.list(), doneRecords.list()]);
  if (mine > kept) { kept = mine; [chores, dones] = got; }
}
// A tick that is still being saved: chore id -> ticked or not. Until the brain has it, the screen shows the tap,
// not what an older list says.
const saving = new Map();
const isDue = (c, day) => !c.data.paused && (c.data.repeat ? M.repeat.dueOn(c.data.repeat, day) : c.data.day === day);
const doneOn = (day) => new Map(dones.filter((d) => d.data.on === day).map((d) => [d.data.chore, d]));
// Morning, after school, evening, then any time.
const bandOrder = (c) => ({ morning: 1, afternoon: 2, evening: 3 })[c.data.band] ?? 4;

/** Whose chores come first: the household's order, then people who have left, then "for anyone". */
function whoOrder() {
  const order = new Map(M.people().map((p, i) => [p.id, i]));
  return (who) => (!who ? 1e6 : order.has(who) ? order.get(who) : 1e5);
}
function sortChores(list) {
  const rank = whoOrder();
  return [...list].sort((a, b) => rank(a.data.who) - rank(b.data.who) || bandOrder(a) - bandOrder(b) || a.at - b.at);
}
const nameOf = (who) => (!who ? "Anyone" : M.person(who)?.name ?? "Someone who left");

/** Per person, for one day: [{ who, name, due, left }] in the household's order. */
function tally(day) {
  const ticked = doneOn(day);
  const out = new Map();
  for (const c of sortChores(chores.filter((c) => isDue(c, day)))) {
    const who = c.data.who ?? "";
    if (!out.has(who)) out.set(who, { who, name: nameOf(who), due: 0, left: 0 });
    const t = out.get(who);
    t.due++;
    if (!ticked.has(c.id)) t.left++;
  }
  return [...out.values()];
}

/** Per person, for one day: how many morning chores are left. */
function morningLeft(day) {
  const ticked = doneOn(day);
  const out = new Map();
  for (const c of sortChores(chores.filter((c) => isDue(c, day) && c.data.band === "morning" && !ticked.has(c.id)))) {
    const who = c.data.who ?? "";
    if (!out.has(who)) out.set(who, { who, name: nameOf(who), left: 0 });
    out.get(who).left++;
  }
  return [...out.values()];
}

// ---- what matters, for the painting and Today ------------------------------------------------------------------------
function whatMatters() {
  const now = M.now();
  const today = M.today(), tomorrow = M.days.addDays(today, 1);
  const goodUntil = M.at("24:00", tomorrow);
  const entries = [];
  for (const day of [today, tomorrow]) {
    const people = tally(day);
    if (!people.length) continue;
    const left = people.reduce((n, p) => n + p.left, 0);
    const start = M.at("00:00", day), end = M.at("24:00", day);
    // Each row carries its person's color (0, grey, for anyone and for someone who has left). Every row goes in:
    // the screen cuts a card to what fits (four on the painting, two in company, six on Today) and says "+N more".
    const color = (p) => ({ color: (p.who && Number(M.person(p.who)?.color)) || 0 });
    // All day on the Today board: each person and how many are left.
    entries.push({
      card: "left", level: "board", from: start, until: end,
      data: { title: left ? `${plural(left, "chore")} left` : "All done today", people: people.map((p) => ({ who: p.who || undefined, ...color(p), name: p.name, left: p.left ? `${p.left} left` : "Done" })) },
      reason: left ? `${plural(left, "chore")} ${left === 1 ? "is" : "are"} left today` : "Today's chores are all done",
    });
    const weekend = [0, 6].includes(M.days.weekdayOf(day));
    // On school days, early: who still has morning chores (a Should).
    const mornings = weekend ? [] : morningLeft(day);
    if (mornings.length) {
      const n = mornings.reduce((k, p) => k + p.left, 0);
      entries.push({
        card: "left", level: "today", from: M.at(TIMES.morningFrom, day), until: M.at(TIMES.morningUntil, day),
        data: { title: `${plural(n, "morning chore")} left`, people: mornings.map((p) => ({ who: p.who || undefined, ...color(p), name: p.name, left: `${p.left} left` })) },
        reason: `${plural(n, "morning chore")} ${n === 1 ? "is" : "are"} left`,
      });
    }
    if (left) {
      const some = people.filter((p) => p.left);
      entries.push({
        card: "left", level: "today", from: M.at(weekend ? TIMES.weekend : TIMES.schoolDay, day), until: M.at(TIMES.until, day),
        data: { title: `${plural(left, "chore")} left`, people: some.map((p) => ({ who: p.who || undefined, ...color(p), name: p.name, left: `${p.left} left` })) },
        reason: `${plural(left, "chore")} ${left === 1 ? "is" : "are"} left today`,
      });
    } else if (day === today) {
      const last = Math.max(0, ...dones.filter((d) => d.data.on === day).map((d) => d.data.at));
      if (last) entries.push({ card: "done", level: "fyi", from: last, until: last + TIMES.doneFor, data: { title: "Today's chores are all done", detail: "" }, reason: "Everyone has done their chores" });
    }
  }
  return { goodUntil, entries: entries.filter((e) => e.until > now && e.from < e.until) };
}
M.whatMatters(async () => { await load(); return whatMatters(); });

// ---- old ticks -------------------------------------------------------------------------------------------------------
// The brain keeps at most 2,000 records of a kind, and a family of four makes that many ticks in half a year. Only
// today's ticks are ever shown or changed here; the older ones matter to Stars alone, as a sum. So the brain folds
// each month that ended more than a week ago into one `earned` record per person and erases its ticks (`fold` in
// applet.json). Nothing here does it: a page may be a phone, or never open at all.

// ---- ticking ---------------------------------------------------------------------------------------------------------
async function tick(chore, done, by) {
  const day = M.today(), id = `${chore.id}-${day}`;
  saving.set(chore.id, done);
  try {
    if (done) {
      const data = { chore: chore.id, on: day, at: M.now() };
      const who = by ?? chore.data.who;
      if (who) data.by = who;
      await M.saving(doneRecords.add(data, id));
    } else {
      await M.saving(doneRecords.remove([id]));
    }
  } catch (e) {
    say(e.message);
  }
  await refresh();
  if (saving.get(chore.id) === done) { saving.delete(chore.id); draw(); }
}

let asking = null; // the chore "Who did it?" is about
$("who-pick").addEventListener("change", (e) => {
  const chore = asking;
  asking = null;
  $("who-sheet").close("button");
  if (chore) void tick(chore, true, e.detail.value || undefined);
});
$("who-skip").addEventListener("click", () => { const chore = asking; asking = null; if (chore) void tick(chore, true); });
$("who-sheet").addEventListener("close", () => { if (asking) { asking = null; draw(); } }); // Cancel: the box goes back

function askWho(chore) {
  asking = chore;
  const pick = $("who-pick");
  pick.value = "";
  pick.people = M.people();
  $("who-sheet").eyebrow = chore.data.title;
  $("who-sheet").show();
}

// ---- drawing ---------------------------------------------------------------------------------------------------------
function say(words) {
  let n = $("problem");
  if (!words) { n?.remove(); return; }
  if (!n) { n = document.createElement("meadow-notice"); n.id = "problem"; n.setAttribute("tone", "wrong"); $("main").prepend(n); }
  n.textContent = words;
}

function drawToday() {
  const day = M.today();
  const ticked = doneOn(day);
  const due = sortChores(chores.filter((c) => isDue(c, day)));
  const weekday = M.days.dayText(day).split(",")[0];
  const doneCount = due.filter((c) => ticked.has(c.id)).length;
  const all = due.length > 0 && doneCount === due.length;
  // "All done" is its own part, on a line under the day (chores.css).
  $("heading").replaceChildren(`Today · ${weekday}`, ...(all ? [Object.assign(document.createElement("span"), { className: "all-done", textContent: "All done" })] : []));
  const ring = $("ring");
  ring.hidden = !due.length;
  ring.setAttribute("value", String(doneCount));
  ring.setAttribute("of", String(due.length));
  ring.setAttribute("label", `${doneCount} of ${due.length} done`); // the heading already says "All done"

  const main = $("main");
  if (!chores.length) {
    main.className = "low";
    // On a phone the one way to start is the Add chore button at the foot; the wall can't type.
    main.replaceChildren(empty("No chores yet", phone ? "Tap Add chore to say what, who and which days." : "Set them up on a phone: open Meadow there and tap Chores.", "", true));
    return;
  }
  if (!due.length) {
    main.className = "low";
    main.replaceChildren(empty("Nothing to do today", nextText(day), ""));
    return;
  }
  main.className = "";
  // Someone who has left the household: their chores stay under a grey chip, named, until given to someone else.
  const left = new Map();
  const whoOf = (who) => {
    if (!who || M.person(who)) return who ?? "";
    if (!left.has(who)) left.set(who, { id: who, name: "Someone who left", color: 0, emoji: "?" });
    return left.get(who);
  };
  const items = due.map((c) => {
    const d = ticked.get(c.id);
    // Any-time chores come last, headed "Any time" when the person also has chores at set times.
    const banded = due.some((x) => x.data.who === c.data.who && BAND_LABEL[x.data.band] && x.data.band);
    const band = c.data.band && BAND_LABEL[c.data.band] ? BAND_LABEL[c.data.band] : banded ? "Any time" : "";
    const item = { id: c.id, text: c.data.title, done: saving.has(c.id) ? saving.get(c.id) : Boolean(d), who: whoOf(c.data.who), band, trail: starsText(c.data.stars) };
    if (!c.data.who && d) item.note = d.data.by ? `Done by ${nameOf(d.data.by)}` : "Done";
    return item;
  });
  const list = document.createElement("meadow-checklist");
  list.setAttribute("group-by", "who band");
  list.setAttribute("none-label", "For anyone");
  list.items = items;
  list.addEventListener("toggle", (e) => {
    const chore = chores.find((c) => c.id === e.detail.id);
    if (!chore) return;
    if (e.detail.done && !chore.data.who && M.people().length) askWho(chore);
    else void tick(chore, e.detail.done);
  });
  main.replaceChildren(list);
}

/** "Next: Return library books, Saturday." — the next chore within two weeks, or a quiet line. */
function nextText(day) {
  for (let i = 1; i <= 14; i++) {
    const d = M.days.addDays(day, i);
    const c = sortChores(chores.filter((x) => isDue(x, d)))[0];
    if (c) return `Next: ${c.data.title}, ${window.MeadowKit?.dayLabel?.(d, day) ?? M.days.dayText(d)}.`;
  }
  return "Nobody has a chore today.";
}

/** `connect`: the way to start is on a phone, so on the wall the kit adds how to connect one. */
function empty(heading, text, action, connect = false) {
  const e = document.createElement("meadow-empty");
  if (connect) e.setAttribute("connect", "");
  e.setAttribute("heading", heading);
  e.setAttribute("text", text);
  e.setAttribute("icon", heading.startsWith("Nothing") ? "check" : "list");
  if (action) { e.setAttribute("action", action); e.addEventListener("action", () => openEdit(null)); }
  return e;
}

function whenText(c) {
  if (c.data.repeat) return M.repeat.text(c.data.repeat) || "Repeats";
  if (c.data.day) return `Once, ${M.days.dayText(c.data.day)}`;
  return "";
}

function drawAll() {
  $("heading").textContent = "All chores";
  $("ring").hidden = true;
  const main = $("main");
  if (!chores.length) {
    main.className = "low";
    main.replaceChildren(empty("No chores yet", "Tap Add chore to say what, who and which days.", ""));
    return;
  }
  main.className = "";
  const groups = new Map();
  for (const c of sortChores(chores)) {
    const who = c.data.who ?? "";
    if (!groups.has(who)) groups.set(who, []);
    groups.get(who).push(c);
  }
  const out = [];
  for (const [who, list] of groups) {
    const head = document.createElement("header");
    head.className = "who-head";
    const chip = document.createElement("meadow-person");
    if (who) chip.setAttribute("person", who);
    head.append(who ? chip : Object.assign(document.createElement("span"), { className: "anyone", textContent: "?" }));
    if (!who || !M.person(who)) head.append(Object.assign(document.createElement("span"), { className: "name", textContent: who ? "Someone who left" : "For anyone" }));
    const rows = document.createElement("ul");
    rows.className = "all";
    for (const c of list) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `chore${c.data.paused ? " paused" : ""}`;
      b.dataset.id = c.id;
      const words = document.createElement("span");
      words.className = "words";
      words.append(Object.assign(document.createElement("span"), { className: "text", textContent: c.data.title }),
        Object.assign(document.createElement("span"), { className: "note", textContent: [whenText(c), c.data.band ? BAND_LABEL[c.data.band] : "", c.data.paused ? "Paused" : ""].filter(Boolean).join(" · ") }));
      b.append(words, Object.assign(document.createElement("span"), { className: "trail", textContent: starsText(c.data.stars) }));
      b.addEventListener("click", () => openEdit(c));
      const li = document.createElement("li");
      li.append(b);
      rows.append(li);
    }
    const section = document.createElement("section");
    section.className = "group";
    section.append(head, rows);
    out.push(section);
  }
  main.replaceChildren(...out);
}

function draw() {
  const problem = $("problem")?.textContent;
  document.documentElement.dataset.view = view;
  if (view === "all" && phone) drawAll(); else drawToday();
  if (problem) say(problem);
  requestAnimationFrame(moreBelow);
}

async function refresh() {
  try { await load(); } catch (e) { say(e.message); }
  draw();
}

/** Fade the bottom edge while the list goes on below it. */
function moreBelow() {
  const m = $("main");
  m.classList.toggle("more-below", m.scrollHeight - m.scrollTop - m.clientHeight > 2);
}
$("main").addEventListener("scroll", moreBelow, { passive: true });
addEventListener("resize", moreBelow);

// ---- setting up, on a phone ------------------------------------------------------------------------------------------
let editing = null; // the chore being changed, or null when adding
let form = {};

function chipRow(el, options, value, onPick) {
  el.replaceChildren(...options.map(([v, label]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = v === value ? "on" : "";
    b.setAttribute("aria-pressed", String(v === value));
    b.addEventListener("click", () => onPick(v));
    return b;
  }));
}
function drawForm() {
  chipRow($("f-band"), BANDS, form.band, (v) => { form.band = v; drawForm(); });
  chipRow($("f-stars"), [[0, "None"], [1, "1 ★"], [2, "2 ★★"], [3, "3 ★★★"]], form.stars, (v) => { form.stars = v; drawForm(); });
  chipRow($("f-common"), COMMON.map((w) => [w, w]), null, (w) => { $("f-title").value = w; form.title = w; });
  $("f-once").hidden = form.repeat !== null;
  $("f-pause").textContent = editing?.data.paused ? "Start again" : "Pause";
}

function openEdit(chore) {
  editing = chore;
  const d = chore?.data ?? {};
  form = { title: d.title ?? "", who: d.who ?? "", repeat: chore ? d.repeat ?? null : { every: "day" }, day: d.day ?? M.today(), band: d.band ?? "", stars: d.stars ?? 0 };
  const sheet = $("edit");
  sheet.heading = chore ? chore.data.title : "Add a chore";
  sheet.eyebrow = chore ? "Change chore" : "";
  $("f-title").value = form.title;
  $("f-who").value = form.who;
  $("f-repeat").value = form.repeat;
  $("f-repeat").setAttribute("from", M.today());
  $("f-day").value = form.day;
  $("f-day").setAttribute("min", M.today());
  $("f-more").hidden = !chore;
  for (const id of ["f-save", "f-pause", "f-remove"]) $(id).disabled = false;
  $("f-save").textContent = chore ? "Save" : "Add";
  $("f-error").textContent = "";
  drawForm();
  sheet.show();
}

$("f-title").addEventListener("input", (e) => { form.title = e.detail.value; });
$("f-who").addEventListener("change", (e) => { form.who = e.detail.value; });
$("f-repeat").addEventListener("change", (e) => { form.repeat = e.detail.value; drawForm(); });
$("f-day").addEventListener("change", (e) => { form.day = e.detail.value; });

/** The chore as it will be saved, or a reason it can't be. A chore has a repeat or a day, never both. */
function formData() {
  const title = String($("f-title").value ?? form.title ?? "").trim();
  if (!title) return "Say what the chore is.";
  if (title.length > 80) return "Keep it under 80 letters.";
  const data = { title, who: form.who || null, band: form.band || null, stars: form.stars || null };
  if (form.repeat) {
    const wrong = M.repeat.check(form.repeat);
    if (wrong) return wrong;
    Object.assign(data, { repeat: form.repeat, day: null });
  } else {
    if (!M.days.isDay(form.day)) return "Pick the day.";
    Object.assign(data, { repeat: null, day: form.day });
  }
  return data;
}

function formError(message) {
  $("f-error").textContent = message;
  $("f-error").scrollIntoView({ block: "nearest" });
}

// Stay on the same form if a grown-up cancels or the answer is lost.
// An add uses one id through retries, including a second tap on Save.
async function editChore(action) {
  const chore = editing, draft = form;
  if (draft.busy || (!chore && action !== "save")) return;
  const data = action === "save" ? formData() : null;
  if (typeof data === "string") return formError(data);
  draft.busy = true;
  $("f-error").textContent = "";
  const controls = [$("f-save"), $("f-pause"), $("f-remove")];
  for (const b of controls) b.disabled = true;
  try {
    if (action === "remove") {
      await M.saving(choreRecords.remove([chore.id]));
      M.undo(`Removed ${chore.data.title}`, async () => {
        try { await M.saving(choreRecords.restore([chore.id])); }
        catch (e) { say(e.message); }
        await refresh();
      });
    } else if (action === "pause") {
      await M.saving(choreRecords.change(chore.id, { paused: chore.data.paused ? null : true }));
    } else if (chore) {
      await M.saving(choreRecords.change(chore.id, data, chore.rev));
    } else {
      draft.id ??= M.requestId();
      const fields = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null));
      await M.saving(choreRecords.add(fields, draft.id));
    }
    if (draft === form) $("edit").close("button");
    await refresh();
  } catch (err) {
    if (draft === form && $("edit").open) formError(err.message);
    else say(err.message);
  } finally {
    draft.busy = false;
    if (draft === form) for (const b of controls) b.disabled = false;
  }
}
$("f-save").addEventListener("click", () => editChore("save"));
$("f-pause").addEventListener("click", () => editChore("pause"));
$("f-remove").addEventListener("click", () => editChore("remove"));

// ---- the screen ------------------------------------------------------------------------------------------------------
// Loaded unseen, only to hand in what matters: draw nothing. The helper hands the list in and says done.
if (!M.unseen) {
if (phone) {
  $("nav").hidden = false;
  $("foot").hidden = false;
  const tabs = $("tabs");
  tabs.options = [{ value: "today", label: "Today" }, { value: "all", label: "All chores" }];
  tabs.value = view;
  tabs.addEventListener("change", (e) => { view = e.detail.value; $("foot").hidden = false; draw(); });
  $("add").addEventListener("click", () => openEdit(null));
}
choreRecords.onChange(refresh);
doneRecords.onChange(refresh);
// People or the day changed: draw again (not on every tick of the wall's clock).
let seen = "";
M.onState((s) => {
  const key = JSON.stringify([s.slices?.people, s.slices?.meadow?.day]);
  if (key !== seen) { const first = !seen; seen = key; if (!first) void refresh(); }
});
await refresh();
document.documentElement.dataset.ready = "1"; // drawn: for checks, as the other applets do
}
window.__chores = { ready: true, TIMES };
