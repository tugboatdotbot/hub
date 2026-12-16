// The gallery: every widget in every state worth seeing (empty, one, many, long names, eight people, ticked,
// disabled, wrong), with a sample family. /kit/gallery.html?layout=wall and ?layout=phone switch sizes.
// It has no inline script, so it also loads inside a sealed applet frame.

import { setPeople, icon, ICONS } from "./kit.js";
import { h, addDays, today } from "./base.js";

const FAMILY = [
  { id: "p1", name: "Mia", color: 1, kind: "child" },
  { id: "p2", name: "Sam", color: 2, kind: "child" },
  { id: "p3", name: "Dad", color: 3, kind: "adult" },
  { id: "p4", name: "Ana", color: 4, kind: "adult" },
];
const EIGHT = [...FAMILY,
  { id: "p5", name: "Alexandria-Wilhelmina Jo", color: 5, kind: "adult" }, // a 24-letter name
  { id: "p6", name: "Leo", color: 6, kind: "child", emoji: "🦊" },
  { id: "p7", name: "Noor", color: 7, kind: "child" },
  { id: "p8", name: "Grandpa", color: 8, kind: "adult" },
];
setPeople(EIGHT);

const layout = document.documentElement.dataset.layout;
const T = today();
const told = [];
window.__gallery = { told, family: EIGHT, ready: false };
for (const type of ["toggle", "open", "change", "pick-day", "turn", "close", "input", "enter", "action"]) {
  document.addEventListener(type, (e) => {
    if (!(e instanceof CustomEvent)) return;
    const tag = e.target.tagName.toLowerCase();
    told.push({ tag, type, detail: e.detail });
    const line = e.target.closest(".g")?.querySelector(".g-told");
    if (line) line.textContent = `Told: ${type} ${JSON.stringify(e.detail, (k, v) => (k === "item" || k === "event" || k === "events" ? undefined : v))}`;
  });
}

const main = document.getElementById("gallery");
document.getElementById("g-layouts").append(
  h("button", { type: "button", class: layout === "wall" ? "on" : "soft", onclick: () => { location.search = "?layout=wall"; } }, "Wall size"),
  h("button", { type: "button", class: layout === "phone" ? "on" : "soft", onclick: () => { location.search = "?layout=phone"; } }, "Phone size"));

function section(id, title, what, ...states) {
  main.append(h("section", { class: "g", id: `g-${id}` }, h("h2", {}, title), h("p", { class: "what" }, what), states, h("p", { class: "g-told" })));
}
function state(label, ...kids) { return h("div", { class: "g-state" }, h("p", { class: "g-label" }, h("b", {}, label)), kids); }
function el(tag, props = {}) { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) { if (typeof v === "object" && v !== null) e[k] = v; else if (v === true) e.setAttribute(k, ""); else e.setAttribute(k, v); } return e; }

// ---- the look ----
const swatch = (name, on) => h("div", { class: "g-token", style: `background:var(${name});color:var(${on})` }, name.replace("--", ""), h("small", {}, `text: ${on.replace("--", "")}`));
section("tokens", "The look", "tokens.css: paper and ink, action, the eight people, type and space.",
  state("Paper, ink and action", h("div", { class: "g-swatch-row" },
    swatch("--paper", "--ink"), swatch("--paper-raised", "--ink"), swatch("--soft", "--ink"), swatch("--action", "--on-action"),
    swatch("--paper", "--ink-quiet"), swatch("--paper-raised", "--ink-quiet"), swatch("--paper", "--ink-label"), swatch("--paper", "--warn"))),
  state("People: each as a color with text on it, and as text on paper", h("div", { class: "g-swatch-row" },
    [1, 2, 3, 4, 5, 6, 7, 8].map((n) => swatch(`--person-${n}`, `--on-person-${n}`)),
    [1, 2, 3, 4, 5, 6, 7, 8].map((n) => swatch("--paper", `--person-${n}`)))),
  state("Type", h("div", { class: "stack tight" },
    h("h1", {}, "Display: Today"), h("h2", {}, "Heading: Who did it?"), h("p", { class: "large" }, "Large: Feed the cat"),
    h("p", {}, "Body: the wall is current within a second or two."), h("p", { class: "small quiet" }, "Small and quiet: Updated 2 hours ago"), h("h3", {}, "A label: after school"))));

// ---- plain parts ----
section("plain", "Plain parts", "kit.css: buttons, chips, rows, headings, quiet text, error text. No code.",
  state("Buttons: primary (the one main action), soft, plain, quiet, disabled", h("div", { class: "row" },
    h("button", { type: "button", class: "primary" }, "Add a chore"), h("button", { type: "button", class: "soft" }, "Skip"), h("button", { type: "button" }, "Cancel"),
    h("button", { type: "button", class: "quiet" }, "Undo"), h("button", { type: "button", class: "primary", disabled: true }, "Save"))),
  state("Chips, one chosen", h("div", { class: "chips" }, ["Milk", "Eggs", "Bread", "Coffee", "Bananas"].map((w, i) => h("button", { type: "button", class: i === 1 ? "on" : "" }, w)))),
  state("A row spread apart; error text", h("div", { class: "spread" }, h("span", {}, "Pasta water"), h("span", { class: "time" }, "8:00")), h("p", { class: "error" }, "Couldn't save that. Try again.")),
  state("Icons, each beside a word", h("div", { class: "row small" }, Object.keys(ICONS).map((n) => h("span", { class: "row", style: "gap:.3em" }, icon(n), n)))));

// ---- people ----
section("person", "meadow-person", "A person: color, initial or emoji, name.",
  state("In a line, in a row, heading a group", h("div", { class: "row" }, el("meadow-person", { person: "p1", size: "s" }), el("meadow-person", { person: "p2" }), el("meadow-person", { person: "p3", size: "l" }))),
  state("An emoji; the name hidden; a 24-letter name", h("div", { class: "row" }, el("meadow-person", { person: "p6" }), el("meadow-person", { person: "p4", name: "hide" }), el("meadow-person", { person: "p5" }))),
  state("Someone who has left the household: grey, no name", el("meadow-person", { person: "p99" })));

section("people", "meadow-people", "Pick who.",
  state("Four people, one chosen", el("meadow-people", { id: "people-four", value: "p2", people: FAMILY })),
  state("Eight people and Anyone; several can be chosen", el("meadow-people", { id: "people-eight", multiple: true, "none-label": "Anyone", value: ["p1", "p5"] })));

section("swatches", "meadow-swatches", "Pick one of the eight person colors.",
  state("Color 6 chosen; the others show whose they are", el("meadow-swatches", { id: "swatches", value: "6", taken: { 1: "Mia", 2: "Sam", 3: "Dad", 4: "Ana" } })));

// ---- tabs ----
section("tabs", "meadow-tabs", "Switch between two to five views.",
  state("Three", el("meadow-tabs", { id: "tabs", value: "week", options: [{ value: "today", label: "Today" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }] })),
  state("Two; five", h("div", { class: "stack" }, el("meadow-tabs", { options: ["To do", "Done"] }), el("meadow-tabs", { value: "Stars", options: ["Today", "Week", "Month", "Stars", "All"] }))));

// ---- checklist ----
const chores = [
  { id: "c1", text: "Make bed", done: true, who: "p2", band: "Morning" },
  { id: "c2", text: "Brush teeth", done: true, who: "p2", band: "Morning" },
  { id: "c3", text: "Pack school bag", done: true, who: "p2", band: "Morning" },
  { id: "c4", text: "Feed the cat", who: "p2", band: "After school", trail: "★" },
  { id: "c5", text: "Homework", who: "p2", band: "After school", trail: "★★", note: "Maths, pages 14 to 16" },
  { id: "c6", text: "Water the plants", done: true, who: "p1", band: "After school" },
  { id: "c7", text: "Bins out", who: "", band: "Evening", trail: "★" },
];
const forty = Array.from({ length: 40 }, (_, i) => ({ id: `m${i}`, text: ["Milk", "Eggs", "Bread", "Olive oil", "Tomatoes", "Rice", "Oat milk", "Butter"][i % 8] + (i > 7 ? ` ${Math.floor(i / 8) + 1}` : ""), done: i % 5 === 0 }));
section("checklist", "meadow-checklist", "Things to tick, with big targets.",
  state("By person, then by time of day (group-by=\"who band\")", el("meadow-checklist", { id: "check-grouped", "group-by": "who band", items: structuredClone(chores) })),
  state("One thing", el("meadow-checklist", { id: "check-one", items: [{ id: "a", text: "Permission slip" }] })),
  state("Seven; one can't be ticked; a very long one; tap=\"open\" (the box ticks, the words open)", el("meadow-checklist", { id: "check-open", tap: "open", items: [
    { id: "s1", text: "Milk" }, { id: "s2", text: "Eggs", done: true }, { id: "s3", text: "A birthday present for Alexandria-Wilhelmina's party on Saturday afternoon", note: "Under twenty dollars" },
    { id: "s4", text: "Bread", disabled: true, note: "Dad is getting it" }, { id: "s5", text: "Coffee" }, { id: "s6", text: "Bananas" }, { id: "s7", text: "Dish soap" }] })),
  state("Forty", el("meadow-checklist", { id: "check-forty", items: forty })),
  state("None: the checklist draws nothing; the screen shows meadow-empty", el("meadow-checklist", { id: "check-none", items: [] })));

// ---- calendar ----
const ev = (id, day, start, end, title, who, more = {}) => ({ id, day, start, end, title, who, ...more });
const events = [
  ev("e1", T, "08:30", "09:15", "Dentist", ["p1"], { place: "Dr. Okafor, Elm Street" }),
  ev("e2", T, "16:00", "17:30", "Soccer", ["p2"]),
  ev("e3", T, null, null, "School photo day", ["p1", "p2"], { allDay: true }),
  ev("e4", T, "18:30", "19:30", "Dinner with Grandpa and the cousins from out of town at the long table", ["p1", "p2", "p3", "p4", "p8"]),
  ev("e5", addDays(T, 1), "08:15", "08:45", "School photo", ["p2"]),
  ev("e6", addDays(T, 1), "19:00", "20:00", "Book club", ["p4"]),
  ev("e7", addDays(T, 3), "10:00", "11:00", "Swimming", ["p1"]),
  ev("e8", addDays(T, 3), "12:00", "13:00", "Lunch at Noor's", ["p7"]),
  ev("e9", addDays(T, 3), "15:00", "16:00", "Haircut", ["p3"]),
  ev("e10", addDays(T, 3), "17:00", "18:00", "Piano", ["p2"]),
  ev("e11", addDays(T, 3), "19:00", "21:00", "Movie night", []),
  ev("e12", addDays(T, 5), "09:00", "10:00", "Busy", [], { colors: [6] }),
];
const noon = new Date(); noon.setHours(12, 0, 0, 0);
section("agenda", "meadow-agenda", "Days, each with its events in time order. It is noon here: the morning is over.",
  state("Today and tomorrow", el("meadow-agenda", { id: "agenda", now: String(noon.getTime()), days: [{ day: T, events: events.filter((e) => e.day === T) }, { day: addDays(T, 1), events: events.filter((e) => e.day === addDays(T, 1)) }] })),
  state("A day with nothing", el("meadow-agenda", { now: String(noon.getTime()), days: [{ day: addDays(T, 2), events: [] }] })));
section("week", "meadow-week", "Seven days as rows, a line or two each.",
  state("This week", el("meadow-week", { id: "week", start: T, events })),
  state("Nothing all week", el("meadow-week", { start: addDays(T, 14), events: [] })));
const marks = {};
for (const e of events) (marks[e.day] ??= []).push(...(e.who.length ? e.who.map((w) => EIGHT.find((p) => p.id === w).color) : e.colors ?? [0]));
marks[addDays(T, 2)] = [1, 2, 3, 4, 5]; // a full day: three dots and how many more
section("month", "meadow-month", "A month grid with colored dots: up to three, then a count.",
  state("This month; today is outlined; one day chosen", el("meadow-month", { id: "month", month: T.slice(0, 7), selected: addDays(T, 1), marks, min: addDays(T, -31).slice(0, 7), max: addDays(T, 124).slice(0, 7) })));

// ---- counts ----
section("progress", "meadow-progress", "\"2 of 5\" as a ring.",
  state("None, some, all; in a person's color", h("div", { class: "row" }, el("meadow-progress", { value: "0", of: "5" }), el("meadow-progress", { id: "progress", value: "2", of: "5", person: "p2" }), el("meadow-progress", { value: "4", of: "4", person: "p1" }))),
  state("Small, with the words beside it", h("div", { class: "row" }, el("meadow-progress", { size: "s", value: "3", of: "5", person: "p2" }), el("meadow-progress", { size: "s", value: "4", of: "4", person: "p1", label: "All 4 done" }))));
section("stars", "meadow-stars", "A star count, large; a bar toward a price.",
  state("A count alone", el("meadow-stars", { value: "12", person: "p1" })),
  state("Toward a price; nothing yet; enough", h("div", { class: "stack loose" }, el("meadow-stars", { id: "stars", value: "7", of: "10", person: "p2", label: "Movie night" }), el("meadow-stars", { value: "0", of: "25", label: "A trip to the pool" }), el("meadow-stars", { value: "10", of: "10", person: "p1", label: "Movie night" }))));

// ---- typing and picking ----
section("field", "meadow-field", "A line of text to type. On the wall it doesn't offer typing.",
  state(layout === "wall" ? "On the wall: one quiet line, and a Connect a phone button" : "On a phone", el("meadow-field", { id: "field", label: "Add to Shopping", placeholder: "Milk, eggs…", address: "192.168.1.20:8481" })),
  state(layout === "wall" ? "On the wall, no address known" : "Already filled in", el("meadow-field", { label: "Chore", value: "Feed the cat" })));
section("day", "meadow-day", "Pick a day.",
  state("Tomorrow chosen", el("meadow-day", { id: "day", value: addDays(T, 1) })),
  state("A day further off: the month is open", el("meadow-day", { value: addDays(T, 19) })));
section("time", "meadow-time", "Pick a time: an hour, the minutes, morning or afternoon. No typing.",
  state("4:00 PM", el("meadow-time", { id: "time", value: "16:00" })),
  state("Nothing chosen yet", el("meadow-time", {})));
section("repeat", "meadow-repeat", "Pick a repeat.",
  state("Never", el("meadow-repeat", { id: "repeat" })),
  state("Never, in the applet's own words", el("meadow-repeat", { id: "repeat-once", "never-label": "Just once" })),
  state("Chosen days", el("meadow-repeat", { value: { every: "week", on: ["mon", "wed", "fri"] } })),
  state("Every other week; monthly", h("div", { class: "stack loose" }, el("meadow-repeat", { value: { every: "week", interval: 2, on: ["tue"], from: T } }), el("meadow-repeat", { value: { every: "month", day: 15 } }))));

// ---- screens' furniture ----
section("empty", "meadow-empty", "An empty screen is a welcome: what goes here, and the one way to start.",
  state("With its one next step", el("meadow-empty", { id: "empty", heading: "No chores yet", text: "Chores show here each day, for each person, with a box to tick.", action: "Add a chore", icon: "list" })),
  state("Nothing to do about it", el("meadow-empty", { heading: "All done for today", text: "Tomorrow's chores show in the morning.", icon: "check" })));
const notice = (tone, words) => { const n = el("meadow-notice", tone ? { tone } : {}); n.textContent = words; return n; };
section("notice", "meadow-notice", "A quiet line about the state of things.",
  state("Quiet, good, wrong", h("div", { class: "stack" }, notice("", "Updated 2 hours ago"), notice("good", "Sam has enough stars for Movie night."), notice("wrong", "Couldn't reach your calendar since 2 PM. Showing what was saved."))));
section("qr", "meadow-qr", "A code a phone's camera reads, so nobody types an address.",
  state("An address with a pairing code", h("div", { class: "row" }, el("meadow-qr", { id: "qr", text: "http://192.168.1.20:8481/?code=482913" }), h("p", { class: "quiet", style: "flex:1;min-width:8em" }, "Point a phone's camera here to open Meadow."))));
section("pin", "meadow-pin", "A number pad for the household's four-digit PIN.",
  state("Empty", el("meadow-pin", { id: "pin", heading: "Grown-ups only" })),
  state("Wrong", (() => { const p = el("meadow-pin", { id: "pin-wrong", heading: "Grown-ups only" }); queueMicrotask(() => p.wrong?.()); return p; })()));

// ---- a sheet, and a whole screen ----
function screen(id, short, ...kids) {
  return h("div", { class: `g-screen${short ? " short" : ""}`, id }, h("div", { class: "screen" }, kids), short ? null : h("div", { class: "g-reach" }));
}
const whoSheet = el("meadow-sheet", { id: "sheet", heading: "Who did it?", eyebrow: "Bins out", inline: true, open: true });
whoSheet.append(el("meadow-people", { people: FAMILY }), h("button", { type: "button", slot: "actions", dataset: { close: "" } }, "Cancel"), h("button", { type: "button", slot: "actions", class: "soft", dataset: { close: "" } }, "Skip"));
const timeSheet = el("meadow-sheet", { id: "sheet-time", heading: "What time?", eyebrow: "Feed the cat", inline: true, open: true });
timeSheet.append(el("meadow-time", { value: "16:00" }), h("button", { type: "button", slot: "actions", dataset: { close: "" } }, "Cancel"), h("button", { type: "button", slot: "actions", class: "primary", dataset: { close: "" } }, "Save"));
const reopen = (sheet, words) => h("button", { type: "button", class: "soft", onclick: () => sheet.show() }, words);
section("sheet", "meadow-sheet", "A panel that rises over the screen for one question. It closes on its buttons, on a tap outside, and on Back.",
  state("One question", screen("screen-sheet", true, h("header", {}, h("p", { class: "eyebrow" }, "Chores"), h("h2", {}, "Today")), h("main", {}, el("meadow-checklist", { items: structuredClone(chores.slice(3)) })), h("footer", { class: "foot" }, reopen(whoSheet, "Show the sheet again")), whoSheet)),
  state("A picker inside a sheet", screen("screen-sheet-time", layout === "phone", h("header", {}, h("p", { class: "eyebrow" }, "Chores"), h("h2", {}, "Feed the cat")), h("main", {}), h("footer", { class: "foot" }, reopen(timeSheet, "Show the sheet again")), timeSheet)));

section("screen", "A whole screen", "The parts together, as an applet would use them: what this is, what's here, what can I do. On the wall the top third is for reading and tabs sit at the bottom; on a phone tabs sit under the heading.",
  state(layout === "wall" ? "Chores, today. The dashed line is one third down the wall: everything to tap sits below it." : "Chores, today", screen("screen-chores", false,
    h("header", {}, h("div", { class: "spread" }, h("div", {}, h("p", { class: "eyebrow" }, "Chores"), h("h2", {}, "Today")), el("meadow-progress", { size: "s", value: "4", of: "7", label: "4 of 7 done" }))),
    h("main", {}, el("meadow-checklist", { "group-by": "who band", items: structuredClone(chores) })),
    h("nav", {}, el("meadow-tabs", { value: "Today", options: ["Today", "Week", "Everyone"] })))),
  state("The same screen with nothing in it", screen("screen-empty", false,
    h("header", {}, h("p", { class: "eyebrow" }, "Lists"), h("h2", {}, "Shopping")),
    h("main", { class: "low" }, el("meadow-empty", { heading: "Nothing to buy yet", text: layout === "wall" ? "Tap a usual thing below, or add one from a phone." : "Add the first thing, or tap a usual one.", icon: "list" }),
      h("div", { class: "chips" }, ["Milk", "Eggs", "Bread", "Coffee", "Bananas", "Butter"].map((w) => h("button", { type: "button" }, w))),
      el("meadow-field", { label: "Add to Shopping", placeholder: "Milk, eggs…", address: "192.168.1.20:8481" })),
    h("footer", { class: "foot" }, h("button", { type: "button", class: "primary" }, "Add usual things")))));

customElements.whenDefined("meadow-pin").then(() => requestAnimationFrame(() => { window.__gallery.ready = true; }));
