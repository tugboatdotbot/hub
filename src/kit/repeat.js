// <meadow-repeat> — pick a repeat: never, every day, weekdays, chosen days, every other week, monthly.
//   value   a repeat rule as the brain keeps it, or null for never:
//           { every: "day" } · { every: "week", on: ["mon", "wed"] } · { every: "week", interval: 2, on: ["tue"], from }
//           · { every: "month", day: 15 }
//   from    the day the thing starts, "2026-12-11" (left out: today). Every other week counts from it, and
//           monthly uses its day of the month.
//   never-label   the words for no repeat (left out: "Never"), e.g. "Just once" for a chore. The line under the
//           choices says the same words when nothing repeats.
// Tells you: change, detail { value }

import { Widget, h, dateOf, today } from "./base.js";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const SHORT = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };
const LONG = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
const WEEKDAYS = DAYS.slice(0, 5);
const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const nth = (n) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
const list = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/** Which of the six choices a rule is. */
export function repeatKind(rule) {
  if (!rule || !rule.every) return "never";
  if (rule.every === "day" && (rule.interval ?? 1) === 1) return "day";
  if (rule.every === "week" && (rule.interval ?? 1) === 2) return "other";
  if (rule.every === "week") return same(rule.on ?? [], WEEKDAYS) ? "weekdays" : "days";
  if (rule.every === "month") return "month";
  return "custom";
}
/** A rule in plain words. The brain's own wording (Meadow.repeat.text) is used where the page has it. */
export function repeatText(rule) {
  try { const t = globalThis.Meadow?.repeat?.text?.(rule); if (typeof t === "string" && t) return t; } catch { /* ours below */ }
  const on = DAYS.filter((d) => (rule?.on ?? []).includes(d));
  switch (repeatKind(rule)) {
    case "never": return "Doesn't repeat";
    case "day": return "Every day";
    case "weekdays": return "Weekdays";
    case "days": return on.length === 7 ? "Every day" : on.length === 1 ? `Every ${LONG[on[0]]}` : list(on.map((d) => SHORT[d]));
    case "other": return on.length === 1 ? `Every other ${LONG[on[0]]}` : `Every other week on ${list(on.map((d) => SHORT[d]))}`;
    case "month": return rule.day ? `The ${nth(rule.day)} of each month` : "Every month";
    default: return "Repeats";
  }
}

class MeadowRepeat extends Widget {
  static takes = { value: "json", from: "text", neverLabel: "text" };
  render() {
    const rule = this.value;
    const kind = repeatKind(rule);
    const from = this.from || today();
    const fromDay = DAYS[(dateOf(from).getDay() + 6) % 7];
    const tell = (value) => { this.value = value; this.render(); this.tell("change", { value }); };
    const on = DAYS.filter((d) => (rule?.on ?? []).includes(d));
    const make = {
      never: () => null,
      day: () => ({ every: "day" }),
      weekdays: () => ({ every: "week", on: [...WEEKDAYS] }),
      days: () => ({ every: "week", on: on.length && kind !== "weekdays" ? on : [fromDay] }),
      other: () => ({ every: "week", interval: 2, on: on.length && on.length < 5 ? on : [fromDay], from }),
      month: () => ({ every: "month", day: dateOf(from).getDate() }),
    };
    const choices = [["never", this.neverLabel || "Never"], ["day", "Every day"], ["weekdays", "Weekdays"], ["days", "Chosen days"], ["other", "Every other week"], ["month", "Monthly"]];
    const toggleDay = (d) => {
      const next = on.includes(d) ? on.filter((x) => x !== d) : DAYS.filter((x) => on.includes(x) || x === d);
      if (!next.length) return; // a repeat on no day isn't one; choose Never for that
      tell({ ...rule, on: next });
    };
    this.replaceChildren(
      h("div", { class: "chips kinds", role: "group", "aria-label": "Repeat" }, choices.map(([k, label]) => h("button", { type: "button", class: k === kind ? "on" : "", "aria-pressed": String(k === kind), onclick: () => tell(make[k]()) }, label))),
      kind === "days" || kind === "other"
        ? h("div", { class: "days", role: "group", "aria-label": "Days" }, DAYS.map((d) => h("button", { type: "button", class: on.includes(d) ? "on" : "", "aria-pressed": String(on.includes(d)), "aria-label": LONG[d], onclick: () => toggleDay(d) }, SHORT[d])))
        : null,
      h("p", { class: "said", "aria-live": "polite" }, kind === "never" && this.neverLabel ? this.neverLabel : repeatText(rule)));
  }
}
MeadowRepeat.define("meadow-repeat");
