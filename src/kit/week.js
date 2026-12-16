// <meadow-week> — seven days as rows, a line or two each. Touch a day to see all of it.
//   events   a list of events, each with its `day` (see meadow-agenda for an event)
//   start    the first day shown, "2026-12-11" (left out: today)
// Tells you: pick-day, detail { day, events }

import { Widget, h, addDays, dayLabel, shortDate, weekdayName, timeLabel, today } from "./base.js";
import { eventColors, inOrder } from "./agenda.js";

const SHOWN = 3;

class MeadowWeek extends Widget {
  static takes = { events: "json", start: "text" };
  render() {
    const start = this.start || today();
    const all = Array.isArray(this.events) ? this.events : [];
    this.replaceChildren(h("ul", { class: "week" }, Array.from({ length: 7 }, (_, i) => {
      const day = addDays(start, i);
      const events = inOrder(all.filter((e) => e.day === day), day);
      const near = dayLabel(day, today());
      const name = near === "Today" || near === "Tomorrow" ? near : weekdayName(day);
      return h("li", {}, h("button", { type: "button", class: `week-day${near === "Today" ? " today" : ""}`, onclick: () => this.tell("pick-day", { day, events }) },
        h("span", { class: "when" }, h("span", { class: "name" }, name), h("span", { class: "date" }, shortDate(day))),
        h("span", { class: "lines" },
          events.length ? null : h("span", { class: "nothing" }, "Nothing planned"),
          events.slice(0, SHOWN).map((ev) => h("span", { class: "line", dataset: { personColor: String(eventColors(ev)[0] ?? 0) } },
            h("span", { class: "dot", "aria-hidden": "true" }),
            h("span", { class: "hour" }, ev.allDay ? "All day" : timeLabel(ev.start)),
            h("span", { class: "title" }, ev.title ?? ""))),
          events.length > SHOWN ? h("span", { class: "more" }, `and ${events.length - SHOWN} more`) : null)));
    })));
  }
}
MeadowWeek.define("meadow-week");
