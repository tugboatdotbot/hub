// <meadow-day value="2026-12-11"> — pick a day, without typing. The next seven days are one tap; "Another
// day" opens a month to pick from, inside the same place.
//   value   the chosen day
//   min     the first day that can be picked (left out: today)
// Tells you: change, detail { value }

import { Widget, h, addDays, dayLabel, shortDate, today } from "./base.js";
import "./month.js";

class MeadowDay extends Widget {
  static takes = { value: "text", min: "text" };
  #more = false;
  render() {
    const from = this.min || today();
    const near = Array.from({ length: 7 }, (_, i) => addDays(from, i));
    const far = this.value && !near.includes(this.value);
    if (far) this.#more = true;
    const pick = (day) => { this.value = day; this.render(); this.tell("change", { value: day }); };
    const month = this.#more ? h("meadow-month", { month: (this.value || from).slice(0, 7), selected: this.value, min: from }) : null;
    month?.addEventListener("pick-day", (e) => { e.stopPropagation(); pick(e.detail.day); });
    month?.addEventListener("turn", (e) => e.stopPropagation());
    this.replaceChildren(
      h("div", { class: "chips" },
        near.map((day) => h("button", { type: "button", class: day === this.value ? "on" : "", "aria-pressed": String(day === this.value), onclick: () => pick(day) }, dayLabel(day))),
        h("button", { type: "button", class: this.#more ? "on" : "", "aria-expanded": String(this.#more), onclick: () => { this.#more = !this.#more || far; this.render(); } }, far ? shortDate(this.value) : "Another day")),
      month);
  }
}
MeadowDay.define("meadow-day");
