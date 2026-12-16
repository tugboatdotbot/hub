// <meadow-checklist> — things to tick, with big targets; optionally grouped.
//   items      a list of { id, text, done, who, note, trail, disabled } and any key you group by
//   group-by   one or two keys, the outer first: "who", "band", "who band". Grouped by "who", each group is
//              headed by the person, in their color, with how many are done.
//   tap        "toggle" (default): the whole row ticks. "open": the box ticks and the words tell you `open`.
//   none-label the heading for things that are nobody's ("For anyone")
// Tells you: toggle, detail { id, done, item } · open, detail { id, item }
// A tap answers at once: the row changes first, then the event goes out. Set `items` again when the brain answers.

import { Widget, h, findPerson, colorOf } from "./base.js";
import { personChip } from "./person.js";
import { icon } from "./icons.js";

class MeadowChecklist extends Widget {
  static takes = { items: "json", groupBy: "text", tap: "text", noneLabel: "text" };

  render() {
    const items = Array.isArray(this.items) ? this.items : [];
    const keys = (this.groupBy || "").split(/\s+/).filter(Boolean).slice(0, 2);
    this.replaceChildren(...this.#level(items, keys));
  }

  #level(items, keys) {
    if (!keys.length) return [h("ul", { class: "ticks" }, items.map((it) => this.#row(it)))];
    const [key, ...rest] = keys;
    const groups = new Map();
    for (const it of items) { const k = it[key] ?? ""; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); }
    return [...groups].map(([k, list]) => h("section", { class: `group by-${key}`, dataset: key === "who" ? { personColor: String(colorOf(k)) } : {} },
      key === "who" ? this.#personHead(k, list) : k ? h("h3", { class: "band" }, k) : null,
      ...this.#level(list, rest)));
  }

  #personHead(who, list) {
    const p = findPerson(who);
    const done = list.filter((x) => x.done).length;
    const name = !who ? this.noneLabel || "For anyone" : p.gone ? "" : p.name;
    const count = !list.length ? "" : done === list.length ? (list.length === 1 ? "Done" : `All ${list.length} done`) : `${done} of ${list.length}`;
    return h("header", { class: "who-head" },
      who ? personChip(p, "m") : h("span", { class: "chip-person size-m", dataset: { personColor: "0" }, "aria-hidden": "true" }, "?"),
      h("span", { class: "name" }, name), h("span", { class: "count" }, count));
  }

  #row(it) {
    const open = this.tap === "open";
    const li = h("li", { class: `tick-row${it.done ? " done" : ""}`, dataset: { id: String(it.id) } });
    const box = h("span", { class: "box", "aria-hidden": "true" }, icon("check"));
    const words = h("span", { class: "words" }, h("span", { class: "text" }, it.text ?? ""), it.note ? h("span", { class: "note" }, it.note) : null);
    const trail = it.trail ? h("span", { class: "trail" }, it.trail) : null;
    const toggle = () => {
      it.done = !it.done;
      li.classList.toggle("done", it.done);
      for (const b of li.querySelectorAll("[aria-checked]")) b.setAttribute("aria-checked", String(it.done));
      this.#recount();
      this.tell("toggle", { id: it.id, done: it.done, item: it });
    };
    if (open) {
      li.append(
        h("button", { type: "button", class: "tick", role: "checkbox", "aria-checked": String(Boolean(it.done)), "aria-label": it.text ?? "", disabled: Boolean(it.disabled), onclick: toggle }, box),
        h("button", { type: "button", class: "more", disabled: Boolean(it.disabled), onclick: () => this.tell("open", { id: it.id, item: it }) }, words, trail));
    } else {
      li.append(h("button", { type: "button", class: "tick wide", role: "checkbox", "aria-checked": String(Boolean(it.done)), disabled: Boolean(it.disabled), onclick: toggle }, box, words, trail));
    }
    return li;
  }

  // Keep "2 of 5" right as boxes are ticked, without drawing the list again.
  #recount() {
    for (const group of this.querySelectorAll(".group.by-who")) {
      const rows = [...group.querySelectorAll(".tick-row")], done = rows.filter((r) => r.classList.contains("done")).length;
      const count = group.querySelector(".who-head .count");
      if (count) count.textContent = done === rows.length ? (rows.length === 1 ? "Done" : `All ${rows.length} done`) : `${done} of ${rows.length}`;
    }
  }
}
MeadowChecklist.define("meadow-checklist");
