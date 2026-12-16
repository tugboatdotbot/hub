// <meadow-month> — a month grid with colored dots.
//   month      "2026-12" (left out: this month)
//   marks      { "2026-12-11": [1, 3] }: for each day, the palette places (1–8) of what's on; a number alone is a count.
//              A day shows up to three dots; past three, three dots and how many more ("+2").
//   selected   the chosen day
//   min, max   the first and last month that can be turned to, or (min as a day) the first day that can be picked
// Tells you: pick-day, detail { day } · turn, detail { month }

import { Widget, h, dayOf, dateOf, today } from "./base.js";

const pad = (n) => String(n).padStart(2, "0");
const monthName = (y, m, opts = { month: "long", year: "numeric" }) => new Date(y, m - 1, 1).toLocaleDateString("en-US", opts);
const DOTS = 3;

class MeadowMonth extends Widget {
  static takes = { month: "text", marks: "json", selected: "text", min: "text", max: "text" };
  render() {
    const now = today();
    const [y, m] = (this.month || now.slice(0, 7)).split("-").map(Number);
    const first = new Date(y, m - 1, 1);
    const count = new Date(y, m, 0).getDate();
    const marks = this.marks ?? {};
    const minDay = /^\d{4}-\d{2}-\d{2}$/.test(this.min) ? this.min : "";
    const minMonth = this.min ? this.min.slice(0, 7) : "", maxMonth = this.max ? this.max.slice(0, 7) : "";
    const prev = dayOf(new Date(y, m - 2, 1)).slice(0, 7), next = dayOf(new Date(y, m, 1)).slice(0, 7);

    const cells = [];
    for (const w of ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]) cells.push(h("span", { class: "dow", role: "columnheader" }, w));
    for (let i = 0; i < first.getDay(); i++) cells.push(h("span", { class: "blank" }));
    for (let d = 1; d <= count; d++) {
      const day = `${y}-${pad(m)}-${pad(d)}`;
      const mark = marks[day];
      const colors = Array.isArray(mark) ? mark : Array.from({ length: Number(mark) || 0 }, () => 0);
      const said = dateOf(day).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) + (colors.length ? `, ${colors.length} planned` : "");
      cells.push(h("button", {
        type: "button", class: `date${day === now ? " today" : ""}${day === this.selected ? " on" : ""}`, "aria-label": said, "aria-pressed": String(day === this.selected),
        disabled: Boolean(minDay && day < minDay),
        onclick: () => { this.selected = day; this.render(); this.tell("pick-day", { day }); },
      }, h("span", { class: "n" }, String(d)),
        h("span", { class: "dots", "aria-hidden": "true" }, colors.slice(0, DOTS).map((c) => h("span", { class: "dot", dataset: { personColor: String(c) } })),
          colors.length > DOTS ? h("span", { class: "count" }, `+${colors.length - DOTS}`) : null)));
    }
    const turn = (to, words, off) => h("button", { type: "button", class: "soft turn", disabled: off, onclick: () => { this.month = to; this.render(); this.tell("turn", { month: to }); } }, words);
    this.replaceChildren(
      h("h3", { class: "month-name", "aria-live": "polite" }, monthName(y, m)),
      h("div", { class: "grid-month", role: "grid" }, cells),
      h("div", { class: "turns" },
        turn(prev, `‹ ${monthName(...prev.split("-").map(Number), { month: "long" })}`, Boolean(minMonth && prev < minMonth)),
        turn(next, `${monthName(...next.split("-").map(Number), { month: "long" })} ›`, Boolean(maxMonth && next > maxMonth))));
  }
}
MeadowMonth.define("meadow-month");
