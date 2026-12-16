// <meadow-pin heading="Grown-ups only"> — a number pad for the household's four-digit PIN. Big keys, dots for
// the digits, no keyboard. It never shows the digits and keeps nothing.
//   heading   what's being asked
//   length    how many digits (default 4)
// Tells you: enter, detail { pin } once the last digit is in. Then call pin.wrong("That's not it. Try
// again.") or take the pad away. pin.clear() empties it.

import { Widget, h } from "./base.js";

class MeadowPin extends Widget {
  static takes = { heading: "text", length: "number" };
  #digits = "";
  #message = "";

  get #size() { return Math.min(8, Math.max(3, this.length ?? 4)); }

  render() {
    const size = this.#size;
    const key = (label, go, cls = "", said) => h("button", { type: "button", class: `key ${cls}`, "aria-label": said, onclick: go }, label);
    this.replaceChildren(
      this.heading ? h("h2", {}, this.heading) : null,
      h("div", { class: "dots", role: "img", "aria-label": `${this.#digits.length} of ${size} digits entered` }, Array.from({ length: size }, (_, i) => h("span", { class: `dot${i < this.#digits.length ? " full" : ""}` }))),
      h("p", { class: "error", role: "alert" }, this.#message),
      h("div", { class: "keys" },
        [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => key(String(n), () => this.#press(String(n)))),
        key("Clear", () => { this.#digits = ""; this.#message = ""; this.render(); }, "word"),
        key("0", () => this.#press("0")),
        key("Delete", () => { this.#digits = this.#digits.slice(0, -1); this.#message = ""; this.render(); }, "word", "Delete the last digit")));
  }
  #press(d) {
    if (this.#digits.length >= this.#size) return;
    this.#digits += d;
    this.#message = "";
    this.render();
    if (this.#digits.length === this.#size) this.tell("enter", { pin: this.#digits });
  }
  clear() { this.#digits = ""; this.#message = ""; this.render(); }
  /** Say it was wrong, in plain words, and start over. */
  wrong(message = "That's not it. Try again.") { this.#digits = ""; this.#message = message; this.render(); }
}
MeadowPin.define("meadow-pin");
