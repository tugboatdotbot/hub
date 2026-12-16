// Meals: what's for dinner, for the next seven days, kept by Meadow, the same on the wall and on every phone.
// Wall: the week as seven rows, tonight's large; tap a day, then tap one of the household's meals.
// Phone or Hub editor: also type a meal's name (under the week, or in a day's sheet to plan it straight away).
// The classic wall's Today shows "Tonight: Tacos" all day; the painting shows it from 4:00 to 7:30 PM. Nothing planned tonight: no card.
// A new household can start with a dozen common dinners in one tap (on the wall too). The editor can rename a meal.
// At midnight the week moves on by itself.
//
// Records: a `meal` is one of the household's dinners ({ name }). A `dinner` is one day's plan ({ day, meal }),
// one record per day with the id `d-<day>`, so two screens planning the same day change one record.

import { h } from "/kit/base.js";

const M = window.Meadow;
const K = window.MeadowKit;
const $ = (id) => document.getElementById(id);
const meals = M.records("meal");
const dinners = M.records("dinner");

await M.ready; // the first state has come: Meadow.today(), Meadow.at(), Meadow.layout can be used now

const dinnerId = (day) => `d-${day}`;
const byName = (a, b) => a.data.name.localeCompare(b.data.name, undefined, { sensitivity: "base", numeric: true });

/** The seven days from today, as "2026-12-11" … */
function week() {
  const first = M.today();
  return Array.from({ length: 7 }, (_, i) => M.days.addDays(first, i));
}

/** Which meal is planned for a day, from two lists of records: its name, or "" when nothing (or a removed meal). */
function planned(day, mealList, dinnerList) {
  const plan = dinnerList.find((r) => r.data.day === day);
  const meal = plan?.data.meal && mealList.find((r) => r.id === plan.data.meal);
  return meal ? meal.data.name : "";
}

// ---- what the screen shows (declared first: the helper may ask what matters as soon as it's handed the function) ----
let shown = { meals: [], dinners: [] }, asked = 0, kept = 0;
let drawnFor = null; // the day the week was last drawn for

// ---- what Today and the painting should show -----------------------------------------------------------------------
// Worked out from the records, never from what is on the screen: an unseen page has drawn nothing.
M.whatMatters(async () => {
  const [mealList, dinnerList] = await Promise.all([meals.list(), dinners.list()]);
  const today = M.today();
  const goodUntil = M.at("24:00"); // the coming midnight: always still to come
  const meal = planned(today, mealList, dinnerList);
  if (!meal) return { goodUntil, entries: [] }; // nothing planned tonight: no card anywhere
  const tomorrow = planned(M.days.addDays(today, 1), mealList, dinnerList);
  const data = tomorrow ? { meal, tomorrow } : { meal };
  const entries = [{ card: "tonight", level: "board", data, reason: "What's for dinner tonight" }];
  if (M.now() < M.at("19:30")) {
    entries.push({ card: "tonight", level: "today", from: M.at("16:00"), until: M.at("19:30"), data, reason: "Dinner is coming up" });
  }
  return { goodUntil, entries };
});

// ---- the screen ------------------------------------------------------------------------------------------------------
let picking = null; // the day whose sheet is open, or null
let renaming = null; // the meal being renamed in the list sheet (a phone), or null

/** List again. Answers can come back out of order: an older one never replaces a newer one. */
async function load() {
  const mine = ++asked;
  const [mealList, dinnerList] = await Promise.all([meals.list(), dinners.list()]);
  if (mine <= kept) return;
  kept = mine;
  shown = { meals: mealList.sort(byName), dinners: dinnerList };
  draw();
}

const dayWord = (day) => (day === M.today() ? "Tonight" : K.dayLabel(day));
/** The day inside a sentence: "tonight", "tomorrow", "Thursday". */
const phrase = (day) => (day === M.today() ? "tonight" : day === M.days.addDays(M.today(), 1) ? "tomorrow" : K.dayLabel(day));

function draw() {
  const days = week();
  drawnFor = days[0];
  const none = shown.meals.length === 0;
  $("sub").textContent = none
    ? (M.layout === "phone" ? "Tap a day to type a dinner or pick one from the list." : "Start with some common dinners, or add your own on a phone.")
    : "Tap a day to choose its dinner.";
  $("week").replaceChildren(...days.map((day, i) => {
    const meal = planned(day, shown.meals, shown.dinners);
    const when = dayWord(day);
    return h("div", { role: "listitem" },
      h("button", {
        type: "button",
        class: i === 0 ? "day tonight" : "day",
        dataset: { day },
        "aria-label": `${i === 0 ? "Today, tonight" : when}: ${meal || "nothing planned"}`,
        onclick: () => openPick(day),
      },
      h("span", { class: "when" }, when),
      h("span", { class: meal ? "what" : "what none" }, meal || "Nothing planned")));
  }));
  $("edit").hidden = none;
  $("starters").hidden = !none;
  if (picking) fillPick(picking);
  if ($("list").open && !renaming) fillList(); // never while a name is being typed
}

/** Say what went wrong, in the brain's own words, until the next thing works. */
function say(e) {
  $("wrong").textContent = e?.message ?? "";
  $("wrong").hidden = !e;
  if (e) {
    tell("");
    $("wrong").scrollIntoView({ block: "nearest" });
    void load().catch(() => {}); // keep the original failure visible while offline
  }
}
const save = (promise) => M.saving(promise).then(() => say(null), say);
const tell = (words) => { $("added").textContent = words; $("added").hidden = !words; };

/** Plan a meal (an id, or null for nothing) for a day. One record per day, whoever saves first. */
async function plan(day, meal) {
  const id = dinnerId(day);
  const saved = shown.dinners.find((r) => r.id === id && !r.pending); // a plan shown before it's saved doesn't count
  if (saved) return dinners.change(id, { meal });
  if (!meal) return null;
  const made = await dinners.add({ day, meal }, id); // another screen may have made it first: then change it
  if (made.data.meal !== meal) await dinners.change(id, { meal });
  return made;
}

/** Show the new plan at once, save it, and offer Undo when it replaced or cleared one. */
function choose(day, meal) {
  const before = shown.dinners.find((r) => r.data.day === day)?.data.meal ?? null;
  const beforeName = planned(day, shown.meals, shown.dinners);
  if (before === meal) return;
  const rest = shown.dinners.filter((r) => r.data.day !== day);
  const saving = plan(day, meal); // decided from what was saved, before the new plan is shown
  shown = { ...shown, dinners: [...rest, { id: dinnerId(day), data: { day, meal }, pending: true }] };
  draw();
  return saving.then(() => {
    if (!beforeName) return;
    const name = meal ? planned(day, shown.meals, shown.dinners) : "";
    M.undo(name ? `${dayWord(day)}: ${name} instead of ${beforeName}` : `Took ${beforeName} off ${phrase(day)}`,
      () => save(plan(day, before)));
  });
}

// ---- the sheet for one day --------------------------------------------------------------------------------------------
function fillPick(day) {
  const sheet = $("pick");
  const current = shown.dinners.find((r) => r.data.day === day)?.data.meal ?? null;
  const hasMeal = !!planned(day, shown.meals, shown.dinners);
  sheet.eyebrow = dayWord(day);
  sheet.heading = "What's for dinner?";
  const parts = [];
  if (shown.meals.length) {
    parts.push(h("div", { class: "chips meals" }, ...shown.meals.map((r) =>
      h("button", { type: "button", class: r.id === current ? "on" : "", "aria-pressed": String(r.id === current), onclick: () => pick(day, r.id) }, r.data.name))));
  } else if (M.layout === "phone") {
    parts.push(h("button", { type: "button", class: "soft", onclick: addStarters }, STARTER_WORDS));
  } else {
    parts.push(h("meadow-empty", { heading: "No meals yet", icon: "list", action: STARTER_WORDS, onaction: addStarters, connect: true,
      text: "Start with some common dinners, or add your own on a phone." }));
  }
  // Refresh the choices without replacing an input someone is typing in.
  let choices = sheet.body.querySelector(".choices");
  if (!choices) {
    choices = h("div", { class: "choices" });
    sheet.body.append(choices);
  }
  choices.replaceChildren(...parts);
  const actions = [h("button", { type: "button", "data-close": "" }, "Cancel")];
  if (hasMeal) actions.unshift(h("button", { type: "button", class: "quiet", onclick: () => pick(day, null) }, `Clear ${phrase(day)}`));
  sheet.actions.replaceChildren(...actions);
}

function openPick(day) {
  picking = day;
  if (M.layout === "phone") {
    $("pick").body.prepend($("entry"));
    $("pick").body.scrollTop = 0;
    fieldFor(day);
  }
  fillPick(day);
  $("pick").show();
}

function pick(day, meal) {
  const changed = choose(day, meal);
  if (changed) save(changed);
  drafts.delete(day);
  closePick();
}

/** Close the day's sheet and put the field back under the week. Also runs when the sheet closes by itself. */
function closePick() {
  if (!picking) return;
  picking = null;
  if (M.layout === "phone") {
    $("field-home").append($("entry"));
    fieldFor(null);
  }
  $("pick").close();
}

// ---- the sheet with the meals list -------------------------------------------------------------------------------------
function fillList() {
  const sheet = $("list");
  if (renaming) return fillRename(renaming);
  sheet.heading = "Your meals";
  const phone = M.layout === "phone";
  sheet.body.replaceChildren(shown.meals.length
    ? h("ul", { class: "meal-list" }, ...shown.meals.map((r) => h("li", { class: "spread" },
        h("span", { class: "meal-name" }, r.data.name),
        h("span", { class: "row tight" },
          phone ? h("button", { type: "button", class: "soft", "aria-label": `Rename ${r.data.name}`, onclick: () => { renaming = r; fillList(); } }, "Rename") : null,
          h("button", { type: "button", "aria-label": `Remove ${r.data.name}`, onclick: () => removeMeal(r) }, "Remove")))))
    : h("meadow-empty", { heading: "No meals yet", icon: "list", text: phone ? "Tap Done, then Add a meal." : "Add meals on a phone.", connect: true }));
  sheet.actions.replaceChildren(h("button", { type: "button", "data-close": "" }, "Done"));
}

/** The list sheet becomes one field with the meal's name: Save renames it, Cancel goes back to the list. */
function fillRename(r) {
  const sheet = $("list");
  sheet.heading = `Rename ${r.data.name}`;
  const field = h("meadow-field", { id: "rename", label: "New name", maxlength: "60" });
  const wrong = h("meadow-notice", { tone: "wrong", hidden: true });
  const done = () => { renaming = null; fillList(); };
  const saveName = () => {
    const name = field.value.trim().replace(/\s+/g, " ");
    if (!name || name === r.data.name) return done();
    const clash = shown.meals.find((x) => x.id !== r.id && x.data.name.localeCompare(name, undefined, { sensitivity: "base" }) === 0);
    if (clash) { wrong.textContent = `${clash.data.name} is already on your list.`; wrong.hidden = false; return; }
    const was = r.data.name;
    shown = { ...shown, meals: shown.meals.map((x) => (x.id === r.id ? { ...x, data: { ...x.data, name } } : x)).sort(byName) };
    done();
    draw();
    save(meals.change(r.id, { name }).then(() => M.undo(`Renamed ${was} to ${name}`, () => save(meals.change(r.id, { name: was })))));
  };
  field.addEventListener("enter", saveName);
  field.addEventListener("input", () => { wrong.hidden = true; });
  sheet.body.replaceChildren(field, wrong);
  field.value = r.data.name;
  sheet.actions.replaceChildren(
    h("button", { type: "button", onclick: done }, "Cancel"),
    h("button", { type: "button", class: "primary", onclick: saveName }, "Save"));
  requestAnimationFrame(() => field.focus?.());
}

function removeMeal(r) {
  shown = { ...shown, meals: shown.meals.filter((x) => x.id !== r.id) };
  draw();
  save(meals.remove([r.id]).then(() => M.undo(`Removed ${r.data.name}`, () => save(meals.restore([r.id])))));
}

// ---- a new household's first meals: a dozen common dinners, in one tap ---------------------------------------------------
const STARTERS = ["Tacos", "Spaghetti", "Pizza", "Chili", "Soup", "Stir-fry", "Roast chicken", "Burgers", "Fish", "Curry", "Salad", "Leftovers"];
const STARTER_WORDS = "Start with common dinners";

/** Add the starters (each with its own id, so two screens tapping at once add each one once). Undo takes them off. */
function addStarters() {
  const ids = STARTERS.map((name) => `starter-${name.toLowerCase().replace(/[^a-z]+/g, "-")}`);
  const have = new Set(shown.meals.map((r) => r.id));
  const adding = STARTERS.map((name, i) => ({ id: ids[i], data: { name } })).filter((r) => !have.has(r.id));
  if (!adding.length) return;
  shown = { ...shown, meals: [...shown.meals, ...adding.map((r) => ({ ...r, pending: true }))].sort(byName) };
  draw(); // an open day's sheet shows them at once
  save(Promise.all(adding.map((r) => meals.add(r.data, r.id)))
    .then(() => M.undo(`Added ${adding.length} common dinners`, () => save(meals.remove(adding.map((r) => r.id))))));
}

// The list and each dinner keep separate drafts while the editor stays open.
// Keep the request id if the answer was lost so a retry can't make two meals.
const drafts = new Map();
let creating = false, retry;
function fieldFor(day) {
  $("field").label = day ? "New dinner" : "Add a meal";
  $("field").value = drafts.get(day) || "";
  $("meal-submit").textContent = day ? "Plan" : "Add";
  updateAdd();
}
function updateAdd() {
  $("meal-submit").disabled = creating || !$("field").value.trim();
}

async function addMeal(text) {
  const name = text.trim().replace(/\s+/g, " ");
  if (!name || creating) return;
  const day = picking;
  const same = shown.meals.find((r) => r.data.name.localeCompare(name, undefined, { sensitivity: "base" }) === 0);
  const id = retry?.name === name ? retry.id : M.requestId();
  creating = true;
  drafts.delete(day);
  $("field").clear();
  if (day) closePick();
  updateAdd();
  try {
    const added = same ? Promise.resolve(same) : meals.add({ name }, id);
    await M.saving(added.then((meal) => {
      if (!shown.meals.some(r => r.id === meal.id)) shown.meals.push(meal);
      if (day) return choose(day, meal.id);
    }));
    retry = null;
    say(null);
    if (!day) tell(same ? "That one is already on your list. Tap a day to plan it." : "Added to your meals. Tap a day to plan it.");
  } catch (error) {
    retry = { name, id };
    if (!drafts.has(day)) {
      drafts.set(day, name);
      if (picking === day) fieldFor(day);
    }
    say(new Error(error.message + (day ? " Tap " + dayWord(day) + " to check the plan." : "")));
  } finally {
    creating = false;
    updateAdd();
  }
}

if (!M.unseen) { // loaded unseen only to hand in what matters: draw nothing, change nothing
  $("field").addEventListener("enter", (e) => addMeal(e.detail.value));
  $("field").addEventListener("input", () => {
    drafts.set(picking, $("field").value);
    updateAdd();
    tell("");
  });
  $("meal-submit").addEventListener("click", () => addMeal($("field").value));
  $("pick").addEventListener("close", closePick);
  $("list").addEventListener("close", () => { renaming = null; });
  $("edit").addEventListener("click", () => { renaming = null; fillList(); $("list").show(); });
  $("starters").addEventListener("click", () => addStarters());
  $("starters").textContent = STARTER_WORDS;
  // At midnight the wall's day changes: the week moves on by itself, with tonight first.
  M.onState(() => { if (drawnFor && drawnFor !== M.today()) load(); });
  meals.onChange(load);   // any screen changed a meal or a plan (this one too): list again and draw
  dinners.onChange(load);
  await load();
  document.documentElement.dataset.ready = "1"; // drawn once: checks can wait for html[data-ready]
}
