// <meadow-agenda> — days, each with its events in time order. What's over is quieter.
//   days   a list of { day: "2026-12-11", events: [ { id, title, start, end, allDay, place, who, colors } ] }
//          start and end are a moment (milliseconds), a date string, or "16:00". who is a person id or a list
//          of them (empty means everyone); colors (palette places 1–8) is used when who is missing.
//   now    the wall's time, in milliseconds (left out: Meadow.now())
// Tells you: open, detail { id, event, day }

import { Widget, h, colorOf, findPerson, dayLabel, shortDate, timeLabel, momentOf, dayOf, today } from "./base.js";
import { personChip } from "./person.js";

/** The palette places an event carries, from its people or its colors. */
export function eventColors(ev) {
  const who = Array.isArray(ev.who) ? ev.who : ev.who ? [ev.who] : [];
  const fromPeople = who.map((w) => colorOf(w));
  if (fromPeople.length) return fromPeople;
  return (Array.isArray(ev.colors) ? ev.colors : ev.color ? [ev.color] : []).map(Number).filter((n) => n >= 0 && n <= 8);
}
export function eventPeople(ev) { return (Array.isArray(ev.who) ? ev.who : ev.who ? [ev.who] : []).map((w) => findPerson(w)); }
export function inOrder(events, day) {
  return [...events].sort((a, b) => (a.allDay ? -1 : momentOf(a.start, day) ?? 0) - (b.allDay ? -1 : momentOf(b.start, day) ?? 0));
}

class MeadowAgenda extends Widget {
  static takes = { days: "json", now: "number" };
  render() {
    const now = this.now ?? (typeof globalThis.Meadow?.now === "function" ? globalThis.Meadow.now() : Date.now());
    const from = this.now != null ? dayOf(new Date(now)) : today();
    const days = Array.isArray(this.days) ? this.days : [];
    this.replaceChildren(...days.map((d) => {
      const label = dayLabel(d.day, from);
      const events = inOrder(d.events ?? [], d.day);
      return h("section", { class: "day" },
        h("h3", { class: "day-name" }, label, /^[A-Z][a-z]{2} \d/.test(label) ? null : h("span", { class: "date" }, shortDate(d.day))),
        events.length
          ? h("ul", { class: "events" }, events.map((ev) => this.#event(ev, d.day, now)))
          : h("p", { class: "nothing" }, "Nothing planned"));
    }));
  }
  #event(ev, day, now) {
    const end = momentOf(ev.end, day) ?? momentOf(ev.start, day);
    const over = !ev.allDay && end != null && end < now;
    const colors = eventColors(ev);
    const time = ev.allDay ? "All day" : timeLabel(ev.start);
    return h("li", {}, h("button", { type: "button", class: `event${over ? " over" : ""}`, dataset: { personColor: String(colors[0] ?? 0) }, onclick: () => this.tell("open", { id: ev.id, event: ev, day }) },
      h("span", { class: "hour" }, time),
      h("span", { class: "bar", "aria-hidden": "true" }),
      h("span", { class: "words" }, h("span", { class: "title" }, ev.title ?? ""), ev.place ? h("span", { class: "place" }, ev.place) : null),
      this.#whose(eventPeople(ev))));
  }
  // Up to three circles; past that, two and how many more, so a long title keeps its room.
  #whose(people) {
    const shown = people.length > 3 ? people.slice(0, 2) : people;
    return h("span", { class: "whose" },
      shown.map((p) => h("span", { class: "one" }, personChip(p, "s"), h("span", { class: "sr" }, p.name ?? ""))),
      people.length > shown.length ? h("span", { class: "more" }, `+${people.length - shown.length}`, h("span", { class: "sr" }, people.slice(shown.length).map((p) => p.name ?? "").join(", "))) : null);
  }
}
MeadowAgenda.define("meadow-agenda");
