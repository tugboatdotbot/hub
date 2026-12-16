// <meadow-progress value="2" of="5"> — "2 of 5" as a ring.
//   value, of   how many are done, of how many
//   person      whose it is: the ring takes their color
//   size        "s" puts the words beside a small ring; left out, the words sit inside
//   label       words to use in place of "2 of 5"

import { Widget, h, colorOf } from "./base.js";

const NS = "http://www.w3.org/2000/svg";
const R = 42, AROUND = 2 * Math.PI * R; // on a 100-unit square

class MeadowProgress extends Widget {
  static takes = { value: "number", of: "number", person: "text", size: "text", label: "text" };
  render() {
    const of = Math.max(0, this.of ?? 0), value = Math.min(of, Math.max(0, this.value ?? 0));
    const part = of ? value / of : 0;
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.setAttribute("aria-hidden", "true");
    for (const cls of ["track", "done"]) {
      const c = document.createElementNS(NS, "circle");
      c.setAttribute("cx", "50"); c.setAttribute("cy", "50"); c.setAttribute("r", String(R)); c.setAttribute("class", cls);
      if (cls === "done") { c.setAttribute("stroke-dasharray", `${(AROUND * part).toFixed(2)} ${AROUND.toFixed(2)}`); c.setAttribute("transform", "rotate(-90 50 50)"); if (!part) c.setAttribute("visibility", "hidden"); }
      svg.append(c);
    }
    const words = this.label || `${value} of ${of}`;
    if (this.person) this.dataset.personColor = String(colorOf(this.person)); else delete this.dataset.personColor;
    this.setAttribute("role", "img");
    this.setAttribute("aria-label", words);
    this.classList.toggle("all", of > 0 && value === of);
    this.replaceChildren(h("span", { class: "ring" }, svg, this.size === "s" ? null : h("span", { class: "inside" }, h("span", { class: "n" }, String(value)), h("span", { class: "of" }, `of ${of}`))),
      this.size === "s" || this.label ? h("span", { class: "words" }, words) : null);
  }
}
MeadowProgress.define("meadow-progress");
