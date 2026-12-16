// <meadow-tabs> — switch between two to five views. A name stays on one line; names too long to fit side by side
// make the row slide sideways. Changing tab is not a step in, so there is nothing to go
// back from. On the wall, put it at the bottom of the screen (class "foot"), within a child's reach.
//   options   a list of { value, label }, or of plain words
//   value     the chosen one
// Tells you: change, detail { value }

import { Widget, h } from "./base.js";

class MeadowTabs extends Widget {
  static takes = { options: "json", value: "text" };
  render() {
    const options = (this.options ?? []).slice(0, 5).map((o) => (typeof o === "string" ? { value: o, label: o } : o));
    const value = this.value || options[0]?.value;
    this.setAttribute("role", "tablist");
    this.replaceChildren(...options.map((o) => h("button", {
      type: "button", role: "tab", class: o.value === value ? "on" : "", "aria-selected": String(o.value === value),
      onclick: () => { if (this.value === o.value) return; this.value = o.value; this.render(); this.tell("change", { value: o.value }); },
    }, o.label)));
    // Too many long names to fit: the row slides sideways, and the chosen tab is brought into view.
    const on = this.querySelector(".on");
    if (on && this.scrollWidth > this.clientWidth) {
      const row = this.getBoundingClientRect(), tab = on.getBoundingClientRect();
      if (tab.left < row.left || tab.right > row.right) this.scrollLeft += tab.left - row.left - (row.width - tab.width) / 2;
    }
  }
}
MeadowTabs.define("meadow-tabs");
