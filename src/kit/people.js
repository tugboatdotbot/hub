// <meadow-people> — pick who.
//   value        the chosen person's id ("" for nobody); with `multiple`, a list of ids
//   multiple     more than one can be chosen
//   none-label   adds a choice for nobody, with this label ("Anyone")
//   people       (property) the people to offer; left out, the household's
// Tells you: change, detail { value }

import { Widget, h, getPeople } from "./base.js";
import { personChip } from "./person.js";
import { icon } from "./icons.js";

class MeadowPeople extends Widget {
  static takes = { value: "json", multiple: "flag", noneLabel: "text", people: "json" };

  get chosen() {
    let v = this.take("value");
    if (v == null) v = this.getAttribute("value") ?? "";
    if (this.multiple) return Array.isArray(v) ? v : v ? [v] : [];
    return Array.isArray(v) ? v[0] ?? "" : String(v);
  }
  // A plain id in the attribute (value="p2") isn't JSON; read it as text.
  take(name) {
    if (name !== "value") return super.take(name);
    const v = super.take("value");
    return v == null && this.hasAttribute("value") ? this.getAttribute("value") : v;
  }

  render() {
    const list = Array.isArray(this.people) ? this.people : getPeople();
    const chosen = this.chosen;
    const isOn = (id) => (this.multiple ? chosen.includes(id) : chosen === id);
    const tile = (id, chip, label) => h("button", { type: "button", class: `who${isOn(id) ? " on" : ""}`, "aria-pressed": String(isOn(id)), onclick: () => this.#pick(id) },
      chip, h("span", { class: "name" }, label), h("span", { class: "mark" }, icon("check")));
    const tiles = list.map((p) => tile(p.id, personChip(p, "l"), p.name));
    if (this.noneLabel) tiles.push(tile("", h("span", { class: "chip-person size-l", dataset: { personColor: "0" }, "aria-hidden": "true" }, "?"), this.noneLabel));
    this.setAttribute("role", "group");
    this.replaceChildren(...tiles);
    this.#fit();
    // Drawn while hidden there is nothing to measure: measure again when the widget gets its room.
    this.#sized ??= (() => { const o = new ResizeObserver(() => this.#fit()); o.observe(this); return o; })();
  }

  #sized = null;
  #width = -1;
  /** A name never breaks inside a word: a tile whose longest word doesn't fit takes two places. */
  #fit() {
    const tiles = [...this.children];
    const width = this.clientWidth;
    if (!width || (width === this.#width && tiles.every((t) => t.fitted))) return;
    this.#width = width;
    for (const t of tiles) t.classList.remove("wide");
    const wide = tiles.filter((t) => { const n = t.querySelector(".name"); return n && n.scrollWidth > n.clientWidth + 1; });
    for (const t of wide) t.classList.add("wide");
    for (const t of tiles) t.fitted = true;
  }

  #pick(id) {
    let value;
    if (this.multiple) {
      const set = new Set(this.chosen);
      if (id === "") set.clear(); else set.has(id) ? set.delete(id) : set.add(id);
      value = [...set];
    } else value = id;
    this.value = value;
    this.render();
    this.tell("change", { value });
  }
}
MeadowPeople.define("meadow-people");
