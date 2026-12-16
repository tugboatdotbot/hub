// <meadow-stars value="7" of="10"> — a star count, large; with `of`, a bar toward a price.
//   value    how many stars
//   of       the price being saved for (left out: the count alone)
//   person   whose stars: the bar takes their color
//   label    what the stars are for ("Movie night")

import { Widget, h, colorOf } from "./base.js";
import { icon } from "./icons.js";

class MeadowStars extends Widget {
  static takes = { value: "number", of: "number", person: "text", label: "text" };
  render() {
    const value = Math.max(0, this.value ?? 0), of = this.of;
    const enough = of != null && value >= of;
    const said = of == null ? `${value} ${value === 1 ? "star" : "stars"}` : enough ? `Enough for ${this.label || "this"}: ${value} of ${of} stars` : `${value} of ${of} stars${this.label ? ` toward ${this.label}` : ""}`;
    if (this.person) this.dataset.personColor = String(colorOf(this.person)); else delete this.dataset.personColor;
    this.setAttribute("role", "img");
    this.setAttribute("aria-label", said);
    this.classList.toggle("enough", enough);
    this.replaceChildren(
      h("span", { class: "count" }, icon("star"), h("span", { class: "n" }, String(value)), of == null ? null : h("span", { class: "of" }, `of ${of}`)),
      of == null ? null : h("span", { class: "toward" },
        h("span", { class: "track" }, h("span", { class: "fill", style: `width:${Math.min(100, of ? (value / of) * 100 : 0).toFixed(1)}%` })),
        h("span", { class: "what" }, enough ? `Enough for ${this.label || "it"}` : this.label ? `${of - value} more for ${this.label}` : `${of - value} more to go`)));
  }
}
MeadowStars.define("meadow-stars");
