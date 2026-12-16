// <meadow-time value="16:00"> — pick a time, without typing: an hour, the minutes, morning or afternoon.
//   value   "16:00" (24-hour, as the brain keeps it); shown as 4:00 PM
//   step    minutes between choices: 15 (default), 5, 10 or 30
// Tells you: change, detail { value }

import { Widget, h, timeLabel } from "./base.js";

const pad = (n) => String(n).padStart(2, "0");

class MeadowTime extends Widget {
  static takes = { value: "text", step: "number" };
  render() {
    const step = [5, 10, 15, 30].includes(this.step) ? this.step : 15;
    const has = /^\d{1,2}:\d{2}$/.test(this.value);
    let [hh, mm] = has ? this.value.split(":").map(Number) : [null, 0];
    const pm = hh != null ? hh >= 12 : null;
    const set = (hour12, minute, isPm) => {
      const h24 = (hour12 % 12) + (isPm ? 12 : 0);
      const value = `${pad(h24)}:${pad(minute)}`;
      this.value = value; this.render(); this.tell("change", { value });
    };
    const hour12 = hh == null ? null : hh % 12 || 12;
    const chip = (label, on, go, said) => h("button", { type: "button", class: on ? "on" : "", "aria-pressed": String(on), "aria-label": said, onclick: go }, label);
    this.replaceChildren(
      h("p", { class: "now", "aria-live": "polite" }, has ? timeLabel(this.value) : "No time yet"),
      h("div", { class: "hours", role: "group", "aria-label": "Hour" }, Array.from({ length: 12 }, (_, i) => i + 1).map((n) => chip(String(n), n === hour12, () => set(n, mm, pm ?? (n >= 7 && n < 12 ? false : true)), `${n} o'clock`))),
      h("div", { class: "minutes", role: "group", "aria-label": "Minutes" }, Array.from({ length: 60 / step }, (_, i) => i * step).map((n) => chip(`:${pad(n)}`, has && n === mm, () => set(hour12 ?? 12, n, pm ?? true), `${n} minutes`))),
      h("div", { class: "halves", role: "group", "aria-label": "Morning or afternoon" }, chip("AM", pm === false, () => set(hour12 ?? 9, mm, false), "Morning"), chip("PM", pm === true, () => set(hour12 ?? 4, mm, true), "Afternoon")));
  }
}
MeadowTime.define("meadow-time");
