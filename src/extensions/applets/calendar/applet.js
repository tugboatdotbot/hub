// The Calendar applet: Today, Week and Month, from what the brain kept of the family's calendars.
// It never edits. It asks the brain for events (`calendar.events`) and draws them with the kit's widgets.
// Everything a calendar says (titles, places, names) came from outside: it is only ever put on the page as text.
//
// Opened at a view (?view= from a card or a link): today, tomorrow, week, month, or a day like 2026-12-12.

import { h, dayLabel } from "/kit/base.js";
import { inOrder, eventColors } from "/kit/agenda.js";

const M = window.Meadow;
const $ = (id) => document.getElementById(id);
await M.ready;
const D = M.days;

const tabs = $("tabs"), agenda = $("agenda"), week = $("week"), month = $("month"), sheet = $("sheet"), status = $("status");
tabs.options = [{ value: "today", label: "Today" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }];

let view = "today";
let shownMonth = M.today().slice(0, 7);
let cal = { calendars: [], revision: 0, line: "", address: "" };
let seenKey = "";       // what the events on screen were drawn from: the calendar's counter and the people
let said = null;        // a line that stands in for "Updated ..." for a few seconds: { text, until }
let drawing = 0;
const kept = new Map(); // "from|to" -> a promise of events, until the calendar's counter moves

const pad = (n) => String(n).padStart(2, "0");
const timeText = (ms) => { const d = new Date(ms); return `${d.getHours() % 12 || 12}:${pad(d.getMinutes())} ${d.getHours() < 12 ? "AM" : "PM"}`; };
const monthOf = (ym, n) => { const [y, m] = ym.split("-").map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const lastDayOf = (ym) => { const [y, m] = ym.split("-").map(Number); return `${ym}-${pad(new Date(y, m, 0).getDate())}`; };
const monthName = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "long" }); };
const longDate = (day) => D.dayText(day).split(", ").slice(1).join(", "); // "December 11"
const weekday = (day) => D.dayText(day).split(",")[0];
const notOver = (ev, now) => ev.allDay || !((ev.end ?? ev.start) < now);
const onNow = (ev, now) => !ev.allDay && ev.start <= now && now < (ev.end ?? ev.start);

/** Events between two days, from the brain's kept rows. Asked once per range until the calendar changes. */
function events(from, to) {
  const key = `${from}|${to}`;
  if (!kept.has(key)) {
    const asked = M.call("calendar.events", { from, to }).then((r) => r.events ?? []);
    asked.catch(() => kept.delete(key));
    kept.set(key, asked);
  }
  return kept.get(key);
}

// ---- what the kit's agenda doesn't draw yet: the mark for now, "Now" on what's on, a bar for each person ----------
function decorate(el) {
  const now = M.now(), today = M.today();
  const sections = el.querySelectorAll(":scope > section.day");
  (el.days ?? []).forEach((d, i) => {
    const list = sections[i]?.querySelector("ul.events");
    if (!list || list.querySelector(".now-mark, .on-tag")) return;
    const evs = inOrder(d.events ?? [], d.day);
    const items = [...list.children];
    evs.forEach((ev, j) => {
      const row = items[j]?.querySelector(".event");
      if (!row) return;
      const colors = eventColors(ev);
      if (!colors.length) row.classList.add("everyone"); // for everyone: the ink color
      let bar = row.querySelector(".bar");
      for (const c of colors.slice(1, 4)) { const more = h("span", { class: "bar", "aria-hidden": "true", dataset: { personColor: String(c) } }); bar.after(more); bar = more; }
      if (d.day === today && onNow(ev, now)) { row.classList.add("happening"); row.querySelector(".hour").append(h("span", { class: "on-tag" }, "Now")); }
    });
    if (d.day !== today || !el.classList.contains("mark-now") || !evs.length) return;
    const next = evs.findIndex((ev) => notOver(ev, now));
    const mark = h("li", { class: "now-mark" }, h("span", {}, `Now · ${timeText(now)}`));
    if (next < 0) list.append(mark); else list.insertBefore(mark, items[next]);
  });
}
/** Give an agenda its days; the extra marks go on each time it draws itself. */
function fillAgenda(el, days, { headed = false, markNow = false } = {}) {
  el.classList.toggle("headed", headed);
  el.classList.toggle("mark-now", markNow);
  if (!el.watched) { el.watched = new MutationObserver(() => decorate(el)); el.watched.observe(el, { childList: true }); }
  el.now = M.now();
  el.days = days;
}

/** All-day things as chips: a circle with the person's initial, then what it is. */
function chips(list, evs) {
  list.replaceChildren(...evs.map((ev) => {
    const who = ev.who ?? [];
    return h("li", { class: who.length ? "" : "everyone", dataset: { personColor: String(eventColors(ev)[0] ?? 0) } },
      who.slice(0, 3).map((p) => h("meadow-person", { person: p, size: "s", name: "hide" })),
      h("span", { class: "what" }, ev.title));
  }));
  list.hidden = !evs.length;
}

// ---- the three views -----------------------------------------------------------------------------------------------
async function drawToday(seq) {
  const today = M.today(), tomorrow = D.addDays(today, 1);
  const two = await events(today, tomorrow);
  const todays = two.filter((e) => e.day === today), tomorrows = two.filter((e) => e.day === tomorrow);
  let next = null;
  if (!todays.length && !tomorrows.length) next = (await events(today, D.addDays(today, 92))).find((e) => e.day > today) ?? null;
  if (seq !== drawing) return;
  $("heading").textContent = weekday(today);
  $("sub").textContent = longDate(today);
  chips($("allday"), todays.filter((e) => e.allDay));
  const timed = todays.filter((e) => !e.allDay);
  $("nothing").hidden = todays.length > 0;
  $("next").textContent = next ? `Next: ${dayLabel(next.day, today)} · ${next.title}${next.allDay ? "" : `, ${timeText(next.start)}`}` : "";
  $("next").hidden = !next;
  const days = [];
  if (timed.length) days.push({ day: today, events: timed });
  if (tomorrows.length) days.push({ day: tomorrow, events: tomorrows });
  fillAgenda(agenda, days, { headed: timed.length > 0, markNow: true });
  agenda.hidden = !days.length;
}

async function drawWeek(seq) {
  const today = M.today(), last = D.addDays(today, 6);
  const evs = await events(today, last);
  if (seq !== drawing) return;
  $("heading").textContent = "Week";
  $("sub").textContent = `${longDate(today)} to ${longDate(last)}`;
  week.start = today;
  week.events = evs;
}

async function drawMonth(seq) {
  const today = M.today();
  const evs = await events(`${shownMonth}-01`, lastDayOf(shownMonth));
  if (seq !== drawing) return;
  $("heading").textContent = monthName(shownMonth);
  $("sub").textContent = shownMonth.slice(0, 4);
  const marks = {};
  for (const e of evs) (marks[e.day] ??= []).push(eventColors(e)[0] ?? 0); // a dot for each thing that day, in its first person's color
  month.min = monthOf(today.slice(0, 7), -1); // what Meadow keeps: last month to four months ahead
  month.max = monthOf(today.slice(0, 7), 4);
  month.month = shownMonth;
  month.marks = marks;
}

async function draw() {
  if (M.unseen) return; // nobody is looking: nothing to draw, nothing to ask the brain
  const seq = ++drawing;
  const none = !cal.calendars.length;
  $("none").hidden = !none;
  $("nav").hidden = none;
  $("status-row").hidden = none;
  for (const v of ["today", "week", "month"]) $(`view-${v}`).hidden = none || v !== view;
  if (view !== "today" || none) $("allday").hidden = true;
  if (none) {
    $("heading").textContent = weekday(M.today());
    $("sub").textContent = longDate(M.today());
    // On the wall the kit adds how to connect a phone (never a bare address to type).
    $("none").setAttribute("text", M.layout === "phone" ? "Add a calendar link in Settings." : "Add a calendar link in Settings, on a phone.");
    $("none").toggleAttribute("connect", true);
    return;
  }
  tabs.value = view;
  drawStatus();
  try {
    if (view === "today") await drawToday(seq);
    else if (view === "week") await drawWeek(seq);
    else await drawMonth(seq);
  } catch (e) {
    if (seq === drawing) { said = { text: e.message, until: M.now() + 8000, wrong: true }; drawStatus(); }
  }
}

/** The quiet line at the bottom of every view: "Updated 4 minutes ago", or what couldn't be reached. */
function drawStatus() {
  const now = M.now();
  if (said && now > said.until) said = null;
  const wrong = said ? Boolean(said.wrong) : /^Couldn't reach/.test(cal.line ?? "");
  status.tone = wrong ? "wrong" : "quiet";
  status.setAttribute("text", said ? said.text : cal.line || "No calendar is switched on. Switch one on in Settings.");
}

// ---- a day, or one event, in the sheet -----------------------------------------------------------------------------
async function openDay(day) {
  const today = M.today();
  const evs = (await events(day, day)).filter((e) => e.day === day);
  const near = dayLabel(day, today);
  sheet.eyebrow = /^(Today|Tomorrow|Yesterday)$/.test(near) ? near : "";
  sheet.heading = D.dayText(day);
  const all = h("ul", { class: "allday" });
  chips(all, evs.filter((e) => e.allDay));
  const timed = evs.filter((e) => !e.allDay);
  const list = h("meadow-agenda", {});
  list.addEventListener("open", (e) => showEvent(e.detail.event, day));
  if (timed.length) fillAgenda(list, [{ day, events: timed }], { headed: true, markNow: true });
  sheet.body.replaceChildren(all, timed.length ? list : evs.length ? "" : h("p", { class: "quiet large" }, "Nothing planned"));
  sheet.show();
}

function showEvent(ev, day) {
  const today = M.today();
  const near = dayLabel(day, today);
  const close = /^(Today|Tomorrow|Yesterday)$/.test(near);
  const long = ev.firstDay && ev.lastDay && ev.firstDay !== ev.lastDay;
  const when = ev.allDay ? "All day" : `${timeText(ev.start)}${ev.end && ev.end > ev.start ? ` to ${timeText(ev.end)}` : ""}`;
  const from = (ev.calendars ?? []).map((id) => cal.calendars.find((c) => c.id === id)?.name).filter(Boolean);
  sheet.eyebrow = close ? near : "";
  sheet.heading = ev.title;
  sheet.body.replaceChildren(h("div", { class: "detail" },
    h("p", { class: "when" }, when),
    long ? h("p", { class: "quiet large" }, `${longDate(ev.firstDay)} to ${longDate(ev.lastDay)}`) : close ? null : h("p", { class: "quiet large" }, D.dayText(day)),
    ev.place ? h("p", { class: "large" }, ev.place) : null,
    h("div", { class: "who" }, (ev.who ?? []).length ? ev.who.map((p) => h("meadow-person", { person: p })) : h("p", {}, "Everyone")),
    from.length ? h("p", { class: "quiet small" }, `From ${from.join(" and ")}`) : null));
  sheet.show();
}

// ---- taps ----------------------------------------------------------------------------------------------------------
tabs.addEventListener("change", (e) => { view = e.detail.value; if (view === "month") shownMonth = M.today().slice(0, 7); $("main").scrollTop = 0; void draw(); }); // a tab starts at its top
agenda.addEventListener("open", (e) => showEvent(e.detail.event, e.detail.day));
week.addEventListener("pick-day", (e) => void openDay(e.detail.day));
month.addEventListener("pick-day", (e) => void openDay(e.detail.day));
month.addEventListener("turn", (e) => { shownMonth = e.detail.month; void draw(); });
sheet.addEventListener("close", () => { month.selected = ""; });
$("refresh").addEventListener("click", async () => {
  const button = $("refresh");
  button.disabled = true;
  try {
    const out = await M.call("calendar.refresh");
    said = { text: out.refreshed ? "Reading the calendars again." : "Just refreshed. Try again in a minute.", until: M.now() + 6000 };
  } catch (e) {
    said = { text: e.message, until: M.now() + 8000, wrong: true };
  }
  drawStatus();
  setTimeout(() => { button.disabled = false; drawStatus(); }, 6000);
});

// ---- the brain's state: draw again when the events, the people, the day or the minute change ----------------------
let lastMinute = "";
M.onState((s) => {
  const next = s.slices?.calendar ?? cal;
  const key = `${next.revision}|${JSON.stringify(s.slices?.people ?? [])}|${M.today()}`;
  const changed = key !== seenKey || next.calendars.length !== cal.calendars.length;
  const refreshed = said && !said.wrong && next.line !== cal.line; // the fresh read is in: say when, again
  cal = next;
  if (refreshed) said = null;
  const minute = timeText(M.now());
  if (changed) { seenKey = key; kept.clear(); lastMinute = minute; void draw(); return; }
  if (minute !== lastMinute && view === "today") { lastMinute = minute; void draw(); return; } // the mark for now moves
  drawStatus();
});

// Calendar's cards are the brain's own (it reads the calendars itself), so the wall never needs this page unseen to
// keep them right. If it is loaded that way anyway, say at once that there is nothing to wait for.
if (M.unseen) parent.postMessage({ type: "meadow:done" }, "*");

// A card or a link may have opened the applet at a view.
const asked = M.opened?.view ?? "";
if (asked === "week" || asked === "month") { view = asked; void draw(); }
else if (asked === "tomorrow") void openDay(D.addDays(M.today(), 1));
else if (D.isDay(asked) && asked !== M.today()) void openDay(asked);
