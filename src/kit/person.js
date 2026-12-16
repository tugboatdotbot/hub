// <meadow-person person="p2"> — a person: their color, their initial or emoji, their name.
//   person   a person's id, or (as a property) a person { id, name, color, emoji }
//   size     "s" in a line of text · "m" in a row (the default) · "l" heading a group
//   name     "hide" shows the circle alone (the name is still read out)
// Someone who has left the household is drawn as a grey circle with no name.

import { Widget, h, findPerson, colorOf, initialOf } from "./base.js";

export function personChip(who, size = "m") {
  const p = findPerson(who);
  return h("span", { class: `chip-person size-${size}`, dataset: { personColor: String(colorOf(p)) }, "aria-hidden": "true" }, initialOf(p));
}

class MeadowPerson extends Widget {
  static takes = { person: "text", size: "text", name: "text" };
  render() {
    const p = findPerson(this.person);
    const size = ["s", "m", "l"].includes(this.size) ? this.size : "m";
    const label = p && !p.gone ? p.name : "";
    this.dataset.size = size;
    this.replaceChildren(
      personChip(p, size),
      this.name === "hide" || !label ? h("span", { class: "sr" }, label || "Someone who has left") : h("span", { class: "name" }, label),
    );
  }
}
MeadowPerson.define("meadow-person");
