// <meadow-swatches value="3"> — pick one of the eight person colors.
//   value   the chosen place in the palette, 1–8
//   taken   (property or attribute) { "1": "Mia", "2": "Sam" }: whose each color already is. Their initial is
//           drawn on it; it can still be picked. Left out, the household's people are used.
// Tells you: change, detail { value } (a number)

import { Widget, h, getPeople } from "./base.js";
import { icon } from "./icons.js";

class MeadowSwatches extends Widget {
  static takes = { value: "number", taken: "json" };
  render() {
    const taken = this.taken ?? Object.fromEntries(getPeople().map((p) => [p.color, p.name]));
    this.setAttribute("role", "group");
    this.replaceChildren(...Array.from({ length: 8 }, (_, i) => i + 1).map((n) => {
      const whose = taken[n], on = n === this.value;
      return h("button", { type: "button", class: `swatch${on ? " on" : ""}`, dataset: { personColor: String(n) }, "aria-pressed": String(on), "aria-label": `Color ${n}${whose ? `, ${whose}'s` : ""}`,
        onclick: () => { this.value = n; this.render(); this.tell("change", { value: n }); } },
        h("span", { class: "blob" }, on ? icon("check") : whose ? [...String(whose)][0].toUpperCase() : ""),
        h("span", { class: "label" }, on ? "Chosen" : whose || `Color ${n}`));
    }));
  }
}
MeadowSwatches.define("meadow-swatches");
